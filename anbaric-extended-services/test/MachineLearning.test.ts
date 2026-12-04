import {mkdir, mkdtemp, readdir, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {gunzipSync} from "node:zlib";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {ExtendedServicesClient} from "../src/ExtendedServicesClient";
import {DEFAULT_LABEL, MachineLearning} from "../src/MachineLearning";
import {packFolder, unpackInto} from "../src/ml/archives";
import {LoadedModels} from "../src/ml/LoadedModels";
import {connectionTo, startFakeExtendedServices} from "./fakeExtendedServices";

const PREDICT_PY = `import json, os

def load(weights_dir):
    with open(os.path.join(weights_dir, "weights.json")) as weights:
        return json.load(weights)

def predict(model, input):
    if input.get("explode"):
        raise ValueError("asked to")
    return {"score": model["bias"] + input["x"]}
`;

describe("MachineLearning", () => {

    let service : Awaited<ReturnType<typeof startFakeExtendedServices>>;
    let workDir : string;
    let uploads : Array<{ url : string, body : Uint8Array }>;

    const answers : Record<string, unknown> = {};

    beforeEach(async () => {
        workDir = await mkdtemp(join(tmpdir(), "anbaric-ml-test-"));
        uploads = [];
        service = await startFakeExtendedServices((path, _body, response) => {
            const answer = Object.entries(answers).find(([pattern]) => new RegExp(pattern).test(path))?.[1];
            response.writeHead(answer === undefined ? 404 : 200, { "content-type": "application/json" });
            response.end(JSON.stringify(answer ?? { error: "Not found" }));
        });
    });

    afterEach(async () => {
        await service.close();
        await rm(workDir, { recursive: true, force: true });
    });

    const mlWith = (models? : LoadedModels) => {
        const client = new ExtendedServicesClient(connectionTo(service.baseUrl));
        return new MachineLearning(client, async (url, body) => { uploads.push({ url, body }); }, models);
    };

    it("prepares a dataset in gzipped JSON-lines parts and completes the version with its counts", async () => {
        answers["/versions$"] = { version: "v1" };
        answers["/parts$"] = { uploadUrl: "https://upload/part" };
        answers["/complete$"] = {};

        const records = Array.from({ length: 5 }, (_, index) => ({ id: index, text: "x".repeat(20) }));
        const prepared = await mlWith().prepare("leads", records, 100);

        expect(prepared).toEqual({ dataset: "leads", version: "v1", parts: 2, records: 5 });
        const lines = uploads.flatMap(upload => gunzipSync(upload.body).toString().trim().split("\n").map(line => JSON.parse(line)));
        expect(lines).toEqual(records);
        expect(service.received.at(-1)).toMatchObject({ path: "/ml/datasets/leads/versions/v1/complete", body: { parts: 2, records: 5 } });
    });

    it("prepares a dataset from a stream of records", async () => {
        answers["/versions$"] = { version: "v1" };
        answers["/parts$"] = { uploadUrl: "https://upload/part" };
        answers["/complete$"] = {};
        async function* stream() { yield { id: 1 }; yield { id: 2 }; }

        expect((await mlWith().prepare("leads", stream())).records).toBe(2);
    });

    it("uploads the model's code with the anbaric_ml helpers beside it, then starts the run", async () => {
        answers["/code$"] = { codeVersion: "c1", uploadUrl: "https://upload/code" };
        answers["/runs$"] = { run: "r1", status: "starting" };
        const code = join(workDir, "ml", "lead-score");
        await mkdir(code, { recursive: true });
        await writeFile(join(code, "train.py"), "print('training')\n");

        const run = await mlWith().train("lead-score", { dataset: "leads", code, instance: "gpu", hyperparameters: { epochs: 2 } });

        expect(run).toEqual({ run: "r1", status: "starting" });
        expect(service.received.at(-1)).toMatchObject({
            path: "/ml/models/lead-score/runs",
            body: { dataset: "leads", instance: "gpu", hyperparameters: { epochs: 2 }, codeVersion: "c1" },
        });
        const unpacked = join(workDir, "unpacked");
        await mkdir(unpacked);
        await writeFile(join(workDir, "code.tar.gz"), uploads[0].body);
        await unpackInto(join(workDir, "code.tar.gz"), unpacked);
        expect((await readdir(unpacked)).sort()).toEqual(["anbaric_ml.py", "train.py"]);
    });

    it("asks after a run, lists versions and points a label at one", async () => {
        answers["/ml/runs/r1$"] = { run: "r1", status: "completed", version: "r1" };
        answers["/versions$"] = { versions: [], labels: [] };
        answers["/labels/production$"] = { label: "production", version: "r1" };
        const ml = mlWith();

        expect((await ml.run("r1")).version).toBe("r1");
        expect(await ml.versions("lead-score")).toEqual({ versions: [], labels: [] });
        await ml.promote("lead-score", "r1");

        expect(service.received.at(-1)).toMatchObject({ path: "/ml/models/lead-score/labels/production", body: { version: "r1" } });
    });

    it("lists the app's models", async () => {
        answers["/ml/models$"] = { models: [{ model: "lead-score", versions: 2, latest: "r2", labels: [] }] };

        expect(await mlWith().models()).toEqual([{ model: "lead-score", versions: 2, latest: "r2", labels: [] }]);
    });

    it("makes a version the default, and removes the default to go back to the latest", async () => {
        answers["/labels/default$"] = { label: "default", version: "r1" };
        const ml = mlWith();

        await ml.promote("lead-score", "r1", DEFAULT_LABEL);
        await ml.removeLabel("lead-score", DEFAULT_LABEL);

        expect(service.received.slice(-2)).toEqual([
            expect.objectContaining({ method: "PUT", path: "/ml/models/lead-score/labels/default", body: { version: "r1" } }),
            expect.objectContaining({ method: "DELETE", path: "/ml/models/lead-score/labels/default" }),
        ]);
    });

    it("infers with the trained weights through the model's own predict.py, loading it once", async () => {
        const weights = join(workDir, "weights");
        await mkdir(weights);
        await writeFile(join(weights, "weights.json"), JSON.stringify({ bias: 10 }));
        await packFolder(weights, join(workDir, "model.tar.gz"));
        const tarball = new Uint8Array(await readFile(join(workDir, "model.tar.gz")));
        answers["/weights$"] = { version: "r1", downloadUrl: "https://download/weights" };

        const code = join(workDir, "ml", "lead-score");
        await mkdir(code, { recursive: true });
        await writeFile(join(code, "predict.py"), PREDICT_PY);

        const fetchWeights = vi.fn(async () => tarball);
        const client = new ExtendedServicesClient(connectionTo(service.baseUrl));
        const ml = mlWith(new LoadedModels(client, join(workDir, "cache"), fetchWeights));

        try {
            expect(await ml.infer("lead-score", { x: 1 }, { code })).toEqual({ score: 11 });
            expect(await ml.infer("lead-score", { x: 5 }, { code })).toEqual({ score: 15 });
            await expect(ml.infer("lead-score", { explode: true }, { code })).rejects.toThrow("The model could not predict: ValueError: asked to");
            expect(await ml.infer("lead-score", { x: 2 }, { code })).toEqual({ score: 12 });
            expect(fetchWeights).toHaveBeenCalledTimes(1);
        } finally {
            ml.stop();
        }
    }, 30_000);

});
