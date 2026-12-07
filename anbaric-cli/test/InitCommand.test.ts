import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {InitCommand} from "../src/commands/InitCommand";

describe("InitCommand", () => {

    let parentDir : string;

    beforeEach(async () => {
        parentDir = await mkdtemp(join(tmpdir(), "anbaric-init-"));
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await rm(parentDir, { recursive: true, force: true });
    });

    const readJson = async (projectDir : string, path : string) =>
        JSON.parse(await readFile(join(projectDir, path), "utf8"));

    const readText = (projectDir : string, path : string) => readFile(join(projectDir, path), "utf8");

    it("writes every template file into a new directory", async () => {
        const projectDir = join(parentDir, "crm");

        expect(await new InitCommand({}, "1.88.0").run(projectDir)).toBe(0);

        for (const path of [".anbaric/app-config.json", "package.json", "tsconfig.json", "src/main.ts", "src/machine.ts"]) {
            expect(existsSync(join(projectDir, path))).toBe(true);
        }
    });

    it("substitutes the app name and port into the config, manifest and server", async () => {
        const projectDir = join(parentDir, "somewhere");

        await new InitCommand({ name: "orders", port: 4100 }, "1.88.0").run(projectDir);

        expect(await readJson(projectDir, ".anbaric/app-config.json")).toEqual({ name: "orders", internalPort: 4100 });
        expect((await readJson(projectDir, "package.json")).name).toBe("orders");
        expect(await readText(projectDir, "src/main.ts")).toContain("process.env.PORT ?? 4100");
    });

    it("pins the anbaric dependency to the CLI's own version", async () => {
        const projectDir = join(parentDir, "crm");

        await new InitCommand({}, "1.88.0").run(projectDir);

        expect((await readJson(projectDir, "package.json")).dependencies).toEqual({ anbaric: "^1.88.0" });
    });

    it("names the app after its directory, normalized to the app name rules", async () => {
        const projectDir = join(parentDir, "My CRM");

        await new InitCommand({}, "1.88.0").run(projectDir);

        expect(await readJson(projectDir, ".anbaric/app-config.json")).toEqual({ name: "my-crm", internalPort: 3000 });
    });

    it("rejects an invalid app name", async () => {
        await expect(new InitCommand({ name: "Not Valid!" }, "1.88.0").run(join(parentDir, "crm")))
            .rejects.toThrowError('Invalid app name "Not Valid!"');
    });

    it("rejects an invalid port", async () => {
        await expect(new InitCommand({ port: 99999 }, "1.88.0").run(join(parentDir, "crm")))
            .rejects.toThrowError('Invalid internal port "99999"');
    });

    it("writes nothing when any template file already exists", async () => {
        const projectDir = join(parentDir, "crm");
        await mkdir(projectDir);
        await writeFile(join(projectDir, "package.json"), "{\"name\": \"mine\"}");

        expect(await new InitCommand({}, "1.88.0").run(projectDir)).toBe(1);

        expect(await readText(projectDir, "package.json")).toBe("{\"name\": \"mine\"}");
        expect(existsSync(join(projectDir, "src"))).toBe(false);
        expect(console.error).toHaveBeenCalledWith(expect.stringContaining("package.json"));
    });

    it("overwrites existing files when forced", async () => {
        const projectDir = join(parentDir, "crm");
        await mkdir(projectDir);
        await writeFile(join(projectDir, "package.json"), "{\"name\": \"mine\"}");

        expect(await new InitCommand({ force: true }, "1.88.0").run(projectDir)).toBe(0);

        expect((await readJson(projectDir, "package.json")).name).toBe("crm");
        expect(existsSync(join(projectDir, "src", "machine.ts"))).toBe(true);
    });

});
