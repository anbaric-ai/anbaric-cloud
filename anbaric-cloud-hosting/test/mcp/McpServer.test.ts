import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StreamableHTTPClientTransport} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {afterEach, beforeEach, describe, expect, it} from "vitest";
import {InMemoryJobPersistence, InMemoryQueue} from "anbaric-state-machine";
import {QueueMessage} from "anbaric-tsapi";
import {InMemoryMembershipService} from "../../src/auth/InMemoryMembershipService";
import {SessionSigner} from "../../src/auth/SessionSigner";
import {Tenant} from "../../src/auth/Tenant";
import {User} from "../../src/auth/User";
import {HostingServer} from "../../src/hosting/HostingServer";
import {pkceChallengeOf} from "../../src/mcp/OAuthTokens";
import {RemoteQueue} from "../../src/queuing/RemoteQueue";

class ConfirmableInMemoryQueue extends InMemoryQueue implements RemoteQueue {

    async confirm(_message : QueueMessage) : Promise<void> {}

    async debounce(_message : QueueMessage) : Promise<void> {}

    async cancel(_message : QueueMessage) : Promise<void> {}

    async size() : Promise<number> {
        return 0;
    }

}

const SECRET = "mcp-secret";
const REDIRECT = "http://localhost:43123/callback";
const VERIFIER = "a-verifier-long-enough-to-be-a-real-pkce-verifier-0123456789";

