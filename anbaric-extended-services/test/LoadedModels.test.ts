import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {ExtendedServicesClient} from "../src/ExtendedServicesClient";
import {packFolder} from "../src/ml/archives";
import {LoadedModels} from "../src/ml/LoadedModels";
import {connectionTo, startFakeExtendedServices} from "./fakeExtendedServices";

const PREDICT_PY = `import json, os, time

def load(weights_dir):
    with open(os.path.join(weights_dir, "weights.json")) as weights:
        return json.load(weights)

def predict(model, input):
    if input.get("slow"):
        time.sleep(0.5)
    return {"version": model["version"]}
`;

describe("LoadedModels", () => {

    let workDir : string;
    let codeDir : string;
    let service : Awaited<ReturnType<typeof startFakeExtendedServices>>;
    let current : { version : string } | { error : string };
    let clock : number;
    let models : LoadedModels;
    const tarballs = new Map<string, Uint8Array>();

    const weightsOf = async (version : string) => {
        const folder = join(workDir, `weights-${version}`);
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, "weights.json"), JSON.stringify({ version }));
        await packFolder(folder, join(workDir, `${version}.tar.gz`));
        tarballs.set(version, new Uint8Array(await readFile(join(workDir, `${version}.tar.gz`))));
    };

    const fetchWeights = vi.fn(async (url : string) => {
        await new Promise(resolve => setTimeout(resolve, 50));
        return tarballs.get(url.split("/").pop()!)!;
    });

    beforeEach(async () => {
        workDir = await mkdtemp(join(tmpdir(), "anbaric-loaded-models-"));
        codeDir = join(workDir, "code");
        await mkdir(codeDir);
        await writeFile(join(codeDir, "predict.py"), PREDICT_PY);
        await weightsOf("v1");
        await weightsOf("v2");
        current = { version: "v1" };
        clock = 0;
        fetchWeights.mockClear();

        service = await startFakeExtendedServices((_path, _body, response) => {
            const answer = "error" in current ? current : { version: current.version, downloadUrl: `https://download/${current.version}` };
            response.writeHead("error" in current ? 502 : 200, { "content-type": "application/json" });
            response.end(JSON.stringify(answer));
        });
        models = new LoadedModels(new ExtendedServicesClient(connectionTo(service.baseUrl)), join(workDir, "cache"), fetchWeights, () => clock);
    });

    afterEach(async () => {
        models.stopAll();
        await service.close();
        await rm(workDir, { recursive: true, force: true });
    });

    const predict = async (input : object = {}) =>
        (await models.workerFor("scorer", { label: "production" }, codeDir)).predict(input);

    it("loads a model once when several ask for it at the same moment", async () => {
        const answers = await Promise.all([predict(), predict(), predict()]);

        expect(answers).toEqual([{ version: "v1" }, { version: "v1" }, { version: "v1" }]);
        expect(fetchWeights).toHaveBeenCalledTimes(1);
        expect(service.received).toHaveLength(1);
    }, 30_000);

    it("answers a warm prediction without asking the service anything", async () => {
        await predict();
        clock = 59_000;

        await predict();
        await predict();

        expect(service.received).toHaveLength(1);
    }, 30_000);

    it("checks for a newer version in the background, never holding up a prediction", async () => {
        await predict();
        current = { version: "v2" };
        clock = 61_000;

        expect(await predict()).toEqual({ version: "v1" });

        await vi.waitFor(async () => expect(await predict()).toEqual({ version: "v2" }), { timeout: 20_000, interval: 50 });
    }, 30_000);

    it("lets the old model finish what it has in hand when a newer one takes over", async () => {
        await predict();
        const inFlight = predict({ slow: true });
        current = { version: "v2" };
        clock = 61_000;
        await predict();

        await vi.waitFor(async () => expect(await predict()).toEqual({ version: "v2" }), { timeout: 20_000, interval: 50 });
        expect(await inFlight).toEqual({ version: "v1" });
    }, 30_000);

    it("keeps serving the loaded model when a check for a newer one fails", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {});
        await predict();
        current = { error: "Extended Services are briefly unavailable" };
        clock = 61_000;

        expect(await predict()).toEqual({ version: "v1" });
        await vi.waitFor(() => expect(console.warn).toHaveBeenCalled());
        expect(await predict()).toEqual({ version: "v1" });
    }, 30_000);

    it("fails a prediction sent to a model whose process has just died, without bringing the app down", async () => {
        const worker = await models.workerFor("scorer", { label: "production" }, codeDir);
        await worker.predict({});

        worker.stop();
        const results = await Promise.allSettled([worker.predict({}), worker.predict({}), worker.predict({})]);

        expect(results.every(result => result.status === "rejected")).toBe(true);
    }, 30_000);

    it("stops a version asked for by name once it has been left alone for ten minutes, and loads it again if asked", async () => {
        const pinned = await models.workerFor("scorer", { version: "v1" }, codeDir);
        await pinned.predict({});

        clock = 9 * 60_000;
        await models.stopIdlePinned();
        expect(pinned.alive).toBe(true);

        clock = 11 * 60_000;
        await models.stopIdlePinned();
        await vi.waitFor(() => expect(pinned.alive).toBe(false));

        expect(await (await models.workerFor("scorer", { version: "v1" }, codeDir)).predict({})).toEqual({ version: "v1" });
    }, 30_000);

    it("hands back predictions whatever predict.py prints, and fails one it cannot return as JSON", async () => {
        await writeFile(join(codeDir, "predict.py"), `import json, os, sys
def load(weights_dir):
    sys.stdout.write("loading without a newline")
    print("noisy load")
    return None
def predict(model, input):
    print("noisy predict", end="")
    return float("nan") if input.get("nan") else {"ok": True}
`);
        const worker = await models.workerFor("scorer", { version: "v1" }, codeDir);

        expect(await worker.predict({})).toEqual({ ok: true });
        await expect(worker.predict({ nan: true })).rejects.toThrow("could not be returned as JSON");
        expect(await worker.predict({})).toEqual({ ok: true });
    }, 30_000);

});
