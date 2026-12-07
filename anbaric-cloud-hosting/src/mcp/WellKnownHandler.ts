import {Request} from "../hosting/Request";
import {RequestHandler} from "../hosting/RequestHandler";
import {McpHandler} from "./McpHandler";
import {OAuthServer} from "./OAuthServer";

/* The discovery documents an agent's MCP client looks for at the root, with
   the MCP address appended (/.well-known/oauth-protected-resource/mcp/acme),
   as the OAuth metadata specifications lay out for a resource with a path. */
class WellKnownHandler implements RequestHandler {

    constructor(private mcp : McpHandler, private oauth : OAuthServer) {}

    async handle(request : Request) : Promise<void> {
        const match = /^\/\.well-known\/([a-z-]+)(\/mcp\/.*)$/.exec(request.url.pathname);
        if (request.method !== "GET" || ! match) return request.notFound();

        const [, document, resourcePath] = match;
        if (! this.mcp.serves(resourcePath)) return request.notFound();
        if (document === "oauth-protected-resource") return request.reply(200, this.mcp.protectedResourceMetadata());
        if (this.mcp.isAuthorizationServerMetadata(`/.well-known/${document}`)) return request.reply(200, this.oauth.authorizationServerMetadata());
        request.notFound();
    }

}

export { WellKnownHandler };
