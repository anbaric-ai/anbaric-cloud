import {Authenticator} from "../../auth/Authenticator";
import {SessionSigner} from "../../auth/SessionSigner";
import {TokenAuthenticator} from "../../auth/TokenAuthenticator";
import {User} from "../../auth/User";
import {UserDirectory} from "../../auth/UserDirectory";
import {MembershipService} from "../../auth/MembershipService";
import {Middleware} from "../Middleware";
import {Request} from "../Request";
import {appOrigin} from "./appOrigin";
import {APP_HOST_HEADER, PLATFORM_PATHS} from "./AppHostMiddleware";

type OpenRequestPredicate = (request : Request) => boolean;

/* Whether the request is for an app anyone may open without signing in. */
type PublicAppPredicate = (request : Request) => Promise<boolean>;

const DIRECTORY_REFRESH_MS = 60 * 60 * 1000;

/* Decorates the request with its authenticated user and tenant - bearer
   tokens first, then a valid platform session cookie, then the authenticator -
   and enforces authorization. A valid platform session short-circuits the
   authenticator entirely (no identity-provider round-trip) and slides its
   expiry; a fresh authenticator login mints one. Requests matching the open
   predicate (ping, the one-time CLI key poll) pass through untouched, as does
   everything when no authenticator is configured. Browser-session users are
   recorded in the tenant's user directory, at most once an hour each.

   A request for a public app is never sent to a login and never refused for
   want of membership: a member is recognised, quietly, from either cookie,
   and anyone else - a stranger, or someone signed in who belongs to another
   tenant - goes on as an anonymous visitor with no user at all. */
class AuthenticationMiddleware implements Middleware {

    private recorded = new Map<string, number>();

    /* Anything owed to this person that could only be arranged against their
       email address, because until now they had no user id - entitlements an
       inviter chose for them before they ever arrived. Injected rather than
       named here: the middleware's business is who someone is, not what they
       are owed. Called where the directory first records them, which is that
       moment, and safe to call again because claiming twice claims nothing. */
    claimWhatIsOwed : (user : User) => Promise<void> = async () => {};

    constructor(private authenticator? : Authenticator,
                private tokenAuthenticator? : TokenAuthenticator,
                private isOpen : OpenRequestPredicate = () => false,
                private sessionSigner : SessionSigner = new SessionSigner(),
                private userDirectory? : UserDirectory,
                private memberships? : MembershipService,
                private operatorKey? : string,
                private isPublicApp : PublicAppPredicate = async () => false) {}

    async apply(request : Request) : Promise<boolean> {
        if (this.isOpen(request)) return true;

        /* The platform's operators, presenting the control plane's own key,
           reach exactly one thing: the managed skills they look after. Nothing
           else is open to the key, so holding it is not a way into a tenant. */
        if (this.operatorKey && request.resource === "skills" && request.header("x-anbaric-central-key") === this.operatorKey) {
            request.operator = true;
            return true;
        }

        if (this.hasBearer(request)) {
            const signedIn = await this.signInByBearer(request);
            if (signedIn !== undefined) return signedIn;
        }

        const publicApp = await this.isPublicApp(request);

        if (this.sessionSigner.configured) {
            const session = this.sessionSigner.verify(request.session);
            if (session) {
                [request.user, request.tenant] = session;
                if (publicApp) return this.welcomed(request);
                if (! await this.admitted(request)) return false;
                request.session = this.sessionSigner.issue(request.rawResponse, request.user!, request.tenant);
                await this.remember(request.user!);
                return this.authorized(request);
            }
        }

        if (publicApp) {
            const recognised = await this.authenticator?.identify(request.identity ?? request.session, request.raw);
            if (recognised) [request.user, request.tenant] = recognised;
            return this.welcomed(request);
        }

        /* A program calling an app - an agent's MCP client, a script - is not
           sent to a login page it cannot use. It is told, as OAuth says, where
           to find out how to sign in; a person opening a page still gets the
           login they always have. */
        if (this.authenticator && this.forApp(request) && ! this.isPageLoad(request) && ! request.identity) {
            this.challenge(request);
            return false;
        }

        // A state-changing request with no valid session, bound for an
        // authenticator that redirects to an interactive login, would have its
        // body silently discarded across that redirect. Fail it loudly instead
        // so the client can re-authenticate (a fresh GET) and retry.
        if (this.isStateChanging(request.method) && this.authenticator?.redirectsToLoginOnFailure() && !request.handled) {
            request.reply(401, { error: "Your session has expired or you are not signed in. Reload the page and try again." });
            return false;
        }

        if (!this.authenticator) return true;

        /* No session this platform can verify. Before sending anyone back
           through the login, offer the authenticator the identity cookie the
           central login set for the whole domain: a person arriving from
           another tenant carries that tenant's session, which this platform
           cannot read, but their identity is the same and still proven. */
        const authenticated = await this.authenticator.authenticate(request.identity ?? request.session, request.raw, request.rawResponse);
        if (!authenticated) return false;

        [request.user, request.tenant] = authenticated;
        if (! await this.admitted(request)) return false;
        if (this.sessionSigner.configured && !request.handled) {
            request.session = this.sessionSigner.issue(request.rawResponse, request.user!, request.tenant);
        }
        await this.remember(request.user!);
        return this.authorized(request);
    }

