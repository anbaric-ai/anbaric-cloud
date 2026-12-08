# APIs and MCP servers

An app can serve an API, or an MCP server that AI agents connect to, beside its pages: on the same
port, at whatever paths it chooses (`/api/...`, `/mcp`). Nothing is configured; you write the
endpoint and deploy.

Whoever calls it is always a member of your tenant, and Anbaric signs them in, as it does for your
pages:

- **A person in a browser** is signed in as they always are.
- **A program** - an AI agent's MCP client, or any OAuth client - is told how to sign in when it first
  calls (a `401` whose `WWW-Authenticate` header points at the sign-in). MCP clients follow it on their
  own: the person sees Anbaric's sign-in and consent page once, and the agent then acts as them.

Either way your code reads the person the same way, with `Human.fromSession(request)`, and the
platform never hands your app the program's token. A program can do exactly what its person can, and
nothing once they leave the tenant.

**Give programs the app's own address** - `https://<app>.cloud.anbaric.ai/mcp` - not `/app/<name>`.

## An MCP server

Add the SDK and zod to the app:

```bash
npm install @modelcontextprotocol/sdk zod
```

Serve it from `/mcp`, one server per request, keeping nothing between requests:

```ts
// src/mcp.ts
import {IncomingMessage, ServerResponse} from "node:http";
import {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {StreamableHTTPServerTransport} from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {z} from "zod";
import {Actor, Code, Human, JobPersistence, serializeJob, StateMachine} from "anbaric";

const text = (value : unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }] });

const serveMcp = async (request : IncomingMessage, response : ServerResponse, body : unknown,
                        items : StateMachine, persistence : JobPersistence) : Promise<void> => {
    // The person the agent acts for; locally, with no sign-in, the app itself.
    const caller : Actor = await Human.fromSession(request).catch(() => new Code("mcp"));
    const server = new McpServer({ name: "crm", version: "1.0.0" });

    server.registerTool("add_item", {
        description: "Add an item. Returns its job id at once; the work happens in the background, so check it with get_item.",
        inputSchema: { title: z.string() },
    }, async ({ title }) => {
        const job = await items.startJob(new Map([["title", title]]), caller);
        return text({ jobId: job.id, state: job.state });
    });

    server.registerTool("get_item", {
        description: "An item's current state and properties.",
        inputSchema: { jobId: z.string() },
    }, async ({ jobId }) => text(serializeJob(await persistence.retrieve(jobId, caller))));

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(request, response, body);
};

export { serveMcp };
```

and route to it from `src/main.ts`, before your other routes:

```ts
if (url.pathname === "/mcp") {
    return serveMcp(request, response, request.method === "POST" ? await readJson(request) : undefined, items, persistence);
}
```

Every action an agent takes is attributed to its person, in the job's history and the audit trail.

Locally it runs with no sign-in; point an MCP client at `http://localhost:<port>/mcp` to try it. Once
deployed, a person connects their agent to `https://<app>.cloud.anbaric.ai/mcp` (in Claude Code:
`claude mcp add --transport http <name> https://<app>.cloud.anbaric.ai/mcp`), signs in once, and
it is theirs.

## The 30-second rule

Answer every request - an API call or an MCP tool call - **within 30 seconds**. The connection is
closed after 60 seconds without a byte, so 30 leaves room.

Work that takes longer belongs in a state machine, which is what Anbaric is for:

- **Start a job and return its id at once**, as `add_item` does above.
- **Offer a tool or route to check it** (`get_item`), and say in the first tool's description that the
  work carries on in the background, so an agent knows to look again.

An MCP tool may instead stream progress while it works, but it must send something at least every 30
seconds - and a job is simpler, survives a redeploy and leaves a history.

## APIs

An ordinary JSON API works the same way: serve it at `/api/...`, read the person with
`Human.fromSession(request)`, follow the 30-second rule, and give callers the app's own address. A
person's browser calls it with their session as it always has; a program signs in with OAuth, as an
MCP client does.

## Public apps

On a [public app](public-apps.md) the platform signs no one in. Programs reach your API or MCP server
without signing in, and an `Authorization` header that is not one Anbaric issued reaches your app
untouched, so a public app can check API keys of its own.
