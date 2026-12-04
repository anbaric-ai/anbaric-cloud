import {describe, expect, it, vi} from "vitest";
import {AppModels} from "../../src/app-management/AppModels";
import {ExtendedServicesAppKeys} from "../../src/app-management/ExtendedServicesAppKeys";

const keys = new ExtendedServicesAppKeys("http://extended.internal:8790", "acme", "k1.tenant-key");

const answering = (byApp : Record<string, { status : number, body : unknown }>) =>
    vi.fn(async (_url : string, init : RequestInit) => {
        const { status, body } = byApp[(init.headers as Record<string, string>)["x-anbaric-app"]];
        return { ok: status < 400, status, json: async () => body } as Response;
    });

describe("AppModels", () => {

    it("leaves out apps with no models and says why one could not be asked", async () => {
        const fetchFn = answering({
            crm: { status: 200, body: { models: [] } },
            scorer: { status: 200, body: { models: [{ model: "lead-score", versions: 1, labels: [] }] } },
            broken: { status: 500, body: { error: "boom" } },
        });

        expect(await new AppModels(keys, fetchFn).overview(["broken", "crm", "scorer"])).toEqual([
            { app: "broken", models: [], error: expect.stringContaining("boom") },
            { app: "scorer", models: [{ model: "lead-score", versions: 1, labels: [] }] },
        ]);
    });

    it("asks as the app the model belongs to, with that app's own key", async () => {
        const fetchFn = answering({ scorer: { status: 200, body: { versions: [], labels: [] } } });

        await new AppModels(keys, fetchFn).versions("scorer", "lead-score");

        const headers = fetchFn.mock.calls[0][1].headers as Record<string, string>;
        expect(headers).toMatchObject({ "x-anbaric-tenant": "acme", "x-anbaric-app": "scorer", authorization: `Bearer ${keys.keyFor("scorer")}` });
    });

});
