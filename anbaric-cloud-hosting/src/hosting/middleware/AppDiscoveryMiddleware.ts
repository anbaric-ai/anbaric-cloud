import {Middleware} from "../Middleware";
import {Request} from "../Request";
import {APP_HOST_HEADER} from "./AppHostMiddleware";
import {appOrigin} from "./appOrigin";

const PROTECTED_RESOURCE = "/.well-known/oauth-protected-resource";

/* How a program signs in to an app reached by its own address, for the agent
   or OAuth client that was just turned away: the app is protected by the
   tenant's own sign-in, the one its MCP server uses, so an agent connected to
   the tenant needs nothing new to reach the tenant's apps. Answered before
   authentication, because it is what a caller reads before it can sign in. */
class AppDiscoveryMiddleware implements Middleware {

    constructor(private authorizationServer : () => string) {}

    async apply(request : Request) : Promise<boolean> {
        if (! request.header(APP_HOST_HEADER) || request.method !== "GET") return true;
        if (request.url.pathname !== PROTECTED_RESOURCE && ! request.url.pathname.startsWith(`${PROTECTED_RESOURCE}/`)) return true;

        request.reply(200, {
            resource: appOrigin(request),
            authorization_servers: [this.authorizationServer()],
            bearer_methods_supported: ["header"],
            scopes_supported: ["anbaric"],
        });
        return false;
    }

}

export { AppDiscoveryMiddleware };
