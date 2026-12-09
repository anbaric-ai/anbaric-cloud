import {Server} from "@modelcontextprotocol/sdk/server/index.js";
import {StreamableHTTPServerTransport} from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema} from "@modelcontextprotocol/sdk/types.js";
import {MembershipService} from "../auth/MembershipService";
import {SessionSigner} from "../auth/SessionSigner";
import {Request} from "../hosting/Request";
import {RequestHandler} from "../hosting/RequestHandler";
import {McpAddress} from "./McpAddress";
import {mcpTools, McpTool, tenantSkillTools} from "./McpTools";
import {OAuthServer} from "./OAuthServer";
import {PlatformApi} from "./PlatformApi";
import {PlatformDocs} from "./PlatformDocs";

const SERVER_NAME = "anbaric";

const BUILD_PROMPT = "build";

const answerOf = (result : unknown) => ({
    content: [{ type: "text" as const, text: typeof result === "string" ? result : JSON.stringify(result ?? null, null, 2) }],
});

/* The tenant's MCP server, at /mcp/<tenant>, with the OAuth that signs an
   agent in beside it. Each request is answered by a server of its own, made
   for the person the request's token belongs to: nothing is held between
   requests, so any number of agents, and any number of platform tasks, need
   nothing shared. A platform that signs no sessions - a local one - has no one
   to sign in, and its server answers anyone, as its console does. */
class McpHandler implements RequestHandler {

    private instructions? : Promise<string>;

    constructor(private address : McpAddress,
                private apiBase : () => string,
                private oauth : OAuthServer,
                private sessionSigner : SessionSigner = new SessionSigner(),
                private memberships? : MembershipService,
                private docs : PlatformDocs = new PlatformDocs()) {}

    async handle(request : Request) : Promise<void> {
        const path = this.address.within(request.url.pathname);
        if (path === undefined) return request.notFound();

        if (path === "/oauth/register" && request.method === "POST") return this.oauth.register(request);
        if (path === "/oauth/token" && request.method === "POST") return this.oauth.token(request);
        if (path === "/oauth/authorize") return this.oauth.authorize(request);
        if (this.isAuthorizationServerMetadata(path) && request.method === "GET") return request.reply(200, this.oauth.authorizationServerMetadata());
        if (path === "/.well-known/oauth-protected-resource" && request.method === "GET") return request.reply(200, this.protectedResourceMetadata());
        if (path === "" || path === "/") return this.serve(request);
        request.notFound();
    }

    // Whether a path, such as /mcp/acme, is this server's own address.
    serves(pathname : string) : boolean {
        return this.address.within(pathname) === "";
    }

    protectedResourceMetadata() : Record<string, unknown> {
        return {
            resource: this.address.resource,
            authorization_servers: [this.address.base],
            bearer_methods_supported: ["header"],
            scopes_supported: ["anbaric"],
            resource_name: `Anbaric${this.address.tenant ? ` (${this.address.tenant})` : ""}`,
        };
    }

    isAuthorizationServerMetadata(path : string) : boolean {
        return path === "/.well-known/oauth-authorization-server" || path === "/.well-known/openid-configuration";
    }

    private async serve(request : Request) : Promise<void> {
        const session = await this.signedIn(request);
        if (session === null) return this.challenge(request);

        const api = new PlatformApi(this.apiBase(), session);
        const server = await this.serverFor(api);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        request.rawResponse.on("close", () => void transport.close().then(() => server.close()).catch(() => undefined));

        await server.connect(transport);
        const raw = request.method === "POST" ? (await request.rawBody()).toString() : "";
        await transport.handleRequest(request.raw, request.rawResponse, raw ? JSON.parse(raw) : undefined);
    }

    /* The session the bearer token carries, while its person is still a member
       here; undefined where no one signs in; null to refuse. */
    private async signedIn(request : Request) : Promise<string | undefined | null> {
        if (! this.sessionSigner.configured) return undefined;

        const authorization = request.header("authorization") ?? "";
        const token = authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : "";
        const verified = this.sessionSigner.verify(token);
        if (! verified) return null;

        if (this.memberships) {
            const role = await this.memberships.roleFor(verified[0].id).catch(() => "unknown");
            if (! role) return null;
        }
        return token;
    }

    private challenge(request : Request) : void {
        const origin = new URL(this.address.base).origin;
        const metadata = `${origin}/.well-known/oauth-protected-resource${new URL(this.address.base).pathname}`;
        request.rawResponse.writeHead(401, {
            "content-type": "application/json",
            "www-authenticate": `Bearer resource_metadata="${metadata}", scope="anbaric"`,
        });
        request.rawResponse.end(JSON.stringify({ error: "invalid_token", error_description: "Connect this agent to Anbaric: sign in when your agent asks" }));
    }

    private async serverFor(api : PlatformApi) : Promise<Server> {
        const server = new Server(
            { name: SERVER_NAME, version: "1" },
            { capabilities: { tools: {}, prompts: {} }, instructions: await this.serverInstructions() },
        );
        const tools = async () : Promise<Array<McpTool>> => [...mcpTools(api, this.docs), ...await tenantSkillTools(api)];

        server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: (await tools()).map(tool => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })),
        }));

        server.setRequestHandler(CallToolRequestSchema, async (call) => {
            const tool = (await tools()).find(candidate => candidate.name === call.params.name);
            if (! tool) throw new Error(`No such tool "${call.params.name}"`);
            try {
                return answerOf(await tool.run(call.params.arguments ?? {}));
            } catch (error) {
                return { ...answerOf(error instanceof Error ? error.message : String(error)), isError: true };
            }
        });

        server.setRequestHandler(ListPromptsRequestSchema, async () => ({
            prompts: [{
                name: BUILD_PROMPT,
                description: "Build a new Anbaric app from a description",
                arguments: [{ name: "what", description: "What to build, e.g. a CRM", required: true }],
            }],
        }));

        server.setRequestHandler(GetPromptRequestSchema, async (prompt) => {
            if (prompt.params.name !== BUILD_PROMPT) throw new Error(`No such prompt "${prompt.params.name}"`);
            const what = prompt.params.arguments?.what ?? "an app";
            return {
                messages: [{
                    role: "user" as const,
                    content: { type: "text" as const, text: `Build ${what} on Anbaric. First call anbaric_start, then anbaric_build_guidance, and follow them exactly.` },
                }],
            };
        });

        return server;
    }

    private serverInstructions() : Promise<string> {
        this.instructions ??= this.docs.read("agents/instructions.md");
        this.instructions.catch(() => { this.instructions = undefined; });
        return this.instructions;
    }

}

export { McpHandler };
