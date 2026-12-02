import {afterEach, describe, expect, it} from "vitest";
import {ExtendedServicesClient} from "../src/ExtendedServicesClient";
import {WebPages} from "../src/WebPages";
import {answerJson, connectionTo, startFakeExtendedServices} from "./fakeExtendedServices";

describe("WebPages", () => {

    let service : Awaited<ReturnType<typeof startFakeExtendedServices>>;

    afterEach(async () => {
        await service?.close();
    });

    it("reads a page and hands back only its content, not how it was read", async () => {
        service = await startFakeExtendedServices(answerJson(200, {
            url: "https://example.com", html: "<main>hi</main>", status: 200, fetchedAt: "2026-12-02T12:00:00.000Z",
            tier: "stealth-proxy", usedStealth: true,
        }));

        const page = await new WebPages(new ExtendedServicesClient(connectionTo(service.baseUrl)))
            .fetch("https://example.com", { readySelector: "main" });

        expect(page).toEqual({ url: "https://example.com", html: "<main>hi</main>", status: 200, fetchedAt: "2026-12-02T12:00:00.000Z" });
        expect(service.received[0]).toMatchObject({ path: "/html", body: { url: "https://example.com", readySelector: "main" } });
    });

    it("downloads a file as its bytes, type and name", async () => {
        service = await startFakeExtendedServices((_path, _body, response) => {
            response.writeHead(200, {
                "content-type": "text/csv",
                "content-disposition": 'attachment; filename="report.csv"',
                "x-anbaric-source-url": "https://example.com/report.csv",
            });
            response.end("a,b\n1,2\n");
        });

        const file = await new WebPages(new ExtendedServicesClient(connectionTo(service.baseUrl)))
            .download("https://example.com/reports", { clickSelector: "#download" });

        expect(new TextDecoder().decode(file.contents)).toBe("a,b\n1,2\n");
        expect(file).toMatchObject({ url: "https://example.com/report.csv", contentType: "text/csv", fileName: "report.csv" });
        expect(service.received[0]).toMatchObject({ path: "/download", body: { url: "https://example.com/reports", clickSelector: "#download" } });
    });

});
