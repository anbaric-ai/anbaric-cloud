import {cp, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {gzipSync} from "node:zlib";
import {ExtendedServicesClient} from "./ExtendedServicesClient.js";
import {packFolder} from "./ml/archives.js";
import {LoadedModels, WeightsChoice} from "./ml/LoadedModels.js";
import {ANBARIC_ML_PY} from "./ml/pythonSources.js";

type Upload = (url : string, body : Uint8Array) => Promise<void>;

/* Where training runs: a CPU machine suits gradient-boosted trees, small
   networks and bandits; a GPU suits fine-tuning a language model like BERT;
   gpu-large suits larger models or bigger batches. */
type TrainingInstance = "cpu" | "gpu" | "gpu-large";

type PreparedDataset = {
    dataset : string,
    version : string,
    parts : number,
    records : number,
};

type TrainOptions = {
    dataset : string,
    // A particular version of the dataset; the latest complete one otherwise.
    datasetVersion? : string,
    // The folder holding train.py, predict.py and requirements.txt; ml/<model> otherwise.
    code? : string,
    instance? : TrainingInstance,
    // Cheaper, but may be interrupted; train.py should save checkpoints to resume from.
    spot? : boolean,
    maxRuntimeSeconds? : number,
    hyperparameters? : Record<string, unknown>,
};

type TrainingRun = {
    run : string,
    model : string,
    status : "starting" | "training" | "completed" | "failed" | "stopped",
    dataset : string,
    datasetVersion : string,
    instanceClass : TrainingInstance,
    createdAt : string,
    finishedAt? : string,
    // The model version a completed run produced.
    version? : string,
    failureReason? : string,
};

type ModelVersions = {
    versions : Array<{ version : string, run : string, dataset : string, datasetVersion : string, createdAt : string }>,
    labels : Array<{ label : string, version : string, labelledAt : string }>,
};

type InferOptions = WeightsChoice & {
    // The folder holding predict.py; ml/<model> otherwise.
    code? : string,
};

const PART_BYTES = 64 * 1024 * 1024;

const upload : Upload = async (url, body) => {
    const response = await fetch(url, { method: "PUT", body: new Uint8Array(body) });
    if (! response.ok) throw new Error(`Could not upload to Anbaric Extended Services storage: status ${response.status}`);
};

/* Machine learning for an app, in three steps: prepare a dataset from the
   app's own records, train a model on it with the app's Python code on
   machines sized for the job, and infer with the weights that training
   produced, in the app itself. Every training run makes a new version of the
   model; a label such as "production" points at the version to use, so a run
   can be checked before it is put to work.

   A model's code lives in the app, by default in ml/<model>/: a train.py that
   reads the dataset and saves weights, a predict.py with load(weights_dir) and
   predict(model, input), and a requirements.txt. Both can `import anbaric_ml`.
   Inference needs Python in the app, which the ML Optimized instance sizes
   provide. */
class MachineLearning {

    private models : LoadedModels;

    constructor(private client : ExtendedServicesClient = new ExtendedServicesClient(),
                private uploadTo : Upload = upload,
                models? : LoadedModels) {
        this.models = models ?? new LoadedModels(client);
    }

    /* Uploads records as a new version of a dataset, in parts, so a dataset
       far larger than memory can be prepared from a stream of them. */
    async prepare(dataset : string, records : Iterable<unknown> | AsyncIterable<unknown>, partBytes : number = PART_BYTES) : Promise<PreparedDataset> {
        const datasetPath = `/ml/datasets/${encodeURIComponent(dataset)}/versions`;
        const { version } = await this.client.postJson<{ version : string }>(datasetPath, {});

        let lines : Array<string> = [];
        let bytes = 0;
        let parts = 0;
        let count = 0;
        const flush = async () => {
            if (lines.length === 0) return;
            parts++;
            const { uploadUrl } = await this.client.postJson<{ uploadUrl : string }>(`${datasetPath}/${version}/parts`, { part: parts });
            await this.uploadTo(uploadUrl, gzipSync(lines.join("")));
            lines = [];
            bytes = 0;
        };

        for await (const record of records) {
            const line = `${JSON.stringify(record)}\n`;
            lines.push(line);
            bytes += line.length;
            count++;
            if (bytes >= partBytes) await flush();
        }
        await flush();

        await this.client.postJson(`${datasetPath}/${version}/complete`, { parts, records: count });
        return { dataset, version, parts, records: count };
    }

    /* Starts training and answers at once with the run, which takes minutes
       to hours: ask after it with run(), from a state that waits for it. */
    async train(model : string, options : TrainOptions) : Promise<TrainingRun> {
        const modelPath = `/ml/models/${encodeURIComponent(model)}`;
        const { codeVersion, uploadUrl } = await this.client.postJson<{ codeVersion : string, uploadUrl : string }>(`${modelPath}/code`, {});
        await this.uploadTo(uploadUrl, await this.bundle(this.codeDirFor(model, options.code)));

        const { code, ...request } = options;
        return this.client.postJson<TrainingRun>(`${modelPath}/runs`, { ...request, codeVersion });
    }

    async run(run : string) : Promise<TrainingRun> {
        return this.client.getJson<TrainingRun>(`/ml/runs/${encodeURIComponent(run)}`);
    }

    async versions(model : string) : Promise<ModelVersions> {
        return this.client.getJson<ModelVersions>(`/ml/models/${encodeURIComponent(model)}/versions`);
    }

    /* Points a label at a version, so inference that asks for the label moves
       onto it within a minute. */
    async promote(model : string, version : string, label : string = "production") : Promise<void> {
        await this.client.putJson(`/ml/models/${encodeURIComponent(model)}/labels/${encodeURIComponent(label)}`, { version });
    }

    /* One prediction from the model: the named version, the version a label
       points at, or the latest. The first call loads the model, which can take
       a while; later ones reuse it. */
    async infer<T = unknown>(model : string, input : unknown, options : InferOptions = {}) : Promise<T> {
        const { code, ...choice } = options;
        const worker = await this.models.workerFor(model, choice, this.codeDirFor(model, code));
        return await worker.predict(input) as T;
    }

    stop() : void {
        this.models.stopAll();
    }

    private codeDirFor(model : string, code? : string) : string {
        return resolve(code ?? join("ml", model));
    }

    private async bundle(codeDir : string) : Promise<Uint8Array> {
        const staging = await mkdtemp(join(tmpdir(), "anbaric-ml-code-"));
        try {
            const code = join(staging, "code");
            await cp(codeDir, code, { recursive: true });
            await writeFile(join(code, "anbaric_ml.py"), ANBARIC_ML_PY);
            await packFolder(code, join(staging, "code.tar.gz"));
            return new Uint8Array(await readFile(join(staging, "code.tar.gz")));
        } finally {
            await rm(staging, { recursive: true, force: true });
        }
    }

}

export { MachineLearning };
export type { InferOptions, ModelVersions, PreparedDataset, TrainingInstance, TrainingRun, TrainOptions };
