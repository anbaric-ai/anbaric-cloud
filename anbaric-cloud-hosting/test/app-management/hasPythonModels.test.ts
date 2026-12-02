import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it} from "vitest";
import {dockerfileFor} from "../../src/app-management/DockerBuildLayer";
import {hasPythonModels} from "../../src/app-management/hasPythonModels";

describe("hasPythonModels", () => {

    let appDir : string;

    beforeEach(async () => { appDir = await mkdtemp(join(tmpdir(), "anbaric-ml-app-")); });
    afterEach(async () => { await rm(appDir, { recursive: true, force: true }); });

    it("finds a model folder with a predict.py or a train.py", async () => {
        await mkdir(join(appDir, "ml", "lead-score"), { recursive: true });
        await writeFile(join(appDir, "ml", "lead-score", "predict.py"), "");

        expect(await hasPythonModels(appDir)).toBe(true);
    });

    it("finds nothing in an app without ml/, or with no Python in it", async () => {
        expect(await hasPythonModels(appDir)).toBe(false);

        await mkdir(join(appDir, "ml", "notes"), { recursive: true });
        await writeFile(join(appDir, "ml", "notes", "README.md"), "");
        expect(await hasPythonModels(appDir)).toBe(false);
    });

    it("gives an app with models Python and its models' requirements, failing the build if they will not install", () => {
        const dockerfile = dockerfileFor("base", "app.ts", true);

        expect(dockerfile).toContain("apt-get install -y --no-install-recommends python3 python3-venv");
        expect(dockerfile).toContain('/opt/anbaric-ml/bin/pip install --no-cache-dir -r "$requirements" || exit 1');
        expect(dockerfile).toContain("ENV ANBARIC_PYTHON=/opt/anbaric-ml/bin/python");
        expect(dockerfileFor("base", "app.ts")).not.toContain("python3");
    });

});
