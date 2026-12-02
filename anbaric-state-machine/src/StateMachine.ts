import {
    Action,
    Actor,
    AppAware,
    Auditor,
    Await,
    Consumer,
    currentAppId,
    Job,
    JobPersistence,
    Notifier,
    PropertyDefinition,
    Queue,
    Reads,
    State,
    SystemActor,
    WorkflowDefinition
} from "anbaric-tsapi";

import {JobPersistenceFactory} from "./persistence/JobPersistenceFactory.js";
import {QueueFactory} from "./scheduling/QueueFactory.js";
import {NotifierFactory} from "./notifications/NotifierFactory.js";
import {ConsumerFactory} from "./scheduling/ConsumerFactory.js";
import {AuditorFactory} from "./auditing/AuditorFactory.js";
import {Code} from "./actors/Code.js";
import {LEGACY_SCHEDULED_FOR_PROPERTY} from "./scheduling/legacyScheduledFor.js";

class StateMachine implements AppAware {

    readonly workflowId: string;
    readonly states: Map<string, State>;
    readonly startState: string;
    readonly dataSchema: Map<string, PropertyDefinition>;

    private persistence: JobPersistence;
    private queue: Queue;
    private consumer: Consumer;
    private machineActor: Code;
    private notifier: Notifier | undefined;
    private auditor: Auditor;

    private readonly NO_TRANSITION_REQUEUE_DELAY: number = 5 * 60_000;

    constructor(workflowId : string, states : Array<State>, startState? : string, dataSchema : Array<PropertyDefinition> = [], persistence : JobPersistence = JobPersistenceFactory.instance(), queue : Queue = QueueFactory.instance(), notifier : Notifier | undefined = NotifierFactory.instance(), auditor : Auditor = AuditorFactory.instance()) {

        // The workflow's identity is the composite (appId, workflowId): the app
        // it is deployed in (from the environment, via getAppId()) and the
        // machine's own id, kept as separate values rather than a concatenated
        // string.
        this.workflowId = workflowId;
        this.states = new Map(states.map(state => [state.id, state]));
        this.startState = startState ?? states[0].id;
        this.dataSchema = new Map(dataSchema.map(property => [property.id, property]));
        this.persistence = persistence;
        this.queue = queue;
        this.notifier = notifier;
        this.machineActor = new Code(this.workflowId, "state-machine");
        this.auditor = auditor;

        this.consumer = ConsumerFactory.instance(queue)
        this.consumer.subscribe(this.getAppId(), this.workflowId, jobId => this.progressJob(jobId), this.describe());

        void this.auditor.audit(this.getAppId(), "state-machine", this.workflowId, SystemActor.actor, ["INITIALIZE"],
            "State machine initialised", this.describe()).catch(() => {});
    }

    getAppId() : string {
        return currentAppId();
    }

    private describe() : WorkflowDefinition {
        return WorkflowDefinition.describe(this.getAppId(), this.workflowId, this.startState,
            [...this.states.values()], [...this.dataSchema.values()]);
    }

    async startJob(properties?: Map<string, any>, actor : Actor = this.machineActor, scheduledFor? : Date): Promise<Job> {

        const job = new Job(crypto.randomUUID(), properties, this.startState, this.workflowId,
            this.getAppId(), actor?.id ?? this.workflowId, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, scheduledFor);

        if (! this.validateProperties(properties ?? new Map(), true)) throw new Error("Invalid properties");
        if (! this.authorizeActor(actor, job)) throw new Error("Unauthorized");

        await this.persistence.create(actor, job);
        await this.queue.enqueue(job.id, this.getAppId(), this.workflowId);

        return job;
    }

    async updateJob(jobId : string, properties : Map<string, any>, actor : Actor) : Promise<void> {

        // Only the properties being changed are read: their old values are
        // what the audit trail records the change against.
        const job = await this.persistence.retrieve(jobId, actor, [...properties.keys()]);

        if (!this.authorizeActor(actor, job)) throw new Error("Unauthorized");

        await this.updateJobInternal(actor, "Properties Updated", job, properties);
    }

