import {DEFAULT_LABEL, ExtendedServicesClient, MachineLearning, ModelSummary, ModelVersions} from "anbaric-extended-services";
import {ExtendedServicesAppKeys} from "./ExtendedServicesAppKeys";

type FetchFn = (url : string, init : RequestInit) => Promise<Response>;

type AppModelsOverview = Array<{ app : string, models : Array<ModelSummary>, error? : string }>;

/* The machine learning models each of the tenant's apps has trained, for the
   console. The platform holds the tenant's key, so it asks Anbaric Extended
   Services as each app in turn - the same app the models belong to - and
   needs no way in of its own. */
class AppModels {

    constructor(private keys : ExtendedServicesAppKeys,
                private fetchFn : FetchFn = (url, init) => fetch(url, init)) {
    }

    /* Every app's models; an app that has none is left out, and one that
       cannot be asked is listed with why. */
    async overview(apps : Array<string>) : Promise<AppModelsOverview> {
        const answers = await Promise.all(apps.map(async app => {
            try {
                return { app, models: await this.as(app).models() };
            } catch (error) {
                return { app, models: [], error: error instanceof Error ? error.message : String(error) };
            }
        }));
        return answers.filter(answer => answer.models.length > 0 || answer.error);
    }

    versions(app : string, model : string) : Promise<ModelVersions> {
        return this.as(app).versions(model);
    }

    /* Makes a version the one the app's inference uses when it names none; no
       version puts it back on the latest. */
    async setDefault(app : string, model : string, version : string | null) : Promise<void> {
        if (version) await this.as(app).promote(model, version, DEFAULT_LABEL);
        else await this.as(app).removeLabel(model, DEFAULT_LABEL);
    }

    private as(app : string) : MachineLearning {
        const client = new ExtendedServicesClient({ baseUrl: this.keys.url, tenant: this.keys.tenant, app, key: this.keys.keyFor(app) }, this.fetchFn);
        return new MachineLearning(client);
    }

}

export { AppModels };
export type { AppModelsOverview };
