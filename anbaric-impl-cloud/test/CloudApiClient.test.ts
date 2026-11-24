import {afterEach, describe, expect, it} from "vitest";
import {createServer, Server} from "node:http";
import {AddressInfo} from "node:net";
import {CloudApiClient} from "../src/CloudApiClient";

const startServer = (answers : boolean) : Promise<{ server : Server, url : string }> =>
    new Promise(resolve => {
        const server = createServer((request, response) => {
            if (! answers) return;
            response.writeHead(200, { "content-type": "application/json" });
            response.end(JSON.stringify({ ok: true }));
        });
        server.listen(0, "127.0.0.1", () => resolve({
            server,
            url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        }));
    });

describe("CloudApiClient", () => {

    let server : Server | undefined;

    afterEach(async () => {
        server?.closeAllConnections();
        await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
        server = undefined;
    });

    it("returns the platform's answer", async () => {
        const started = await startServer(true);
        server = started.server;

        expect(await new CloudApiClient(started.url).request("GET", "/jobs/stats")).toEqual({ ok: true });
    });

    it("fails a request the platform never answers, naming the call", async () => {
        const started = await startServer(false);
        server = started.server;

        await expect(new CloudApiClient(started.url, 100).request("POST", "/queue/confirm", {}))
            .rejects.toThrow('POST /queue/confirm had no answer from the platform within 0.1s');
    });

    it("fails a file transfer the platform never answers", async () => {
        const started = await startServer(false);
        server = started.server;

        await expect(new CloudApiClient(started.url, 60_000, 100).requestBytes("GET", "/files/a.txt"))
            .rejects.toThrow('GET /files/a.txt had no answer from the platform within 0.1s');
    });

});