    async executeAction(jobId : string, action : Action) : Promise<void> {

        const job = await this.persistence.retrieve(jobId, action.actor, []);

        if (! await action.predicate(job)) throw new Error("Action predicate unmet");
        if (! this.authorizeActor(action.actor, job)) throw new Error("Actor not authorized to execute action");

        const newProperties = await action.run(job);

        try {
            await this.updateJobInternal(action.actor, `Action ${action.name} executed on job ${job.id}: ${action.description}`, job, newProperties);
        } catch (error) {
            throw new Error('The action generated invalid properties');
        }
    }

    /* What to load ahead of a pass through a state: what it prewarms, given
       the machine's definitions. Undefined means everything, which is the
       default; a state that names a subset gets that in one fetch and the
       rest on demand. */
    private prewarmFor(state : State | undefined) : Array<string> | undefined {
        if (! state || state.prewarm === Reads.everything) return undefined;

        const definitions = [...this.dataSchema.values()];
        const keys = state.prewarm(definitions);
        if (definitions.length > 0 && definitions.every(definition => keys.includes(definition.id))) return undefined;
        return keys;
    }

    private async progressJob(jobId : string) : Promise<void> {

        // The job's own columns first, to know the state; then the properties
        // that state prewarms. Two small reads rather than one large one.
        const stateOf = await this.persistence.retrieve(jobId, this.machineActor, []);
        if (stateOf.killed) return;

        const currentState = this.states.get(stateOf.state);
        if (currentState?.isTerminal) return;

        const job = await this.persistence.retrieve(jobId, this.machineActor, this.prewarmFor(currentState));

        // A job resuming from "Awaiting input" (re-enqueued by an update to its
        // properties) skips its actions entirely and only re-evaluates its
        // transitions - the input it was parked for drives it on.
        const wasAwaiting = job.status === Job.Status.AWAITING_INPUT;
        const involvedActors : Array<Actor> = [];

        if (! wasAwaiting) {
            for (const item of currentState?.actions ?? []) {
                if (item instanceof Await) {
                    job.status = Job.Status.AWAITING_INPUT;
                    job.awaitMetadata = await item.waitForInput(job);
                    job.waitingFor = crypto.randomUUID();
                    await this.persistence.save(this.machineActor, `Job ${job.id} awaiting input`, job,
                        this.changedIn(job));
                    await this.notifyWaitingOn(item, job);
                    return;
                }

                if (! await item.predicate(job)) continue;
                if (! this.authorizeActor(item.actor, job)) continue;

                let newProperties : Map<string, any>;

                try {
                    newProperties = await this.runAction(item, job);
                } catch (error) {
                    return this.failJob(job, item, error);
                }

                let applied = false;
                for (const [key, value] of newProperties) {
                    const problem = this.propertyProblem(key, value);
                    if (problem) {
                        console.warn(`[${this.workflowId}] action "${item.name}" set "${key}", which ${problem}, on job ${job.id} — skipping that property.`);
                        continue;
                    }
                    if (await job.properties.has(key) && this.sameValue(await job.properties.get(key), value)) continue;
                    job.properties.set(key, value);
                    applied = true;
                }

                if (applied) involvedActors.push(item.actor);
            }
        }

        let newState : string | undefined = undefined;
        for (const transition of currentState?.transitions ?? []) {
            if (! this.states.has(transition.to)) continue;
            if (await transition.predicate(job)) {
                newState = transition.to;
                break;
            }
        }

        // Only what changed is written back: never the properties the pass
        // happened to read, let alone the ones it never loaded.
        const changed = this.changedIn(job);

        // TODO: persistence.save should have the ability to accept multiple actors for this case.
        if (newState !== undefined) {
            job.status = Job.Status.ACTIVE;
            job.awaitMetadata = undefined;
            job.waitingFor = undefined;
            await this.persistence.save(involvedActors[0] ?? this.machineActor, `Job ${job.id} progressed automatically`,
                job, changed, newState);
            if (! this.states.get(newState)?.isTerminal) await this.queue.enqueue(job.id, this.getAppId(), this.workflowId);
            return;
        }

        // Parked (still awaiting) or nothing changed: leave the job be until the
        // next update. Otherwise re-check this state after the back-off delay.
        if (wasAwaiting || ! changed) return;

        await this.persistence.save(involvedActors[0] ?? this.machineActor, `Job ${job.id} progressed automatically`,
            job, changed);
        await this.queue.schedule(job.id, this.getAppId(), this.workflowId, new Date(Date.now() + this.NO_TRANSITION_REQUEUE_DELAY));
    }

