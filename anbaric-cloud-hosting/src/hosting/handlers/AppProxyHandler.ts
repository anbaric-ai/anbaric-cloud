import {lookup} from "node:dns/promises";
import {IncomingHttpHeaders, OutgoingHttpHeaders, request as httpRequest} from "node:http";
import {BuildLayer} from "../../app-management/BuildLayer";
import {IDENTITY_COOKIE, SESSION_COOKIE} from "../../auth/Authenticator";
import {isPageview, TrafficRecorder} from "../../reporting/TrafficRecorder";
import {Request} from "../Request";
import {RequestHandler} from "../RequestHandler";
import {DEPLOYING, FAILED, NOT_RUNNING} from "../pages/ErrorPage";

/* Every address an app's name resolves to, in the order the resolver gives
   them; an address literal resolves to itself. */
type Resolve = (host : string) => Promise<Array<string>>;

const resolveAll : Resolve = async host =>
    (await lookup(host, { all: true, verbatim: true })).map(found => found.address);

/* A connection that never reached the app: the address has gone, or nothing
   listens there yet. Another address may. Anything after the first byte is
   the app's answer, not a routing failure. */
const UNREACHED = new Set(["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN"]);

const unreached = (error : unknown) : boolean =>
    typeof error === "object" && error !== null && UNREACHED.has(String((error as { code? : unknown }).code));

/* The cookies that are the platform's, never an app's. The central identity
   cookie is the person's proof of who they are at every tenant on the domain;
   handed to an app it would let that app's operator be them anywhere they are
   a member, so it stops here. The tenant cookie is central's own. The
   session cookie the browser sent is never passed on as it came: it may be
   another tenant's, which this app's operator could replay there. An app is
   handed the session this platform verified or issued for the person it
   recognised - what it resolves a user from, and good only here - and an
   anonymous visitor to a public app is handed none. On the way back no app
   may set any of them: a domain-wide cookie planted by an app would be a
   session of the app's choosing. */
const KEPT_FROM_APPS = new Set([SESSION_COOKIE, IDENTITY_COOKIE, "anbaric_tenant"]);
const RESERVED_COOKIES = new Set([SESSION_COOKIE, IDENTITY_COOKIE, "anbaric_tenant"]);

const cookieName = (pair : string) : string => pair.slice(0, pair.indexOf("=") < 0 ? pair.length : pair.indexOf("=")).trim();

const cookiesForApp = (cookie : string | undefined, session : string | undefined) : string | undefined => {
    const kept = (cookie ?? "").split(";").map(pair => pair.trim()).filter(pair => pair && ! KEPT_FROM_APPS.has(cookieName(pair)));
    if (session) kept.push(`${SESSION_COOKIE}=${session}`);
    return kept.length > 0 ? kept.join("; ") : undefined;
};

/* Headers that describe a single hop and must not be forwarded across the
   proxy in either direction. */
const HOP_BY_HOP = new Set([
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "transfer-encoding", "upgrade",
]);

/* Serves /app/<name>: the named running app is reverse-proxied to. The
   /app/<name> prefix is stripped before forwarding (the app sees the sub-path)
   and surfaced as X-Forwarded-Prefix so the app can rebuild public URLs.
   Request and response headers pass through both ways - notably cookies,
   Set-Cookie and Location - so sessions and redirects work from app-served
   HTML. Every page an app serves is told to the traffic recorder. */
class AppProxyHandler implements RequestHandler {

    /* How a name becomes addresses; a test points it at addresses of its own. */
    static resolve : Resolve = resolveAll;

    constructor(private buildLayer : BuildLayer, private traffic? : TrafficRecorder) {}

    async handle(request : Request) : Promise<void> {
        const appName = request.id;
        if (! appName) return request.notFound();

        // Under /app/<name> the app is mounted on a sub-path, so it is told
        // where it really lives and the prefix is taken off what it receives.
        await this.serve(request, appName, request.url.pathname.slice(`/app/${appName}`.length) || "/", `/app/${appName}`);
    }

    /* The same app, reached by its own hostname. Nothing is stripped and there
       is no prefix to announce, because the app is at the root of that host -
       exactly where it was when it was built and run locally. */
    async serveAtRoot(request : Request, appName : string) : Promise<void> {
        await this.serve(request, appName, request.url.pathname, "");
    }

