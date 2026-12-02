import {ChildProcessWithoutNullStreams, spawn} from "node:child_process";
import {createInterface} from "node:readline";

type Pending = { resolve : (output : unknown) => void, reject : (error : Error) => void };

const READY_TIMEOUT_MS = 300_000;

/* One model, loaded once, in a Python process of its own, answering
   predictions over its standard input and output: a JSON line in, a JSON line
   back, matched by id so several can be in flight. The worker keeps that
   output for its answers alone and sends anything the model prints to
   standard error, which goes to the app's log. If the process dies, or never
   finishes loading, every prediction waiting on it fails with the reason, and
   the worker is done. */
class PythonWorker {

    private process : ChildProcessWithoutNullStreams;
    private pending = new Map<number, Pending>();
    private nextId = 1;
    private ready : Promise<void>;
    private exited? : Error;
    private retiring = false;

    constructor(workerScript : string, codeDir : string, weightsDir : string, helpersDir : string,
                python : string = process.env.ANBARIC_PYTHON ?? "python3") {
        this.process = spawn(python, [workerScript, codeDir, weightsDir], {
            stdio: ["pipe", "pipe", "pipe"],
            env: { ...process.env, PYTHONPATH: [helpersDir, process.env.PYTHONPATH].filter(Boolean).join(":") },
        });
        this.process.stderr.on("data", chunk => process.stderr.write(chunk));
        // A process that has died refuses what is written to it; that fails the prediction, not the app.
        this.process.stdin.on("error", () => undefined);

        const lines = createInterface({ input: this.process.stdout });
        this.ready = new Promise((resolve, reject) => {
            const giveUp = (error : Error) => {
                this.exited ??= error;
                reject(error);
                this.process.kill();
            };
            const timeout = setTimeout(() => giveUp(new Error(`The model in ${codeDir} did not load within ${READY_TIMEOUT_MS / 1000}s`)), READY_TIMEOUT_MS);
            timeout.unref();
            lines.on("line", line => {
                const message = this.parse(line);
                if (message?.ready) {
                    clearTimeout(timeout);
                    resolve();
                } else if (message?.id !== undefined) {
                    this.settle(message);
                }
            });
            this.process.on("exit", code => {
                clearTimeout(timeout);
                this.exited ??= new Error(`The model's Python process exited with code ${code}; see the app's log for why`);
                reject(this.exited);
                for (const waiting of this.pending.values()) waiting.reject(this.exited);
                this.pending.clear();
            });
            this.process.on("error", error => {
                clearTimeout(timeout);
                giveUp(new Error(`Could not start ${python} to run the model: ${error.message}`));
            });
        });
        // Awaited by every prediction; a load that fails before any is asked for must not bring the app down.
        this.ready.catch(() => undefined);
    }

    get alive() : boolean {
        return this.exited === undefined;
    }

    whenReady() : Promise<void> {
        return this.ready;
    }

    async predict(input : unknown) : Promise<unknown> {
        await this.ready;
        if (this.exited) throw this.exited;

        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.process.stdin.write(`${JSON.stringify({ id, input })}\n`, error => {
                if (! error || ! this.pending.delete(id)) return;
                reject(new Error(`The model's Python process could not take the prediction: ${error.message}`));
            });
        });
    }

    stop() : void {
        this.process.kill();
    }

    /* Stops once the predictions already asked of it have been answered, so
       a model being replaced never fails what it has in hand. */
    retire() : void {
        this.retiring = true;
        if (this.pending.size === 0) this.stop();
    }

    private settle(message : { id : number, output? : unknown, error? : string }) : void {
        const waiting = this.pending.get(message.id);
        if (! waiting) return;

        this.pending.delete(message.id);
        if (message.error !== undefined) waiting.reject(new Error(`The model could not predict: ${message.error}`));
        else waiting.resolve(message.output);
        if (this.retiring && this.pending.size === 0) this.stop();
    }

    private parse(line : string) : any {
        try {
            return JSON.parse(line);
        } catch {
            process.stdout.write(`${line}\n`);
            return undefined;
        }
    }

}

export { PythonWorker };
