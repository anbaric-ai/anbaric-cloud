import {describe, expect, it} from "vitest";
import {PagesHandler} from "../../src/hosting/handlers/PagesHandler";
import {Request} from "../../src/hosting/Request";

const fakeRequest = () => {
    const written : { status? : number, body? : Buffer } = {};
    const response = {
        writeHead: (status : number) => { written.status = status; },
        end: (body? : Buffer) => { written.body = body; },
    } as any;
    return { request: new Request({ url: "/", headers: {}, method: "GET" } as any, response), written };
};

describe("PagesHandler", () => {

    it("serves the console unchanged when no script is configured", async () => {
        const { request, written } = fakeRequest();

        await new PagesHandler(undefined).handle(request);

        expect(written.status).toBe(200);
        expect(written.body!.toString()).not.toContain("<head><script");
    });

    it("puts the configured script at the top of the head", async () => {
        const { request, written } = fakeRequest();

        await new PagesHandler("/analytics/tag.js").handle(request);

        expect(written.body!.toString()).toContain('<head><script src="/analytics/tag.js"></script>');
    });

    it("refuses a script that is neither a path on this host nor an https url", () => {
        expect(() => new PagesHandler("http://tags.example/tag.js")).toThrow('ANBARIC_CONSOLE_SCRIPT_URL "http://tags.example/tag.js" must be a path on this host or an https url');
        expect(() => new PagesHandler("//tags.example/tag.js")).toThrow("ANBARIC_CONSOLE_SCRIPT_URL");
        expect(() => new PagesHandler('/tag.js"><script>alert(1)</script>')).toThrow("ANBARIC_CONSOLE_SCRIPT_URL");
    });

});
