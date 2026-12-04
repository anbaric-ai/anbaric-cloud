import {ExtendedServicesConnection} from "./ExtendedServicesConnection.js";

type FetchFn = (url : string, init : RequestInit) => Promise<Response>;

type ResolvedConnection = Required<ExtendedServicesConnection>;

const NOT_IN_ANBARIC_CLOUD = "Anbaric Extended Services are only available to apps hosted in Anbaric Cloud";

/* Carries a request to Anbaric Extended Services, saying which tenant and app
   it is from and presenting the app's own key. Outside Anbaric Cloud there is
   nothing to reach, and a call says so rather than failing somewhere less
   clear. */
class ExtendedServicesClient {

    constructor(private connection : ExtendedServicesConnection = {},
                private fetchFn : FetchFn = (url, init) => fetch(url, init)) {
    }

    async postJson<T>(path : string, body : unknown) : Promise<T> {
        return await (await this.post(path, body)).json() as T;
    }

    async getJson<T>(path : string) : Promise<T> {
        return await (await this.request("GET", path)).json() as T;
    }

    async putJson<T>(path : string, body : unknown) : Promise<T> {
        return await (await this.request("PUT", path, body)).json() as T;
    }

    async deleteJson<T>(path : string) : Promise<T> {
        return await (await this.request("DELETE", path)).json() as T;
    }

    async post(path : string, body : unknown) : Promise<Response> {
        return this.request("POST", path, body);
    }

    private async request(method : string, path : string, body? : unknown) : Promise<Response> {
        const connection = this.resolved();
        const response = await this.fetchFn(`${connection.baseUrl}${path}`, {
            method,
            headers: {
                ...(body === undefined ? {} : { "content-type": "application/json" }),
                "x-anbaric-tenant": connection.tenant,
                "x-anbaric-app": connection.app,
                "authorization": `Bearer ${connection.key}`,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });

        if (! response.ok) {
            const problem = await response.json().catch(() => ({})) as { error? : string };
            throw new Error(`Anbaric Extended Services answered ${path} with status ${response.status}${problem.error ? `: ${problem.error}` : ""}`);
        }
        return response;
    }

    private resolved() : ResolvedConnection {
        const connection = {
            baseUrl: this.connection.baseUrl ?? process.env.ANBARIC_EXTENDED_SERVICES_URL,
            tenant: this.connection.tenant ?? process.env.ANBARIC_TENANT,
            app: this.connection.app ?? process.env.ANBARIC_APP_ID,
            key: this.connection.key ?? process.env.ANBARIC_EXTENDED_SERVICES_KEY,
        };

        const missing = Object.entries(connection).filter(([, value]) => ! value).map(([name]) => name);
        if (missing.length > 0) throw new Error(`${NOT_IN_ANBARIC_CLOUD}: this app has no ${missing.join(", ")} for them`);

        return connection as ResolvedConnection;
    }

}

export { ExtendedServicesClient, NOT_IN_ANBARIC_CLOUD };
export type { FetchFn };
