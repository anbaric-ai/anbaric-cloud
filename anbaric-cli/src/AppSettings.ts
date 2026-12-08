import {PlatformClient} from "./PlatformClient";

type AppSize = "small" | "large" | "ml" | "ml_xl";

const APP_SIZES : Array<AppSize> = ["small", "large", "ml", "ml_xl"];

const SIZE_NAMES : Record<AppSize, string> = { small: "Small", large: "Large", ml: "ML Optimized", ml_xl: "ML Optimized XL" };

type AppSettingsView = {
    appName : string,
    size : AppSize,
    subdomain? : string,
    url? : string,
    zeroDowntime? : boolean,
    public? : boolean,
    repository? : string,
};

type AppSettingsChange = {
    size? : AppSize,
    subdomain? : string,
    zeroDowntime? : boolean,
    public? : boolean,
    // A git URL, or null to clear it.
    repository? : string | null,
};

/* What each paid choice costs a month, as the control plane quotes it in the
   tenant's currency. An invoiced tenant, or a platform with no control plane,
   has none, and nothing is guessed in their place. */
type AppPrices = Partial<Record<AppSize | "zeroDowntime" | "public", string>>;

const isAppSize = (value : unknown) : value is AppSize => APP_SIZES.includes(value as AppSize);

/* An app's settings as the platform holds them - its instance size, its
   address, and whether it has zero-downtime deploys and is open to the
   public - and the means to change them. Size, zero-downtime and public each
   change what the tenant pays. */
class AppSettings {

    constructor(private client : PlatformClient) {}

    async of(appName : string) : Promise<AppSettingsView> {
        const app = await this.client.get(`/apps/${encodeURIComponent(appName)}`);
        return {
            appName: app.appName,
            size: isAppSize(app.size) ? app.size : "small",
            ...(app.subdomain ? { subdomain: app.subdomain } : {}),
            ...(app.url ? { url: app.url } : {}),
            ...(typeof app.zeroDowntime === "boolean" ? { zeroDowntime: app.zeroDowntime } : {}),
            ...(typeof app.public === "boolean" ? { public: app.public } : {}),
            ...(typeof app.repository === "string" ? { repository: app.repository } : {}),
        };
    }

    async prices() : Promise<AppPrices> {
        const summary = await this.client.get("/billing/summary").catch(() => undefined);
        if (! summary || summary.billing === "invoiced") return {};

        return Object.fromEntries(Object.entries({
            small: summary.perApp?.display,
            large: summary.perLargeApp?.display,
            ml: summary.perMlApp?.display,
            ml_xl: summary.perMlXlApp?.display,
            zeroDowntime: summary.perZeroDowntime?.display,
            public: summary.perPublicApp?.display,
        }).filter(([, price]) => typeof price === "string")) as AppPrices;
    }

    async change(appName : string, change : AppSettingsChange) : Promise<AppSettingsView> {
        const path = `/apps/${encodeURIComponent(appName)}`;

        if (change.subdomain !== undefined) await this.client.put(`${path}/subdomain`, { subdomain: change.subdomain });
        if (change.zeroDowntime !== undefined) await this.client.put(`${path}/zero-downtime`, { on: change.zeroDowntime });
        if (change.public !== undefined) await this.client.put(`${path}/public`, { on: change.public });
        if (change.repository !== undefined) await this.client.put(`${path}/repository`, { repository: change.repository });
        if (change.size !== undefined) await this.client.put(`${path}/size`, { size: change.size });

        return this.of(appName);
    }

}

export { AppSettings, APP_SIZES, isAppSize, SIZE_NAMES };
export type { AppPrices, AppSettingsChange, AppSettingsView, AppSize };
