import {JobRunSchedulePersistence, ScheduledRun} from "anbaric-tsapi";
import {StateMachine} from "../StateMachine.js";
import {JobRunSchedulePersistenceFactory} from "./JobRunSchedulePersistenceFactory.js";
import {Schedule} from "./Schedule.js";
import {LEGACY_SCHEDULED_FOR_PROPERTY} from "./legacyScheduledFor.js";

const DEFAULT_TICK_INTERVAL_MS = 10_000;
const DEFAULT_LOOKAHEAD_MS = 1000 * 60 * 60 * 24;

/* Every tick asks the store for the high-water mark of each machine and for
   whatever has come due - on the platform, that many requests. Ten seconds
   keeps that cheap and starts a run well within the random offset it was
   planned with; ANBARIC_SCHEDULER_TICK_MS overrides it. */
const configuredTickIntervalMs = () => {
    const ms = Number(process.env.ANBARIC_SCHEDULER_TICK_MS);
    return Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_TICK_INTERVAL_MS;
};
const DEFAULT_RUN_OFFSET_MS : [number, number] = [0, 1000 * 60 * 2];

type ScheduledMachine = {
    machine : StateMachine,
    schedule : Schedule,
    lookaheadMs : number,
    randomRunOffsetMs : [number, number],
};

/* Starts jobs on a timetable. Runs are planned ahead of time and stored, so
   the plan survives a restart and a machine that was down does not silently
   skip its runs; each tick plans further ahead and starts whatever has come
   due. Planning and starting are separate on purpose - a run is a record long
   before it is a job.

   How safely two schedulers can share a plan is the persistence's business:
   the in-memory one claims within a single process, while the platform-backed
   one claims atomically, so a deployed app can run several instances and each
   due run still starts exactly once. */
class JobRunScheduler {

    private static singleton? : JobRunScheduler;

    private machines = new Map<string, ScheduledMachine>();
    private ticker? : ReturnType<typeof setInterval>;
    private ticking = false;

    constructor(private persistence : JobRunSchedulePersistence = JobRunSchedulePersistenceFactory.instance(),
                private tickIntervalMs : number = configuredTickIntervalMs()) {}

    static instance() : JobRunScheduler {
        if (!JobRunScheduler.singleton) JobRunScheduler.singleton = new JobRunScheduler();
        return JobRunScheduler.singleton;
    }

    schedule(machine : StateMachine, at : Schedule, lookaheadMs : number = DEFAULT_LOOKAHEAD_MS, randomRunOffsetMs : [number, number] = DEFAULT_RUN_OFFSET_MS) : void {
        this.machines.set(this.key(machine.getAppId(), machine.workflowId),
            { machine, schedule: at, lookaheadMs, randomRunOffsetMs });
        this.start();
    }

    // Plans and starts everything owed as at `now`, without waiting for a tick.
    async tick(now : Date = new Date()) : Promise<void> {
        for (const scheduled of this.machines.values()) await this.planAhead(scheduled, now);
        await this.startDue(now);
    }

    async cleanUp() : Promise<void> {
        if (this.ticker) clearInterval(this.ticker);
        this.ticker = undefined;
        this.machines.clear();
    }

    private start() : void {
        if (this.ticker) return;
        this.ticker = setInterval(() => void this.tickOnce(), this.tickIntervalMs);
        // Scheduling alone should not hold a process open.
        this.ticker.unref?.();
    }

    private async tickOnce() : Promise<void> {
        if (this.ticking) return;
        this.ticking = true;
        try {
            await this.tick();
        } catch {
            // A failing tick must not kill the timer; the next one retries.
        } finally {
            this.ticking = false;
        }
    }

    private async planAhead(scheduled : ScheduledMachine, now : Date) : Promise<void> {
        const appId = scheduled.machine.getAppId();
        const workflowId = scheduled.machine.workflowId;

        const planned = await this.persistence.highWaterMark(appId, workflowId);
        const from = planned && planned.getTime() > now.getTime() ? planned : now;
        const to = new Date(now.getTime() + scheduled.lookaheadMs);
        if (to.getTime() <= from.getTime()) return;

        const runs = scheduled.schedule.getRuns(from, to).map(runAt => ({
            appId,
            workflowId,
            runAt: this.withOffset(runAt, scheduled.randomRunOffsetMs),
        }));

        if (runs.length > 0) await this.persistence.plan(runs);
    }

    private async startDue(now : Date) : Promise<void> {
        for (const run of await this.persistence.claimDue(now)) {
            const scheduled = this.machines.get(this.key(run.appId, run.workflowId));
            if (!scheduled) continue;
            try {
                await scheduled.machine.startJob(this.legacyPropertiesFor(run), undefined, run.runAt);
            } catch (error) {
                console.error(`[scheduler] could not start the ${run.runAt.toISOString()} run of "${run.workflowId}": ${error instanceof Error ? error.message : error}`);
            }
        }
    }

    // Spreads runs that would otherwise all fire on the same second. Applied
    // when the run is planned, not when it starts, so the time that was stored
    // is the time it actually runs.
    private withOffset(runAt : Date, [lowest, highest] : [number, number]) : Date {
        if (highest <= lowest) return runAt;
        return new Date(runAt.getTime() + Math.round(Math.random() * (highest - lowest)) + lowest);
    }

    // Legacy back-compat: see legacyScheduledFor.ts. The run is job.scheduledFor.
    private legacyPropertiesFor(run : ScheduledRun) : Map<string, any> {
        return new Map<string, any>([[LEGACY_SCHEDULED_FOR_PROPERTY, run.runAt.toISOString()]]);
    }

    private key(appId : string, workflowId : string) : string {
        return JSON.stringify([appId, workflowId]);
    }

}

export { JobRunScheduler };
