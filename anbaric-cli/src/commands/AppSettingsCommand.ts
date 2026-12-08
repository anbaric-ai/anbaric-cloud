import {AppPrices, AppSettings, AppSettingsChange, AppSettingsView, SIZE_NAMES} from "../AppSettings";
import {PlatformClient} from "../PlatformClient";
import {bold, dim, green} from "../ui/Ansi";
import {confirm} from "../ui/Prompt";

const onOff = (value? : boolean) : string => value === undefined ? dim("not offered") : value ? "on" : "off";

/* Shows an app's settings, and changes them. A change that alters the bill -
   a bigger instance, zero-downtime deploys, opening the app to the public -
   says what it will cost a month and asks first, unless --yes. */
class AppSettingsCommand {

    private settings : AppSettings;

    constructor(client : PlatformClient, private yes : boolean = false) {
        this.settings = new AppSettings(client);
    }

    async show(appName : string) : Promise<number> {
        const [app, prices] = await Promise.all([this.settings.of(appName), this.settings.prices()]);
        this.print(app, prices);
        return 0;
    }

    async set(appName : string, change : AppSettingsChange) : Promise<number> {
        if (Object.values(change).every(value => value === undefined)) {
            console.error("Nothing to change: pass --size, --subdomain, --zero-downtime, --public or --repository");
            return 1;
        }

        const [current, prices] = await Promise.all([this.settings.of(appName), this.settings.prices()]);
        const costs = this.costsOf(current, change, prices);

        if (costs.length > 0) {
            for (const cost of costs) console.log(cost);
            if (! this.yes && ! await confirm(`Change ${bold(appName)}?`)) {
                console.error(dim("Aborted — pass --yes to change it without a prompt."));
                return 1;
            }
        }

        const changed = await this.settings.change(appName, change);
        console.log(`${green("✓")} ${bold(appName)} updated`);
        this.print(changed, prices);
        return 0;
    }

    private costsOf(current : AppSettingsView, change : AppSettingsChange, prices : AppPrices) : Array<string> {
        const costs : Array<string> = [];
        const priced = (price? : string) => price ? `${price} a month` : "more, which your invoice will show";

        if (change.size && change.size !== current.size) {
            costs.push(`${SIZE_NAMES[change.size]} costs ${priced(prices[change.size])}`
                + (prices[current.size] ? `, instead of ${prices[current.size]} for ${SIZE_NAMES[current.size]}` : "")
                + ". The app restarts on the new instance once it has finished what it has in hand.");
        }
        if (change.zeroDowntime && ! current.zeroDowntime) costs.push(`Zero-downtime deploys cost ${priced(prices.zeroDowntime)}.`);
        if (change.public && ! current.public) {
            costs.push(`A public app costs ${priced(prices.public)}, and anyone with its address can open it without signing in.`);
        }
        return costs;
    }

    private print(app : AppSettingsView, prices : AppPrices) : void {
        const price = (key : keyof AppPrices) => prices[key] ? dim(` (${prices[key]}/mo)`) : "";

        console.log(`  instance       ${SIZE_NAMES[app.size]}${price(app.size)}`);
        console.log(`  address        ${app.url ?? app.subdomain ?? dim("none")}`);
        console.log(`  zero-downtime  ${onOff(app.zeroDowntime)}${app.zeroDowntime ? price("zeroDowntime") : ""}`);
        console.log(`  public         ${onOff(app.public)}${app.public ? price("public") : ""}`);
        console.log(`  repository     ${app.repository ?? dim("none")}`);
    }

}

export { AppSettingsCommand };
