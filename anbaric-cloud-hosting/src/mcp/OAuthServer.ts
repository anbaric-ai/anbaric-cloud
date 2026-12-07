import {randomUUID} from "node:crypto";
import {MembershipService} from "../auth/MembershipService";
import {SessionSigner} from "../auth/SessionSigner";
import {Tenant} from "../auth/Tenant";
import {User} from "../auth/User";
import {Request} from "../hosting/Request";
import {consentPage} from "./consentPage";
import {McpAddress} from "./McpAddress";
import {OAuthTokens, pkceChallengeOf} from "./OAuthTokens";

const CODE_SECONDS = 5 * 60;
const CONSENT_SECONDS = 10 * 60;
const REFRESH_SECONDS = 90 * 24 * 60 * 60;

type Client = { redirectUris : Array<string>, name? : string };

type Grant = { session : string, clientId : string, redirectUri : string, challenge : string };

type Renewal = { sub : string, tenant? : string, name? : string, givenName? : string, email? : string, picture? : string, clientId : string };

const form = async (request : Request) : Promise<URLSearchParams> => {
    const raw = (await request.rawBody()).toString();
    if ((request.header("content-type") ?? "").includes("application/json")) {
        const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
        return new URLSearchParams(Object.entries(body).map(([key, value]) => [key, String(value)]));
    }
    return new URLSearchParams(raw);
};

const secondsLeftIn = (session : string) : number => {
    const claims = JSON.parse(Buffer.from(session.split(".")[0], "base64url").toString()) as { exp? : number };
    return Math.max(0, (claims.exp ?? 0) - Math.floor(Date.now() / 1000));
};

/* A redirect address a client may register: https anywhere, or http only back
   to the machine it runs on, which is where command-line agents listen. */
const acceptableRedirect = (uri : unknown) : uri is string => {
    if (typeof uri !== "string") return false;
    try {
        const url = new URL(uri);
        if (url.hash) return false;
        if (url.protocol === "https:") return true;
        return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    } catch {
        return false;
    }
};

/* The OAuth an agent's MCP client goes through to act as a person on this
   tenant, kept to what MCP asks for: a client registers itself (no secret, any
   number of them), sends the person here to sign in and agree, and exchanges
   the code - with its PKCE verifier - for an access token and a refresh token.

   The access token is a platform session for that person on this tenant, so
   whatever they may do in the console is exactly what their agent may do, and
   leaving the tenant ends it. The refresh token renews it only while they are
   still a member. Nothing is stored: every token is signed by the platform. */
class OAuthServer {

    constructor(private address : McpAddress,
                private sessionSigner : SessionSigner = new SessionSigner(),
                private memberships? : MembershipService,
                private tokens : OAuthTokens = new OAuthTokens()) {}

    authorizationServerMetadata() : Record<string, unknown> {
        return {
            issuer: this.address.base,
            authorization_endpoint: `${this.address.base}/oauth/authorize`,
            token_endpoint: `${this.address.base}/oauth/token`,
            registration_endpoint: `${this.address.base}/oauth/register`,
            response_types_supported: ["code"],
            grant_types_supported: ["authorization_code", "refresh_token"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["none"],
            scopes_supported: ["anbaric"],
        };
    }

    async register(request : Request) : Promise<void> {
        const body = await request.body().catch(() => undefined) as { redirect_uris? : unknown, client_name? : unknown } | undefined;
        const redirectUris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];
        if (redirectUris.length === 0 || ! redirectUris.every(acceptableRedirect)) {
            return request.reply(400, { error: "invalid_redirect_uri", error_description: "Expected redirect_uris: https addresses, or http on this machine" });
        }

        const name = typeof body?.client_name === "string" ? body.client_name.slice(0, 100) : undefined;
        const clientId = this.tokens.seal("client", { redirectUris, ...(name ? { name } : {}) });
        request.reply(201, {
            client_id: clientId,
            client_id_issued_at: Math.floor(Date.now() / 1000),
            redirect_uris: redirectUris,
            ...(name ? { client_name: name } : {}),
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
        });
    }

