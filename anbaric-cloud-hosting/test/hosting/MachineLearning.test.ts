import {afterEach, beforeEach, describe, expect, it, Mock, vi} from "vitest";
import {InMemoryJobPersistence, InMemoryQueue} from "anbaric-state-machine";
import {QueueMessage} from "anbaric-tsapi";
import {AppModels} from "../../src/app-management/AppModels";
import {BuildLayer} from "../../src/app-management/BuildLayer";
import {ExtendedServicesAppKeys} from "../../src/app-management/ExtendedServicesAppKeys";
import {InMemoryMembershipService} from "../../src/auth/InMemoryMembershipService";
import {SessionSigner} from "../../src/auth/SessionSigner";
import {Tenant} from "../../src/auth/Tenant";
import {User} from "../../src/auth/User";
import {HostingServer} from "../../src/hosting/HostingServer";
import {RemoteQueue} from "../../src/queuing/RemoteQueue";

class ConfirmableInMemoryQueue extends InMemoryQueue implements RemoteQueue {

    async confirm(_message : QueueMessage) : Promise<void> {}

    async debounce(_message : QueueMessage) : Promise<void> {}

    async cancel(_message : QueueMessage) : Promise<void> {}

    async size() : Promise<number> {
        return 0;
    }

}

const SECRET = "ml-secret";

const stubBuildLayer = (names : Array<string>) => ({
    ensureHydrated: vi.fn(async () => {}),
    list: vi.fn(() => names.map(appName => ({ appName, appHost: appName, appPort: 3000, status: "running" }))),
    consumerUrlFor: vi.fn(() => undefined),
    consumerUrlsFor: async () => [],
    appRemoved: () => {},
}) as unknown as BuildLayer;

const VERSIONS = {
    versions: [{ version: "r1", run: "r1", dataset: "leads", datasetVersion: "d1", createdAt: "2026-12-04T10:00:00Z", metrics: { final: { recall: 0.8 }, history: {} } }],
    labels: [{ label: "default", version: "r1", labelledAt: "2026-12-04T11:00:00Z" }],
};

describe("the console's machine learning api", () => {

    let server : HostingServer;
    let baseUrl : string;
    let service : Mock<(url : string, init : RequestInit) => Promise<Response>>;

    beforeEach(async () => {
        process.env.ANBARIC_SESSION_SIGNING_SECRET = SECRET;
        const memberships = new InMemoryMembershipService();
        memberships.add("bob", "BUILDER");
        memberships.add("fox", "USER");

        service = vi.fn(async (url : string, init : RequestInit) => {
            const app = (init.headers as Record<string, string>)["x-anbaric-app"];
            const body = url.endsWith("/ml/models")
                ? { models: app === "scorer" ? [{ model: "lead-score", versions: 1, latest: "r1", labels: [] }] : [] }
                : url.endsWith("/versions") ? VERSIONS : { label: "default", version: "r1" };
            return { ok: true, status: 200, json: async () => body } as Response;
        });

        const keys = new ExtendedServicesAppKeys("http://extended.internal:8790", "acme", "k1.tenant-key");
        server = new HostingServer(new InMemoryJobPersistence(), new ConfirmableInMemoryQueue(), undefined, stubBuildLayer(["crm", "scorer"]),
            undefined, undefined, undefined, undefined, undefined, "acme", undefined, [], undefined, undefined,
            undefined, undefined, memberships, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
            undefined, undefined, undefined, new AppModels(keys, service));
        baseUrl = `http://127.0.0.1:${await server.listen(0, "127.0.0.1")}`;
    });

    afterEach(async () => {
        delete process.env.ANBARIC_SESSION_SIGNING_SECRET;
        await server.close();
    });

    const as = (id : string) => `anbaric_session=${new SessionSigner(SECRET).mint(new User(id), new Tenant("acme"))}`;

    const call = (who : string, path : string, init : RequestInit = {}) =>
        fetch(`${baseUrl}/api/v2/ml${path}`, { ...init, headers: { cookie: as(who), "content-type": "application/json" } });

    it("lists the apps that have models, asking as each app with its own key", async () => {
        const response = await call("bob", "");

        expect(await response.json()).toEqual([{ app: "scorer", models: [{ model: "lead-score", versions: 1, latest: "r1", labels: [] }] }]);
        const headers = service.mock.calls.map(([, init]) => init.headers as Record<string, string>);
        expect(headers.map(each => each["x-anbaric-app"]).sort()).toEqual(["crm", "scorer"]);
        expect(new Set(headers.map(each => each.authorization)).size).toBe(2);
    });

    it("gives a model's versions with their metrics", async () => {
        expect(await (await call("bob", "/scorer/lead-score")).json()).toEqual(VERSIONS);
    });

    it("makes a version the default, and clears it", async () => {
        await call("bob", "/scorer/lead-score", { method: "PUT", body: JSON.stringify({ defaultVersion: "r1" }) });
        await call("bob", "/scorer/lead-score", { method: "PUT", body: JSON.stringify({ defaultVersion: null }) });

        const changes = service.mock.calls.filter(([, init]) => init.method !== "GET").map(([url, init]) => [init.method, url]);
        expect(changes).toEqual([
            ["PUT", "http://extended.internal:8790/ml/models/lead-score/labels/default"],
            ["DELETE", "http://extended.internal:8790/ml/models/lead-score/labels/default"],
        ]);
    });

    it("refuses a default that is not a version", async () => {
        expect((await call("bob", "/scorer/lead-score", { method: "PUT", body: JSON.stringify({ defaultVersion: 7 }) })).status).toBe(400);
    });

    it("knows nothing of an app that is not deployed here", async () => {
        expect((await call("bob", "/ghost/lead-score")).status).toBe(404);
        expect(service).not.toHaveBeenCalled();
    });

    it("keeps the models from someone who only uses the apps", async () => {
        expect((await call("fox", "")).status).toBe(403);
    });

});