describe("the tenant's MCP server", () => {

    let server : HostingServer;
    let baseUrl : string;
    let memberships : InMemoryMembershipService;

    beforeEach(async () => {
        process.env.ANBARIC_SESSION_SIGNING_SECRET = SECRET;
        memberships = new InMemoryMembershipService();
        memberships.add("ada", "BUILDER");
        server = new HostingServer(new InMemoryJobPersistence(), new ConfirmableInMemoryQueue(), undefined, undefined,
            undefined, undefined, undefined, undefined, undefined, "acme", undefined, [], undefined, undefined,
            undefined, undefined, memberships);
        const port = await server.listen(0, "127.0.0.1");
        baseUrl = `http://127.0.0.1:${port}`;
        process.env.ANBARIC_PLATFORM_PUBLIC_URL = baseUrl;
    });

    afterEach(async () => {
        delete process.env.ANBARIC_SESSION_SIGNING_SECRET;
        delete process.env.ANBARIC_PLATFORM_PUBLIC_URL;
        await server.close();
    });

    const adaCookie = () => `anbaric_session=${new SessionSigner(SECRET).mint(new User("ada", [], [], "Ada Lovelace"), new Tenant("acme"))}`;

    const registered = async () : Promise<string> => {
        const response = await fetch(`${baseUrl}/mcp/acme/oauth/register`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude Code" }),
        });
        return (await response.json() as { client_id : string }).client_id;
    };

    const authorizeQuery = (clientId : string) => new URLSearchParams({
        response_type: "code", client_id: clientId, redirect_uri: REDIRECT, state: "s1",
        code_challenge: pkceChallengeOf(VERIFIER), code_challenge_method: "S256",
    });

    const consentFields = async (clientId : string) : Promise<URLSearchParams> => {
        const page = await (await fetch(`${baseUrl}/mcp/acme/oauth/authorize?${authorizeQuery(clientId)}`, { headers: { cookie: adaCookie() } })).text();
        return new URLSearchParams([...page.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value.replace(/&#38;/g, "&")]));
    };

    const allow = async (clientId : string) : Promise<URL> => {
        const fields = await consentFields(clientId);
        fields.set("decision", "allow");
        const response = await fetch(`${baseUrl}/mcp/acme/oauth/authorize`, {
            method: "POST", redirect: "manual",
            headers: { cookie: adaCookie(), "content-type": "application/x-www-form-urlencoded" }, body: fields,
        });
        return new URL(response.headers.get("location")!);
    };

    const tokens = async (form : Record<string, string>) =>
        fetch(`${baseUrl}/mcp/acme/oauth/token`, {
            method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form),
        });

    const signIn = async () : Promise<{ access_token : string, refresh_token : string, clientId : string }> => {
        const clientId = await registered();
        const code = (await allow(clientId)).searchParams.get("code")!;
        const answer = await (await tokens({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: VERIFIER })).json();
        return { ...answer, clientId };
    };

    const connected = async (token : string) : Promise<Client> => {
        const client = new Client({ name: "test", version: "1" });
        await client.connect(new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/acme`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
        return client;
    };

    it("sends an agent without a token to the metadata that says how to sign in", async () => {
        const response = await fetch(`${baseUrl}/mcp/acme`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });

        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toContain(`resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp/acme"`);
        const metadata = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp/acme`)).json();
        expect(metadata).toMatchObject({ resource: `${baseUrl}/mcp/acme`, authorization_servers: [`${baseUrl}/mcp/acme`] });
        const issuer = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server/mcp/acme`)).json();
        expect(issuer).toMatchObject({ issuer: `${baseUrl}/mcp/acme`, token_endpoint: `${baseUrl}/mcp/acme/oauth/token`, code_challenge_methods_supported: ["S256"] });
    });

    it("signs an agent in through consent, PKCE and a code, and serves it the platform's tools as that person", async () => {
        const { access_token } = await signIn();
        const client = await connected(access_token);

        const names = (await client.listTools()).tools.map(tool => tool.name);
        expect(names).toEqual(expect.arrayContaining(["anbaric_build_guidance", "anbaric_apps", "anbaric_jobs_list", "anbaric_price_list"]));
        expect(names).not.toContain("anbaric_deploy");
        const whoami = await client.callTool({ name: "anbaric_whoami", arguments: {} }) as { content : Array<{ text : string }> };
        expect(JSON.parse(whoami.content[0].text)).toMatchObject({ id: "ada" });
        expect(client.getInstructions()).toContain("anbaric_start");
        await client.close();
    });

    it("hands an agent the building guide and any doc by path", async () => {
        const client = await connected((await signIn()).access_token);

        const guide = await client.callTool({ name: "anbaric_build_guidance", arguments: {} }) as { content : Array<{ text : string }> };
        const listing = await client.callTool({ name: "anbaric_docs", arguments: {} }) as { content : Array<{ text : string }> };
        const escape = await client.callTool({ name: "anbaric_docs", arguments: { path: "../../package.json" } }) as { isError? : boolean };

        expect(guide.content[0].text).toContain("state machine");
        expect(listing.content[0].text).toContain("api/state-machine.md");
        expect(escape.isError).toBe(true);
        await client.close();
    });

    it("starts an agent with the rules and the tenant's apps", async () => {
        const client = await connected((await signIn()).access_token);

        const started = await client.callTool({ name: "anbaric_start", arguments: {} }) as { content : Array<{ text : string }> };

        expect(started.content[0].text).toContain("design system");
        expect(started.content[0].text).toContain("## This tenant's apps");
        await client.close();
    });

    it("offers a prompt to build a new app", async () => {
        const client = await connected((await signIn()).access_token);

        const prompt = await client.getPrompt({ name: "build", arguments: { what: "a CRM" } });

        expect(JSON.stringify(prompt.messages)).toContain("Build a CRM on Anbaric");
        await client.close();
    });

    it("refuses a code without the verifier it was issued against", async () => {
        const clientId = await registered();
        const code = (await allow(clientId)).searchParams.get("code")!;

        const response = await tokens({ grant_type: "authorization_code", code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: "wrong" });

        expect(response.status).toBe(400);
    });

    it("never redirects to an address the client did not register", async () => {
        const clientId = await registered();
        const query = authorizeQuery(clientId);
        query.set("redirect_uri", "https://evil.example/callback");

        const response = await fetch(`${baseUrl}/mcp/acme/oauth/authorize?${query}`, { headers: { cookie: adaCookie() }, redirect: "manual" });

        expect(response.status).toBe(400);
        expect(response.headers.get("location")).toBeNull();
    });

    it("sends the person back without a code when they cancel", async () => {
        const clientId = await registered();
        const fields = await consentFields(clientId);
        fields.set("decision", "deny");

        const response = await fetch(`${baseUrl}/mcp/acme/oauth/authorize`, {
            method: "POST", redirect: "manual", headers: { cookie: adaCookie(), "content-type": "application/x-www-form-urlencoded" }, body: fields,
        });

        const location = new URL(response.headers.get("location")!);
        expect(location.searchParams.get("error")).toBe("access_denied");
        expect(location.searchParams.get("code")).toBeNull();
    });

    it("renews a token while the person is a member, and not once they have left", async () => {
        const { refresh_token, clientId } = await signIn();

        expect((await tokens({ grant_type: "refresh_token", refresh_token, client_id: clientId })).status).toBe(200);
        await memberships.remove("ada", { id: "owner" });
        expect((await tokens({ grant_type: "refresh_token", refresh_token, client_id: clientId })).status).toBe(400);
    });

    it("refuses a token from someone no longer a member", async () => {
        const { access_token } = await signIn();
        await memberships.remove("ada", { id: "owner" });

        const response = await fetch(`${baseUrl}/mcp/acme`, {
            method: "POST", headers: { authorization: `Bearer ${access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        });

        expect(response.status).toBe(401);
    });

    it("answers only to its own tenant's address", async () => {
        expect((await fetch(`${baseUrl}/mcp/globex/oauth/register`, { method: "POST", body: "{}" })).status).toBe(404);
    });

});
