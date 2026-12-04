import {AppModels} from "../../app-management/AppModels";
import {BuildLayer} from "../../app-management/BuildLayer";
import {deniesBuild} from "../../auth/TenantRole";
import {Request} from "../Request";
import {RequestHandler} from "../RequestHandler";

/* The console's machine learning page:

     GET /api/ml                   each app's models
     GET /api/ml/:app/:model       the model's versions, with their metrics, and its labels
     PUT /api/ml/:app/:model       { defaultVersion } -> the version inference uses; null for the latest

   Builders may see and change them, as they may deploy the apps that use them. */
class MachineLearningHandler implements RequestHandler {

    constructor(private models : AppModels, private buildLayer : BuildLayer) {}

    async handle(request : Request) : Promise<void> {
        if (deniesBuild(request.user?.tenantRole)) {
            return request.reply(403, { error: "Your role in this tenant cannot see its machine learning models" });
        }

        try {
            if (request.method === "GET" && ! request.id) return await this.overview(request);
            if (request.id && request.subresource && ! (await this.deployed(request.id))) {
                return request.reply(404, { error: `No app "${request.id}" is deployed here` });
            }
            if (request.method === "GET" && request.id && request.subresource) {
                return request.reply(200, await this.models.versions(request.id, request.subresource));
            }
            if (request.method === "PUT" && request.id && request.subresource) return await this.setDefault(request, request.id, request.subresource);
            request.notFound();
        } catch (error) {
            request.reply(502, { error: error instanceof Error ? error.message : "Could not reach Anbaric Extended Services" });
        }
    }

    private async overview(request : Request) : Promise<void> {
        await this.buildLayer.ensureHydrated();
        request.reply(200, await this.models.overview(this.buildLayer.list().map(app => app.appName).sort()));
    }

    private async setDefault(request : Request, app : string, model : string) : Promise<void> {
        const body = await request.body() as { defaultVersion? : unknown } | undefined;
        const version = body?.defaultVersion;
        if (version !== null && (typeof version !== "string" || ! version)) {
            return request.reply(400, { error: "Expected { defaultVersion : string | null }" });
        }

        await this.models.setDefault(app, model, version);
        request.reply(200, await this.models.versions(app, model));
    }

    private async deployed(app : string) : Promise<boolean> {
        await this.buildLayer.ensureHydrated();
        return this.buildLayer.list().some(deployment => deployment.appName === app);
    }

}

export { MachineLearningHandler };