    /* Membership in this tenant is what admits a browser session at all, and
       the role it carries is what the handlers gate on. A platform with no
       membership service - a local or unmanaged install - admits everyone, as
       it always has. Central being unreachable must not lock the tenant out,
       so a lookup that throws is left to the handlers to refuse. */
    private async admitted(request : Request) : Promise<boolean> {
        if (! this.memberships || ! request.user) return true;

        try {
            request.user.tenantRole = await this.memberships.roleFor(request.user.id);
        } catch (error) {
            console.error(`[membership] could not resolve a role for "${request.user.id}":`, error);
            return true;
        }

        if (request.user.tenantRole) return true;
        if (! request.handled) request.reply(403, { error: "You are not a member of this tenant" });
        return false;
    }

    /* A public app's visitor: a member keeps who they are, with a fresh
       session; anyone else is let in as no one, and nothing that says who
       they are elsewhere goes further. */
    private async welcomed(request : Request) : Promise<boolean> {
        if (request.user && await this.isMember(request)) {
            if (this.sessionSigner.configured) request.session = this.sessionSigner.issue(request.rawResponse, request.user, request.tenant);
            await this.remember(request.user);
            return true;
        }

        request.user = undefined;
        request.tenant = undefined;
        request.session = undefined;
        return true;
    }

    private async isMember(request : Request) : Promise<boolean> {
        if (! this.memberships || ! request.user) return true;

        try {
            request.user.tenantRole = await this.memberships.roleFor(request.user.id);
            return Boolean(request.user.tenantRole);
        } catch (error) {
            console.error(`[membership] could not resolve a role for "${request.user.id}":`, error);
            return false;
        }
    }

    private async remember(user : User) : Promise<void> {
        const now = Date.now();
        const last = this.recorded.get(user.id) ?? 0;
        if (now - last < DIRECTORY_REFRESH_MS) return;

        this.recorded.set(user.id, now);

        if (this.userDirectory) {
            try {
                await this.userDirectory.record(user);
            } catch (error) {
                this.recorded.delete(user.id);
                console.error(`Could not record user "${user.id}" in the directory:`, error);
            }
        }

        try {
            await this.claimWhatIsOwed(user);
        } catch (error) {
            console.error(`Could not claim what is owed to "${user.id}":`, error);
        }
    }

    private hasBearer(request : Request) : boolean {
        return this.rawHeader(request, "authorization").startsWith("Bearer ");
    }

    private rawHeader(request : Request, name : string) : string {
        return String(request.raw.headers[name] ?? "");
    }

    /* A bearer token the platform issued - the session an agent was given
       when its person signed it in - or a CLI key. Either signs the request
       in as its person, and an app behind it is handed a session for them, as
       for a browser. Undefined for a token that is neither, on a public app:
       that is the app's own business, and it reaches the app untouched. */
    private async signInByBearer(request : Request) : Promise<boolean | undefined> {
        const token = this.rawHeader(request, "authorization").slice("Bearer ".length);
        const session = this.sessionSigner.verify(token);
        const keyHolder = session ? undefined : await this.tokenAuthenticator?.identify(request.raw);

        if (session || keyHolder) {
            if (session) [request.user, request.tenant] = session;
            else request.user = keyHolder;
            request.signedInByBearer = true;
            if (! await this.admitted(request)) return false;
            if (this.sessionSigner.configured) request.session = session ? token : this.sessionSigner.mint(request.user!, request.tenant);
            return this.authorized(request);
        }

        if (this.forApp(request) && await this.isPublicApp(request)) return undefined;
        if (this.forApp(request)) {
            this.challenge(request);
            return false;
        }
        request.reply(401, { error: "Invalid or expired token - run `anbaric login` to authorize this terminal" });
        return false;
    }

    // A request for an app, by its own address or under /app/<name>.
    private forApp(request : Request) : boolean {
        if (this.rawHeader(request, APP_HOST_HEADER)) return ! PLATFORM_PATHS.has(request.url.pathname);
        return ! request.api && request.resource === "app";
    }

    /* A browser opening a page, as opposed to a script or program asking for
       data. Browsers say so; one too old to has asked for HTML. */
    private isPageLoad(request : Request) : boolean {
        const mode = this.rawHeader(request, "sec-fetch-mode");
        if (mode) return mode === "navigate";
        return this.rawHeader(request, "accept").includes("text/html");
    }

    private challenge(request : Request) : void {
        if (request.handled) return;
        request.rawResponse.writeHead(401, {
            "content-type": "application/json",
            "www-authenticate": `Bearer resource_metadata="${appOrigin(request)}/.well-known/oauth-protected-resource", scope="anbaric"`,
        });
        request.rawResponse.end(JSON.stringify({ error: "invalid_token", error_description: "Sign in to Anbaric: an MCP client or OAuth client can discover how from the WWW-Authenticate header" }));
    }

    private isStateChanging(method : string) : boolean {
        return method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
    }

    private async authorized(request : Request) : Promise<boolean> {
        if (!this.authenticator || !request.user) return true;

        const permitted = await this.authenticator.authorize(request.user, request.raw, request.rawResponse);
        if (!permitted) {
            if (!request.handled) request.reply(403, { error: "Not authorized" });
            return false;
        }
        return true;
    }

}

export { AuthenticationMiddleware };
export type { OpenRequestPredicate, PublicAppPredicate };