    private async serve(request : Request, appName : string, appPath : string, prefix : string) : Promise<void> {
        await this.buildLayer.ensureHydrated();
        const app = this.buildLayer.status(appName);
        if (! app) return request.notFound();

        /* An ordinary deploy stops the old version while its replacement
           builds, so a visitor who arrives mid-deploy would otherwise be told
           the app does not exist. It does; it is just between versions, and
           saying so - with a page that comes back on its own - is the
           difference between a blip and an outage as far as anyone watching
           is concerned. A rolling deploy keeps the old version answering, so
           there it is simply served. */
        if (! app.serving) {
            return request.replyProblem(
                app.status === "building" ? DEPLOYING : app.status === "failed" ? FAILED : NOT_RUNNING);
        }

        const body = request.method === "GET" || request.method === "HEAD" ? undefined : await request.rawBody();

        /* During a rolling deploy the app's name resolves to the task on its
           way out as readily as the one coming in, and for a few seconds to
           an address that nothing answers on. Each address is tried in turn,
           and only when none can be reached is the request a failure. */
        const addresses = await AppProxyHandler.resolve(app.appHost).catch(() => [app.appHost]);
        let lastFailure : unknown;
        for (const address of addresses.length > 0 ? addresses : [app.appHost]) {
            try {
                return await this.forward(request, appName, app.appPort, address, appPath, prefix, body);
            } catch (error) {
                if (! unreached(error) || request.rawResponse.headersSent) throw error;
                lastFailure = error;
            }
        }
        throw lastFailure;
    }

    /* Once the app's response has started, whatever ends it ends the
       request: a browser that closed the tab mid-stream, or an app that
       dropped the connection. Neither is a failure of the platform's,
       and there is nothing left to say to the client, so the upstream is
       let go and the request is over. Only a failure before the first
       byte is an error worth answering. */
    private async forward(request : Request, appName : string, port : number, address : string, appPath : string, prefix : string, body : Buffer | undefined) : Promise<void> {
        await new Promise<void>((resolve, reject) => {
            const client = request.rawResponse;
            const settle = (error : unknown) => {
                if (! client.headersSent) return reject(error);
                client.destroy();
                resolve();
            };

            const upstream = httpRequest({
                host: address,
                port,
                method: request.method,
                path: `${appPath}${request.url.search}`,
                headers: this.forwardHeaders(request, prefix),
            }, response => {
                client.writeHead(response.statusCode ?? 502, this.passThrough(response.headers));
                if (this.traffic && isPageview(request, response.statusCode ?? 502, response.headers)) this.record(request, appName);
                response.pipe(client);
                response.on("end", resolve);
                response.on("error", settle);
                response.on("close", () => { if (! response.complete) settle(new Error("The app closed the connection")); });
            });
            client.on("close", () => {
                if (client.writableFinished) return;
                upstream.destroy();
                resolve();
            });
            upstream.on("error", settle);
            if (body && body.length > 0) upstream.write(body);
            upstream.end();
        });
    }

    private record(request : Request, appName : string) : void {
        try {
            this.traffic!.pageview(request, appName);
        } catch (error) {
            console.warn(`[reports] could not record a pageview of "${appName}": ${error instanceof Error ? error.message : error}`);
        }
    }

    private forwardHeaders(request : Request, prefix : string) : OutgoingHttpHeaders {
        const headers = this.passThrough(request.raw.headers);
        delete headers.host;
        if (request.signedInByBearer) delete headers.authorization;
        const cookie = cookiesForApp(headers.cookie === undefined ? undefined : String(headers.cookie), request.user ? request.session : undefined);
        if (cookie === undefined) delete headers.cookie;
        else headers.cookie = cookie;
        headers["x-forwarded-prefix"] = prefix;
        headers["x-forwarded-host"] = request.raw.headers.host;
        headers["x-forwarded-proto"] = "https";
        return headers;
    }

    private passThrough(headers : IncomingHttpHeaders) : OutgoingHttpHeaders {
        const kept : OutgoingHttpHeaders = {};
        for (const [name, value] of Object.entries(headers)) {
            if (value === undefined || HOP_BY_HOP.has(name)) continue;
            if (name === "set-cookie") {
                const allowed = (Array.isArray(value) ? value : [String(value)]).filter(set => ! RESERVED_COOKIES.has(cookieName(set)));
                if (allowed.length > 0) kept[name] = allowed;
                continue;
            }
            kept[name] = value;
        }
        return kept;
    }

}

export { AppProxyHandler }
