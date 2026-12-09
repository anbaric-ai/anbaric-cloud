import {describe, expect, it} from "vitest";
import {PlatformDocs} from "../../src/mcp/PlatformDocs";

describe("PlatformDocs", () => {

    it("lists and reads the docs the anbaric package ships", async () => {
        const docs = new PlatformDocs();

        expect(await docs.list()).toEqual(expect.arrayContaining(["agents/building.md", "agents/instructions.md", "agents/start.md", "api/state-machine.md"]));
        expect(await docs.read("agents/skill.md")).toContain("name: anbaric");
    });

    it("joins several docs, each under its own path", async () => {
        const joined = await new PlatformDocs().joined(["agents/skill.md", "agents/instructions.md"]);

        expect(joined).toMatch(/<!-- agents\/skill\.md -->[\s\S]*<!-- agents\/instructions\.md -->/);
    });

    it("reads nothing outside the docs, and nothing but markdown", async () => {
        const docs = new PlatformDocs();

        await expect(docs.read("../package.json")).rejects.toThrow("No doc");
        await expect(docs.read("../../anbaric/docs/../package.json")).rejects.toThrow("No doc");
    });

    it("keeps the preloaded instructions within what an agent is shown, and pointing at the start guide", async () => {
        const instructions = await new PlatformDocs().read("agents/instructions.md");

        expect(instructions.length).toBeLessThan(4096);
        expect(instructions).toContain("anbaric_start");
    });

});
