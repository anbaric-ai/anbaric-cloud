import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {createServer, Server} from "node:http";
import {AddressInfo} from "node:net";
import {PlatformClient} from "../src/PlatformClient";
import {AppSettingsCommand} from "../src/commands/AppSettingsCommand";

type Recorded = { method : string, path : string, body : any };

const APP = { appName: "scorer", status: "running", size: "small", subdomain: "scorer", url: "https://scorer.example", zeroDowntime: false, public: false };
const SUMMARY = {
    perApp: { display: "£20.00" }, perLargeApp: { display: "£50.00" }, perMlApp: { display: "£100.00" }, perMlXlApp: { display: "£350.00" },
    perZeroDowntime: { display: "£10.00" }, perPublicApp: { display: "£100.00" },
};

const stubPlatform = (recorded : Array<Recorded>, summary : unknown = SUMMARY) : Promise<{ server : Server, baseUrl : string }> =>
    new Promise(resolve => {
        const server = createServer((request, response) => {
            const chunks : Array<Buffer> = [];
            request.on("data", chunk => chunks.push(chunk));
            request.on("end", () => {
                recorded.push({ method: request.method ?? "", path: request.url ?? "", body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined });
                response.writeHead(200, { "content-type": "application/json" });
                response.end(JSON.stringify(request.url === "/api/v2/billing/summary" ? summary : APP));
            });
        });
        server.listen(0, "127.0.0.1", () => resolve({ server, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }));
    });

describe("AppSettingsCommand", () => {

    let server : Server;
    let recorded : Array<Recorded>;
    let printed : Array<string>;

    beforeEach(() => {
        recorded = [];
        printed = [];
        vi.spyOn(console, "log").mockImplementation((line : string) => { printed.push(line); });
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        server?.close();
        vi.restoreAllMocks();
    });

    it("shows the app's size, address and switches with their prices", async () => {
        const stub = await stubPlatform(recorded);
        server = stub.server;

        expect(await new AppSettingsCommand(new PlatformClient({ platformUrl: stub.baseUrl })).show("scorer")).toBe(0);

        expect(printed.join("\n")).toContain("Small");
        expect(printed.join("\n")).toContain("£20.00/mo");
        expect(printed.join("\n")).toContain("https://scorer.example");
    });

    it("says what a bigger instance costs, then moves the app onto it with --yes", async () => {
        const stub = await stubPlatform(recorded);
        server = stub.server;

        expect(await new AppSettingsCommand(new PlatformClient({ platformUrl: stub.baseUrl }), true).set("scorer", { size: "ml" })).toBe(0);

        expect(printed.join("\n")).toContain("ML Optimized costs £100.00 a month, instead of £20.00 for Small");
        expect(recorded).toContainEqual({ method: "PUT", path: "/api/v2/apps/scorer/size", body: { size: "ml" } });
    });

    it("changes nothing that costs money when not confirmed and not told --yes", async () => {
        const stub = await stubPlatform(recorded);
        server = stub.server;

        expect(await new AppSettingsCommand(new PlatformClient({ platformUrl: stub.baseUrl })).set("scorer", { public: true })).toBe(1);

        expect(recorded.filter(request => request.method === "PUT")).toHaveLength(0);
    });

    it("changes the address and switches through their own endpoints", async () => {
        const stub = await stubPlatform(recorded);
        server = stub.server;

        await new AppSettingsCommand(new PlatformClient({ platformUrl: stub.baseUrl }), true)
            .set("scorer", { subdomain: "leads", zeroDowntime: true, public: false });

        expect(recorded).toContainEqual({ method: "PUT", path: "/api/v2/apps/scorer/subdomain", body: { subdomain: "leads" } });
        expect(recorded).toContainEqual({ method: "PUT", path: "/api/v2/apps/scorer/zero-downtime", body: { on: true } });
        expect(recorded).toContainEqual({ method: "PUT", path: "/api/v2/apps/scorer/public", body: { on: false } });
    });

    it("quotes no price to an invoiced tenant, but still says a change costs money", async () => {
        const stub = await stubPlatform(recorded, { billing: "invoiced" });
        server = stub.server;

        await new AppSettingsCommand(new PlatformClient({ platformUrl: stub.baseUrl }), true).set("scorer", { size: "ml_xl" });

        expect(printed.join("\n")).toContain("ML Optimized XL costs more, which your invoice will show");
    });

    it("refuses a set with nothing to change", async () => {
        const stub = await stubPlatform(recorded);
        server = stub.server;

        expect(await new AppSettingsCommand(new PlatformClient({ platformUrl: stub.baseUrl }), true).set("scorer", {})).toBe(1);
    });

});
