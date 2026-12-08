import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {InMemoryJobPersistence, InMemoryQueue} from "anbaric-state-machine";
import {QueueMessage} from "anbaric-tsapi";
import {AppSize, BuildLayer} from "../../src/app-management/BuildLayer";
import {InMemoryMembershipService} from "../../src/auth/InMemoryMembershipService";
import {SessionSigner} from "../../src/auth/SessionSigner";
import {Tenant} from "../../src/auth/Tenant";
import {User} from "../../src/auth/User";
import {InMemoryAppSettingsStore} from "../../src/data-store/InMemoryAppSettingsStore";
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

const SECRET = "repository-secret";

const summary = { appName: "crm", appHost: "crm", appPort: 3000, status: "running" as const, size: "small" as AppSize };

const stubBuildLayer = () => ({
    ensureHydrated: vi.fn(async () => {}),
    deploy: vi.fn(() => ({ ...summary, status: "building" as const })),
    status: vi.fn((appName : string) => appName === "crm" ? { ...summary, log: [] } : undefined),
    list: vi.fn(() => [summary]),
    ping: vi.fn(async () => true),
    logs: vi.fn(),
    resize: vi.fn(),
    teardown: vi.fn(async () => summary),
    regenerateDocs: vi.fn(async () => 0),
    cleanUp: vi.fn(async () => {}),
    consumerUrlsFor: async () => [],
    appRemoved: () => {},
}) as unknown as BuildLayer & { deploy : ReturnType<typeof vi.fn> };

describe("an app's git repository", () => {

    let server : HostingServer;
    let baseUrl : string;
    let settings : InMemoryAppSettingsStore;

    beforeEach(async () => {
        process.env.ANBARIC_SESSION_SIGNING_SECRET = SECRET;
        const memberships = new InMemoryMembershipService();
        memberships.add("builder", "BUILDER");
        memberships.add("reader", "USER");
        settings = new InMemoryAppSettingsStore();
        server = new HostingServer(new InMemoryJobPersistence(), new ConfirmableInMemoryQueue(), undefined, stubBuildLayer(),
            undefined, undefined, undefined, undefined, undefined, "acme",
            undefined, [], undefined, undefined, undefined, undefined, memberships,
            undefined, undefined, undefined, undefined, settings);
        baseUrl = `http://127.0.0.1:${await server.listen(0, "127.0.0.1")}`;
    });

    afterEach(async () => {
        delete process.env.ANBARIC_SESSION_SIGNING_SECRET;
        await server.close();
    });

    const as = (id : string) =>
        `anbaric_session=${new SessionSigner(SECRET).mint(new User(id), new Tenant("acme"))}`;

    const set = (id : string, repository : unknown) =>
        fetch(`${baseUrl}/api/v2/apps/crm/repository`, {
            method: "PUT", headers: { "content-type": "application/json", cookie: as(id) }, body: JSON.stringify({ repository }),
        });

    const deploy = (query : string) =>
        fetch(`${baseUrl}/api/v2/apps/crm/deploy?port=3000${query}`, { method: "POST", headers: { cookie: as("builder") }, body: Buffer.from("tarball") });

    const listed = async () => (await (await fetch(`${baseUrl}/api/v2/apps`, { headers: { cookie: as("reader") } })).json())[0];

    it("has none until one is given", async () => {
        expect((await listed()).repository).toBeUndefined();
    });

    it("is recorded from a deploy, as a cloneable address, and shown to every member", async () => {
        const accepted = await (await deploy(`&repository=${encodeURIComponent("github:acme/crm")}`)).json();

        expect(accepted.repository).toBe("https://github.com/acme/crm");
        expect((await listed()).repository).toBe("https://github.com/acme/crm");
        const app = await (await fetch(`${baseUrl}/api/v2/apps/crm`, { headers: { cookie: as("reader") } })).json();
        expect(app.repository).toBe("https://github.com/acme/crm");
    });

    it("lets a deploy go ahead without a repository it refuses, and says why", async () => {
        const response = await deploy(`&repository=${encodeURIComponent("https://token@github.com/acme/crm")}`);

        expect(response.status).toBe(202);
        expect((await response.json()).repositoryRefused).toContain("must not contain a username or token");
        expect((await listed()).repository).toBeUndefined();
    });

    it("keeps the one it has when a deploy names none", async () => {
        await set("builder", "https://github.com/acme/crm");

        await deploy("");

        expect((await listed()).repository).toBe("https://github.com/acme/crm");
    });

    it("lets a builder set and clear it, and no one else", async () => {
        expect(await (await set("builder", "git@github.com:acme/crm.git")).json()).toEqual({ appName: "crm", repository: "git@github.com:acme/crm.git" });
        expect(await (await set("builder", null)).json()).toEqual({ appName: "crm", repository: null });
        expect((await set("builder", "not a url")).status).toBe(400);
        expect((await set("reader", "https://github.com/acme/crm")).status).toBe(403);
    });

});