    private changedIn(job : Job) : Map<string, any> | undefined {
        const changed = job.properties.changed();
        return changed.size > 0 ? changed : undefined;
    }

    /* Runs an action, and for one declared long-running says so on the job's
       behalf every minute until it returns. A step that stops heartbeating -
       because the process running it died - leaves the job Stalled, which is
       a status and nothing more: the platform does not retry it, since what a
       half-finished long step has already done is the app's to know. */
    private async runAction(action : Action, job : Job) : Promise<Map<string, any>> {
        if (! action.longRunning) return action.run(job);

        await this.persistence.heartbeat(job.id).catch(() => {});
        const beating = setInterval(() => void this.persistence.heartbeat(job.id).catch(() => {}),
            Job.HEARTBEAT_INTERVAL_MS);
        beating.unref?.();

        try {
            return await action.run(job);
        } finally {
            clearInterval(beating);
            await this.persistence.heartbeat(job.id, false).catch(() => {});
        }
    }

    /* Told after the job is parked, so the people notified can act on it the
       moment they read the message. Notifying is a side channel: a notifier
       that fails must not undo a job that is already legitimately waiting, so
       the failure is logged and the job left alone. */
    private async notifyWaitingOn(waiting : Await, job : Job) : Promise<void> {
        if (!this.notifier || waiting.notify.length === 0 || !job.awaitMetadata) return;

        try {
            await this.notifier.notify(waiting.notify, job, job.awaitMetadata);
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            console.error(`[${this.workflowId}] could not notify ${waiting.notify.join(", ")} that job ${job.id} is waiting: ${reason}`);
        }
    }

    /* An action that throws used to leave the job silently stuck: the queue
       message was never confirmed, so the job neither advanced nor visibly
       failed. Failing it here marks the job, records why in the audit trail,
       and lets the consumer confirm the message. An update that moves the job
       on clears the status, so a failure is recoverable rather than terminal. */
    private async failJob(job : Job, action : Action, error : unknown) : Promise<void> {
        const reason = error instanceof Error ? error.message : String(error);

        job.status = Job.Status.FAILED;

        console.error(`[${this.workflowId}] action "${action.name}" threw on job ${job.id}: ${reason}`);
        await this.persistence.save(action.actor,
            `Action "${action.name}" failed on job ${job.id}: ${reason}`, job);
    }

    private async updateJobInternal(actor: Actor, message : string, job: Job, newProperties?: Map<string, any>, newState? : string) {

        if (newProperties && !this.validateProperties(newProperties, false)) throw new Error("Invalid properties");

        await this.persistence.save(actor, "Properties Updated", job, newProperties, newState)
        await this.queue.enqueue(job.id, this.getAppId(), this.workflowId);
    }

    private validateProperties(properties : Map<string, any>, isNew : boolean) : boolean {
        for (const [key, value] of properties) {
            if (this.propertyProblem(key, value)) return false;
        }

        if (! isNew) return true;

        for (const [key, definition] of this.dataSchema) {
            if (definition.required && ! properties.has(key)) return false;
        }

        return true;
    }

    private propertyProblem(key : string, value : any) : string | undefined {
        const definition = this.dataSchema.get(key);
        // Legacy back-compat: see legacyScheduledFor.ts.
        if (! definition && key === LEGACY_SCHEDULED_FOR_PROPERTY) return undefined;
        if (! definition) return "is not declared in the data schema";
        if (! definition.validation(value)) return "failed its validation";
        return undefined;
    }

    private sameValue(a : any, b : any) : boolean {
        return a === b || JSON.stringify(a) === JSON.stringify(b);
    }

    async cleanUp() : Promise<void> {
        await this.consumer.cleanUp();
    }

    private authorizeActor(actor: Actor | undefined, job: Job) : boolean {
        // TODO
        return true;
    }
}

export { StateMachine }
