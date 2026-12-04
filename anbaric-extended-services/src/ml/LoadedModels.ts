import {mkdir, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ExtendedServicesClient} from "../ExtendedServicesClient.js";
import {unpackInto} from "./archives.js";
import {PythonWorker} from "./PythonWorker.js";
import {ANBARIC_ML_PY, WORKER_PY} from "./pythonSources.js";

type Download = (url : string) => Promise<Uint8Array>;

type WeightsChoice = { version? : string, label? : string };

type Weights = { version : string, downloadUrl : string };

type Loaded = { version : string, worker : PythonWorker, checkedAt : number, refreshing : boolean, usedAt : number };

const RECHECK_MS = 60_000;
const PINNED_IDLE_MS = 10 * 60_000;

const download : Download = async url => {
    const response = await fetch(url);
    if (! response.ok) throw new Error(`Could not download the model's weights: status ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
};

const exists = (path : string) : Promise<boolean> => stat(path).then(() => true, () => false);

/* The models an app has loaded to infer with, each in its own Python worker,
   kept between predictions so a warm prediction is one message to Python and
   back. Everything slow happens once and is shared: concurrent first calls
   wait on the same load, and a version's weights are downloaded once.

   A model asked for by version is that version for good. One asked for by
   label, or as the default, is checked for a newer version at most once a
   minute - in the background, never on a prediction's path. When there is
   one, its worker takes over once it is ready, and the old one finishes what
   it has in hand before it stops. A check that fails leaves the current
   worker serving. A version asked for by name and then left alone for ten
   minutes - one being evaluated, say - is stopped, so it does not hold its
   memory for good; asked for again, it loads again. */
class LoadedModels {

    private loaded = new Map<string, Promise<Loaded>>();
    private downloads = new Map<string, Promise<string>>();
    private helpersDir? : Promise<string>;
    private idleSweep? : NodeJS.Timeout;

    constructor(private client : ExtendedServicesClient,
                private workDir : string = join(tmpdir(), "anbaric-ml"),
                private fetchWeights : Download = download,
                private now : () => number = () => Date.now()) {
    }

    async workerFor(model : string, choice : WeightsChoice, codeDir : string) : Promise<PythonWorker> {
        const key = `${model}|${choice.version ?? ""}|${choice.label ?? ""}|${codeDir}`;

        let loading = this.loaded.get(key);
        if (! loading) {
            loading = this.load(model, choice, codeDir);
            this.loaded.set(key, loading);
        }

        let loaded : Loaded;
        try {
            loaded = await loading;
        } catch (error) {
            if (this.loaded.get(key) === loading) this.loaded.delete(key);
            throw error;
        }

        if (! loaded.worker.alive) {
            if (this.loaded.get(key) === loading) this.loaded.delete(key);
            return this.workerFor(model, choice, codeDir);
        }

        loaded.usedAt = this.now();
        if (choice.version) this.sweepIdlePinned();
        if (! choice.version && ! loaded.refreshing && this.now() - loaded.checkedAt >= RECHECK_MS) {
            void this.refresh(key, loaded, model, choice, codeDir);
        }
        return loaded.worker;
    }

    stopAll() : void {
        if (this.idleSweep) clearInterval(this.idleSweep);
        this.idleSweep = undefined;
        for (const loading of this.loaded.values()) loading.then(loaded => loaded.worker.stop(), () => undefined);
        this.loaded.clear();
    }

    private async load(model : string, choice : WeightsChoice, codeDir : string) : Promise<Loaded> {
        const weights = await this.weightsFor(model, choice);
        const worker = await this.start(model, weights, codeDir);
        return { version: weights.version, worker, checkedAt: this.now(), refreshing: false, usedAt: this.now() };
    }

    private sweepIdlePinned() : void {
        this.idleSweep ??= setInterval(() => void this.stopIdlePinned(), 60_000);
        this.idleSweep.unref();
    }

    async stopIdlePinned() : Promise<void> {
        for (const [key, loading] of this.loaded) {
            if (! key.split("|")[1]) continue;
            const loaded = await loading.catch(() => undefined);
            if (loaded && this.now() - loaded.usedAt >= PINNED_IDLE_MS && this.loaded.get(key) === loading) {
                this.loaded.delete(key);
                loaded.worker.retire();
            }
        }
    }

    private async refresh(key : string, current : Loaded, model : string, choice : WeightsChoice, codeDir : string) : Promise<void> {
        current.refreshing = true;
        try {
            const weights = await this.weightsFor(model, choice);
            if (weights.version !== current.version) {
                const worker = await this.start(model, weights, codeDir);
                await worker.whenReady().catch(error => {
                    worker.stop();
                    throw error;
                });
                this.loaded.set(key, Promise.resolve({ version: weights.version, worker, checkedAt: this.now(), refreshing: false, usedAt: current.usedAt }));
                current.worker.retire();
            }
            current.checkedAt = this.now();
        } catch (error) {
            console.warn(`[anbaric-ml] could not check for a newer version of "${model}"; the loaded one keeps serving: ${error instanceof Error ? error.message : error}`);
            current.checkedAt = this.now();
        } finally {
            current.refreshing = false;
        }
    }

    private weightsFor(model : string, choice : WeightsChoice) : Promise<Weights> {
        return this.client.postJson<Weights>(`/ml/models/${encodeURIComponent(model)}/weights`, choice);
    }

    private async start(model : string, weights : Weights, codeDir : string) : Promise<PythonWorker> {
        const [weightsDir, helpersDir] = await Promise.all([this.downloaded(model, weights), this.helpers()]);
        return new PythonWorker(join(helpersDir, "anbaric_ml_worker.py"), codeDir, weightsDir, helpersDir);
    }

    private downloaded(model : string, weights : Weights) : Promise<string> {
        const weightsDir = join(this.workDir, "weights", model, weights.version);
        let downloading = this.downloads.get(weightsDir);
        if (! downloading) {
            downloading = this.download(weightsDir, weights.downloadUrl);
            this.downloads.set(weightsDir, downloading);
            downloading.catch(() => this.downloads.delete(weightsDir));
        }
        return downloading;
    }

    private async download(weightsDir : string, downloadUrl : string) : Promise<string> {
        if (await exists(join(weightsDir, ".complete"))) return weightsDir;

        await rm(weightsDir, { recursive: true, force: true });
        await mkdir(weightsDir, { recursive: true });
        const tarball = join(weightsDir, "model.tar.gz");
        await writeFile(tarball, await this.fetchWeights(downloadUrl));
        await unpackInto(tarball, weightsDir);
        await rm(tarball);
        await writeFile(join(weightsDir, ".complete"), "");
        return weightsDir;
    }

    private helpers() : Promise<string> {
        this.helpersDir ??= (async () => {
            const helpersDir = join(this.workDir, "python");
            await mkdir(helpersDir, { recursive: true });
            await writeFile(join(helpersDir, "anbaric_ml.py"), ANBARIC_ML_PY);
            await writeFile(join(helpersDir, "anbaric_ml_worker.py"), WORKER_PY);
            return helpersDir;
        })();
        this.helpersDir.catch(() => { this.helpersDir = undefined; });
        return this.helpersDir;
    }

}

export { LoadedModels };
export type { Download, WeightsChoice };
