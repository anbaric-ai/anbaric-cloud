import {afterEach, beforeEach, describe, expect, it, Mock, vi} from "vitest";
import {InMemoryJobPersistence, InMemoryQueue} from "anbaric-state-machine";
import {QueueMessage} from "anbaric-tsapi";
import {InMemoryMembershipService} from "../../src/auth/InMemoryMembershipService";
import {SessionSigner} from "../../src/auth/SessionSigner";
import {Tenant} from "../../src/auth/Tenant";
import {User} from "../../src/auth/User";
import {CentralBilling} from "../../src/billing/CentralBilling";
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

const SECRET = "billing-secret";

describe("the costs page's billing api", () => {

    let server : HostingServer;
    let baseUrl : string;
    let central : Mock<(url : string, init : RequestInit) => Promise<Response>>;

    beforeEach(async () => {
        process.env.ANBARIC_SESSION_SIGNING_SECRET = SECRET;
        process.env.ANBARIC_PLATFORM_PUBLIC_URL = "https://cloud.example";
        const memberships = new InMemoryMembershipService();
        memberships.add("ada", "OWNER");
        memberships.add("bob", "BUILDER");
        memberships.add("fox", "USER");

        central = vi.fn(async (url : string, _init : RequestInit) => ({
            ok: true, status: 200,
            json: async () => url.endsWith("/billing/portal") ? { url: "https://billing.stripe.com/p/xyz" } : { currency: "USD", appsToday: 3 },
        }) as Response);

        server = new HostingServer(new InMemoryJobPersistence(), new ConfirmableInMemoryQueue(), undefined, undefined,
            undefined, undefined, undefined, undefined, undefined, "acme", undefined, [], undefined, undefined,
            undefined, undefined, memberships, undefined, undefined, undefined,
            new CentralBilling("https://central.example", "central-secret", "acme", central));
        baseUrl = `http://127.0.0.1:${await server.listen(0, "127.0.0.1")}`;
    });

    afterEach(async () => {
        delete process.env.ANBARIC_SESSION_SIGNING_SECRET;
        delete process.env.ANBARIC_PLATFORM_PUBLIC_URL;
        await server.close();
    });

    const as = (id : string) =>
        `anbaric_session=${new SessionSigner(SECRET).mint(new User(id), new Tenant("acme"))}`;

    const summary = (who : string) =>
        fetch(`${baseUrl}/api/v2/billing/summary`, { headers: { cookie: as(who) } });

    const portal = (who : string, body : unknown = { returnTo: "/costs" }) =>
        fetch(`${baseUrl}/api/v2/billing/portal`, {
            method: "POST", headers: { cookie: as(who), "content-type": "application/json" }, body: JSON.stringify(body),
        });

    it("gives a builder the tenant's costs as central reports them", async () => {
        const response = await summary("bob");

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ currency: "USD", appsToday: 3 });
        expect(central.mock.calls[0][0]).toBe("https://central.example/usage/acme");
    });

    it("gives a builder the tenant's price list as central reports it, and keeps it from someone who only uses the apps", async () => {
        const prices = (who : string) => fetch(`${baseUrl}/api/v2/billing/prices`, { headers: { cookie: as(who) } });

        expect((await prices("bob")).status).toBe(200);
        expect(central.mock.calls.at(-1)![0]).toBe("https://central.example/usage/acme/prices");
        expect((await prices("fox")).status).toBe(403);
    });

    it("keeps the costs from someone who only uses the apps", async () => {
        expect((await summary("fox")).status).toBe(403);
        expect(central).not.toHaveBeenCalled();
    });

    it("sends an owner to the payment portal, returning to the console page they left", async () => {
        const response = await portal("ada");

        expect(response.status).toBe(200);
        expect((await response.json()).url).toBe("https://billing.stripe.com/p/xyz");
        expect(JSON.parse(String(central.mock.calls[0][1].body))).toEqual({ returnUrl: "https://cloud.example/costs" });
    });

    it("only ever returns to a path on the console, whatever the page asked for", async () => {
        await portal("ada", { returnTo: "https://evil.example/" });

        expect(JSON.parse(String(central.mock.calls[0][1].body))).toEqual({ returnUrl: "https://cloud.example/" });
    });

    it("refuses a builder the payment details", async () => {
        expect((await portal("bob")).status).toBe(403);
        expect(central).not.toHaveBeenCalled();
    });

    const terminate = (who : string, body : unknown) =>
        fetch(`${baseUrl}/api/v2/billing/account`, {
            method: "DELETE", headers: { cookie: as(who), "content-type": "application/json" }, body: JSON.stringify(body),
        });

    it("lets the owner terminate the tenant once they have typed the word", async () => {
        central.mockImplementation(async () => ({ ok: true, status: 202, json: async () => ({ slug: "acme" }) }) as Response);

        const response = await terminate("ada", { confirm: "DELETE" });

        expect(response.status).toBe(202);
        const [url, init] = central.mock.calls[0];
        expect(url).toBe("https://central.example/tenants/acme");
        expect(init.method).toBe("DELETE");
        expect((init.headers as Record<string, string>)["x-anbaric-user"]).toBe("ada");
    });

    it("does nothing without the word, or for anyone but the owner", async () => {
        expect((await terminate("ada", { confirm: "delete" })).status).toBe(400);
        expect((await terminate("ada", {})).status).toBe(400);
        expect((await terminate("bob", { confirm: "DELETE" })).status).toBe(403);
        expect(central).not.toHaveBeenCalled();
    });

    const invoice = (who : string, id : string) =>
        fetch(`${baseUrl}/api/v2/billing/invoices/${id}`, { headers: { cookie: as(who) } });

    it("gives a builder one of the tenant's invoices as central has it", async () => {
        central.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ number: "ANB-00001", gross: "£1,200.00" }) }) as Response);

        const response = await invoice("bob", "inv-1");

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ number: "ANB-00001", gross: "£1,200.00" });
        expect(central.mock.calls[0][0]).toBe("https://central.example/usage/acme/invoices/inv-1");
    });

    it("is a 404 for an invoice central does not have, and keeps invoices from a plain user", async () => {
        central.mockImplementation(async () => ({ ok: false, status: 404, json: async () => ({ error: "No invoice" }) }) as Response);

        expect((await invoice("bob", "nope")).status).toBe(404);
        expect((await invoice("fox", "inv-1")).status).toBe(403);
    });

    it("explains when the tenant has no payment details to change", async () => {
        central.mockImplementation(async () => ({
            ok: false, status: 409, json: async () => ({ error: "This tenant has no payment details to update" }),
        }) as Response);

        const response = await portal("ada");

        expect(response.status).toBe(409);
        expect((await response.json()).error).toContain("no payment details");
    });

});
