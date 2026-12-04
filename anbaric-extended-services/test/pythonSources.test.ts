import {execFile} from "node:child_process";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {promisify} from "node:util";
import {afterEach, beforeEach, describe, expect, it} from "vitest";
import {ANBARIC_ML_PY} from "../src/ml/pythonSources";

const run = promisify(execFile);

let workDir : string;

const reportsFrom = async (script : string) : Promise<Array<{ step : number, metrics : Record<string, number> }>> => {
    await writeFile(join(workDir, "train.py"), `import anbaric_ml\n${script}\n`);
    const { stdout } = await run(process.env.ANBARIC_PYTHON ?? "python3", ["train.py"], { cwd: workDir });
    return stdout.split("\n").filter(line => line.startsWith("[anbaric-metric] ")).map(line => JSON.parse(line.slice("[anbaric-metric] ".length)));
};

describe("anbaric_ml.py", () => {

    beforeEach(async () => {
        workDir = await mkdtemp(join(tmpdir(), "anbaric-ml-py-"));
        await writeFile(join(workDir, "anbaric_ml.py"), ANBARIC_ML_PY);
    });

    afterEach(async () => {
        await rm(workDir, { recursive: true, force: true });
    });

    it("reports named metrics as tagged lines, numbering steps it is not given", async () => {
        expect(await reportsFrom("anbaric_ml.report(loss=0.9)\nanbaric_ml.report(loss=0.5, val_loss=0.6)\nanbaric_ml.report(step=10, loss=0.2)")).toEqual([
            { step: 0, metrics: { loss: 0.9 } },
            { step: 1, metrics: { loss: 0.5, val_loss: 0.6 } },
            { step: 10, metrics: { loss: 0.2 } },
        ]);
    });

    it("leaves out values that are not finite", async () => {
        expect(await reportsFrom("anbaric_ml.report(loss=float('nan'), accuracy=0.5)")).toEqual([{ step: 0, metrics: { accuracy: 0.5 } }]);
    });

    it("scores a binary classifier on its positive class", async () => {
        const [report] = await reportsFrom("anbaric_ml.evaluate([1, 1, 1, 0, 0], [1, 1, 0, 1, 0])");

        expect(report.metrics).toEqual({ accuracy: 0.6, precision: 2 / 3, recall: 2 / 3, f1: 2 / 3 });
    });

    it("averages precision and recall over the classes of a multi-class one, under a prefix", async () => {
        const [report] = await reportsFrom("anbaric_ml.evaluate(['a', 'b', 'c', 'c'], ['a', 'b', 'c', 'a'], prefix='val_')");

        expect(report.metrics.val_accuracy).toBe(0.75);
        expect(report.metrics.val_precision).toBeCloseTo((0.5 + 1 + 1) / 3);
        expect(report.metrics.val_recall).toBeCloseTo((1 + 1 + 0.5) / 3);
    });

});
