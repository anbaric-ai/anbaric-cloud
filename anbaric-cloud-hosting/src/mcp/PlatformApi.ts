import {SESSION_COOKIE} from "../auth/Authenticator";

type Headers = Record<string, string>;

type FetchFn = (url : string, init : RequestInit) => Promise<Response>;

/* The platform's own API, called from inside the platform on behalf of the
   person an agent signed in as: their session travels as the session cookie,
   so every request is admitted, and refused, exactly as their console's
   would be. The MCP tools are a way of asking it things, never a way round it. */
class PlatformApi {

    constructor(private baseUrl : string,
                private session? : string,
                private fetchFn : FetchFn = (url, init) => fetch(url, init)) {}

    get(path : string, headers : Headers = {}) : Promise<any> {
        return this.request("GET", path, undefined, headers);
    }

    post(path : string, body : unknown, headers : Headers = {}) : Promise<any> {
        return this.request("POST", path, body, headers);
    }

    put(path : string, body : unknown, headers : Headers = {}) : Promise<any> {
        return this.request("PUT", path, body, headers);
    }

    delete(path : string, headers : Headers = {}) : Promise<any> {
        return this.request("DELETE", path, undefined, headers);
    }

    /* Reads a streamed answer until it ends or the signal stops it. */
    async stream(path : string, onChunk : (text : string) => void, signal? : AbortSignal) : Promise<void> {
        const response = await this.fetchFn(this.url(path), { method: "GET", headers: this.headers({}), signal });
        if (! response.ok || ! response.body) throw new Error(await this.problem(path, response));

        const decoder = new TextDecoder();
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) onChunk(decoder.decode(chunk, { stream: true }));
    }

    private async request(method : string, path : string, body : unknown, extra : Headers) : Promise<any> {
        const headers = this.headers(extra);
        if (body !== undefined) headers["content-type"] = "application/json";

        const response = await this.fetchFn(this.url(path), { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        if (! response.ok) throw new Error(await this.problem(path, response));

        const text = await response.text();
        return text.length === 0 ? undefined : JSON.parse(text);
    }

    private headers(extra : Headers) : Headers {
        return { ...extra, ...(this.session ? { cookie: `${SESSION_COOKIE}=${this.session}` } : {}) };
    }

    private url(path : string) : string {
        return `${this.baseUrl.replace(/\/$/, "")}/api/v2${path}`;
    }

    private async problem(path : string, response : Response) : Promise<string> {
        const body = await response.json().catch(() => ({})) as { error? : string };
        return body.error ?? `The platform answered ${path} with status ${response.status}`;
    }

}

export { PlatformApi };
