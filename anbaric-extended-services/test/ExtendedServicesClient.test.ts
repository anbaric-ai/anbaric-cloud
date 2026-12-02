import {afterEach, describe, expect, it} from "vitest";
import {ExtendedServicesClient} from "../src/ExtendedServicesClient";
import {answerJson, connectionTo, startFakeExtendedServices} from "./fakeExtendedServices";

describe("ExtendedServicesClient", () => {

    let service : Awaited<ReturnType<typeof startFakeExtendedServices>>;

    afterEach(async () => {
        await service?.close();
    });

    it("says which tenant and app it is and presents the app's key", async () => {
        service = await startFakeExtendedServices(answerJson(200, { ok: true }));

        await new ExtendedServicesClient(connectionTo(service.baseUrl)).postJson("/html", { url: "https://example.com" });

        expect(service.received[0].headers).toMatchObject({
            "x-anbaric-tenant": "acme",
            "x-anbaric-app": "news-sweep",
            "authorization": "Bearer k1.app-key",
        });
        expect(service.received[0].body).toEqual({ url: "https://example.com" });
    });

    it("reports the service's own error with the status it answered", async () => {
        service = await startFakeExtendedServices(answerJson(502, { error: "Browserless refused the request" }));

        await expect(new ExtendedServicesClient(connectionTo(service.baseUrl)).postJson("/html", {}))
            .rejects.toThrow("Anbaric Extended Services answered /html with status 502: Browserless refused the request");
    });

    it("explains that it only works in Anbaric Cloud when the app has no connection", async () => {
        await expect(new ExtendedServicesClient({ baseUrl: "", tenant: "", app: "", key: "" }).postJson("/html", {}))
            .rejects.toThrow("Anbaric Extended Services are only available to apps hosted in Anbaric Cloud: this app has no baseUrl, tenant, app, key for them");
    });

});
