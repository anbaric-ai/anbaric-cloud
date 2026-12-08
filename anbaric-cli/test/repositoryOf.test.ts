import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {afterEach, beforeEach, describe, expect, it} from "vitest";
import {repositoryOf} from "../src/repositoryOf";

describe("repositoryOf", () => {

    let appDir : string;

    beforeEach(async () => {
        appDir = await mkdtemp(join(tmpdir(), "anbaric-repository-"));
    });

    afterEach(async () => {
        await rm(appDir, { recursive: true, force: true });
    });

    const manifest = (contents : unknown) => writeFile(join(appDir, "package.json"), JSON.stringify(contents));

    it("reads package.json's repository, as a string or as { url }", async () => {
        await manifest({ name: "crm", repository: "github:acme/crm" });
        expect(await repositoryOf(appDir)).toBe("github:acme/crm");

        await manifest({ name: "crm", repository: { type: "git", url: "https://github.com/acme/crm.git" } });
        expect(await repositoryOf(appDir)).toBe("https://github.com/acme/crm.git");
    });

    it("finds none when there is no repository, or no package.json", async () => {
        expect(await repositoryOf(appDir)).toBeUndefined();

        await manifest({ name: "crm" });
        expect(await repositoryOf(appDir)).toBeUndefined();
    });

});