    /* The consent page, for a person already signed in to this tenant - the
       authentication middleware has seen to that. Every parameter is checked
       before anything is shown, and a bad redirect address is never followed. */
    async authorize(request : Request) : Promise<void> {
        const parameters = request.method === "POST" ? await form(request) : request.url.searchParams;
        const clientId = parameters.get("client_id") ?? "";
        const client = this.tokens.open<Client>("client", clientId);
        const redirectUri = parameters.get("redirect_uri") ?? "";

        if (! client || ! client.redirectUris.includes(redirectUri)) {
            return request.reply(400, { error: "invalid_client", error_description: "Unknown client, or a redirect address it did not register" });
        }
        if (! request.user) return request.reply(401, { error: "Sign in to this tenant first" });

        const challenge = parameters.get("code_challenge") ?? "";
        const state = parameters.get("state");
        if (parameters.get("response_type") !== "code" || parameters.get("code_challenge_method") !== "S256" || ! challenge) {
            return this.redirectWith(request, redirectUri, { error: "invalid_request", error_description: "Expected response_type=code and an S256 code_challenge", ...(state ? { state } : {}) });
        }

        if (request.method !== "POST") {
            const consent = this.tokens.seal("consent", { sub: request.user.id, clientId, nonce: randomUUID() }, CONSENT_SECONDS);
            return this.page(request, consentPage({
                clientName: client.name ?? new URL(redirectUri).host,
                redirectHost: new URL(redirectUri).host,
                tenant: this.address.tenant,
                person: request.user.name ?? request.user.email ?? request.user.id,
                action: `${this.address.base}/oauth/authorize`,
                fields: { ...Object.fromEntries(parameters), consent },
            }));
        }

        const consent = this.tokens.open<{ sub : string, clientId : string }>("consent", parameters.get("consent"));
        if (! consent || consent.sub !== request.user.id || consent.clientId !== clientId) {
            return request.reply(400, { error: "The approval has expired; go back to your agent and connect again" });
        }
        if (parameters.get("decision") !== "allow") {
            return this.redirectWith(request, redirectUri, { error: "access_denied", ...(state ? { state } : {}) });
        }

        const session = this.sessionSigner.mint(request.user, request.tenant ?? (this.address.tenant ? new Tenant(this.address.tenant) : undefined));
        const code = this.tokens.seal("code", { session, clientId, redirectUri, challenge } satisfies Grant, CODE_SECONDS);
        this.redirectWith(request, redirectUri, { code, ...(state ? { state } : {}) });
    }

    async token(request : Request) : Promise<void> {
        const parameters = await form(request);
        const grantType = parameters.get("grant_type");
        if (grantType === "authorization_code") return this.exchange(request, parameters);
        if (grantType === "refresh_token") return this.renew(request, parameters);
        request.reply(400, { error: "unsupported_grant_type" });
    }

    private async exchange(request : Request, parameters : URLSearchParams) : Promise<void> {
        const grant = this.tokens.open<Grant>("code", parameters.get("code"));
        const verifier = parameters.get("code_verifier") ?? "";
        if (! grant || grant.clientId !== parameters.get("client_id") || grant.redirectUri !== parameters.get("redirect_uri")
            || ! verifier || pkceChallengeOf(verifier) !== grant.challenge) {
            return request.reply(400, { error: "invalid_grant" });
        }

        const verified = this.sessionSigner.verify(grant.session);
        if (! verified) return request.reply(400, { error: "invalid_grant" });
        this.issue(request, grant.session, verified[0], verified[1], grant.clientId);
    }

    private async renew(request : Request, parameters : URLSearchParams) : Promise<void> {
        const renewal = this.tokens.open<Renewal>("refresh", parameters.get("refresh_token"));
        const clientId = parameters.get("client_id");
        if (! renewal || (clientId && clientId !== renewal.clientId)) return request.reply(400, { error: "invalid_grant" });

        const user = new User(renewal.sub, [], [], renewal.name, renewal.picture, renewal.email, undefined, renewal.givenName);
        if (this.memberships) {
            user.tenantRole = await this.memberships.roleFor(user.id).catch(() => undefined);
            if (! user.tenantRole) return request.reply(400, { error: "invalid_grant", error_description: "No longer a member of this tenant" });
        }

        const tenant = renewal.tenant ? new Tenant(renewal.tenant) : undefined;
        this.issue(request, this.sessionSigner.mint(user, tenant), user, tenant, renewal.clientId);
    }

    private issue(request : Request, session : string, user : User, tenant : Tenant | undefined, clientId : string) : void {
        const refresh = this.tokens.seal("refresh", {
            sub: user.id, tenant: tenant?.id, name: user.name, givenName: user.givenName, email: user.email, picture: user.picture, clientId,
        } satisfies Renewal, REFRESH_SECONDS);

        request.rawResponse.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        request.rawResponse.end(JSON.stringify({
            access_token: session,
            token_type: "Bearer",
            expires_in: secondsLeftIn(session),
            refresh_token: refresh,
            scope: "anbaric",
        }));
    }

    private redirectWith(request : Request, redirectUri : string, parameters : Record<string, string>) : void {
        const target = new URL(redirectUri);
        for (const [name, value] of Object.entries(parameters)) target.searchParams.set(name, value);
        request.rawResponse.writeHead(302, { location: target.toString(), "cache-control": "no-store" });
        request.rawResponse.end();
    }

    private page(request : Request, html : string) : void {
        request.rawResponse.writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-frame-options": "DENY",
            "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        });
        request.rawResponse.end(html);
    }

}

export { OAuthServer, acceptableRedirect };
