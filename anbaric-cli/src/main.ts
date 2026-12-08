import {parseArgs} from "node:util";
import {CliConfig, platformUrlForEnvironment} from "./CliConfig";
import {PlatformClient} from "./PlatformClient";
import {choosePlatformUrl} from "./PlatformPicker";
import {AppsCommand} from "./commands/AppsCommand";
import {AppStatusCommand} from "./commands/AppStatusCommand";
import {AppTailCommand} from "./commands/AppTailCommand";
import {SecretsCommand} from "./commands/SecretsCommand";
import {AppSettingsCommand} from "./commands/AppSettingsCommand";
import {AppTearDownCommand} from "./commands/AppTearDownCommand";
import {isAppSize} from "./AppSettings";
import {ConfigureCommand} from "./commands/ConfigureCommand";
import {DeployCommand} from "./commands/DeployCommand";
import {JobsCommand} from "./commands/JobsCommand";
import {JobCreateCommand} from "./commands/JobCreateCommand";
import {JobStatsCommand} from "./commands/JobStatsCommand";
import {JobKillCommand} from "./commands/JobKillCommand";
import {JobKillOldCommand} from "./commands/JobKillOldCommand";
import {JobSetStateCommand} from "./commands/JobSetStateCommand";
import {JobUpdateCommand} from "./commands/JobUpdateCommand";
import {InitCommand} from "./commands/InitCommand";
import {LoginCommand} from "./commands/LoginCommand";
import {RegenerateDocsCommand} from "./commands/RegenerateDocsCommand";
import {LogoutCommand} from "./commands/LogoutCommand";
import {StateMachinesCommand} from "./commands/StateMachinesCommand";
import {WatchCommand} from "./commands/WatchCommand";
import {findAppRoot} from "./findAppRoot";
import {resolveAppName} from "./resolveAppName";
import {versionSkewWarning} from "./versionCheck";
import {bold, dim, red, yellow} from "./ui/Ansi";

const usage = () => {
    console.log(`${bold("anbaric")} — the Anbaric platform CLI

${bold("Usage")}
  anbaric init [directory]                      create a new app from the starter template (--name, --port, --force)
  anbaric login                                 configure platform URL and authorize this terminal
  anbaric logout                                revoke this terminal's key and remove it
  anbaric apps                                  list deployed apps
  anbaric app configure                         create or update .anbaric/app-config.json ({ "name", "internalPort" })
  anbaric app deploy                            deploy the app (run from anywhere inside the project)
  anbaric app update                            deploy, replacing a running app without prompting
  anbaric app status [name]                     show an app's deploy state and whether it is up
  anbaric app tail [name]                       stream an app's runtime logs to stdout (Ctrl-C to stop)
  anbaric app tear-down [name]                  stop and remove a deployed app (--yes to skip the prompt)
  anbaric app settings [name]                   show an app's instance size, address, zero-downtime and public settings
  anbaric app set [name]                        change them: --size, --subdomain, --zero-downtime, --public, --repository (--yes to skip the prompt)
  anbaric app docs regenerate [name]            regenerate the app's user docs from its source, without redeploying
  anbaric state-machines                        list registered state machines
  anbaric jobs create <sm-id> <start-state> [k=v ...]  create a job and queue it for processing
  anbaric jobs list [state-machine-id]          list jobs, newest first, a page at a time (--state, --status, --app, --page, --page-size, --oldest)
  anbaric jobs stats                            job counts per state and the queue size
  anbaric jobs watch <job-id>                   follow a job's state live
  anbaric jobs set-state <job-id> <state>       move a job to a state and re-queue it
  anbaric jobs update <job-id> <key=value ...>  update job properties and re-queue it
  anbaric jobs kill <job-id>                    kill a job so it stops progressing
  anbaric jobs kill-old <age>                   kill jobs not updated within <age> (e.g. 24h, 7d)
  anbaric secrets list                          list the names of the app's secrets (values are never shown)
  anbaric secrets set <name>                    set a secret for the app: prompts for the value, or reads it from stdin
  anbaric secrets delete <name>                 remove a secret from the app

${dim("  An app or secrets command with no name is about the app you are in: the")}
${dim("  nearest package.json above the working directory, named by its .anbaric config.")}

${bold("Options")} ${dim("(every interactive prompt has a flag, for scripts and agents)")}
  -h, --help                                    show this help
  --platform-url <url>                          platform to talk to ${dim("(login sets the default)")}
  --tenant <tenant>                             the tenant to use ${dim("(login signs in to it, when you belong to more than one)")}
  --environment <local|staging|production>      pick the platform without the interactive picker
  --yes                                         app deploy/tear-down/set: don't prompt before replacing, removing or changing what you pay
  --size <small|large|ml|ml_xl>                 app set, app deploy: the instance size (ml and ml_xl are for apps that run ML models)
  --subdomain <label>                           app set: the app's address
  --repository <git url|none>                   app set: where the app's source lives (deploy reads package.json's "repository")
  --zero-downtime <on|off>                      app set: bring a new version up beside the old one on deploy
  --public <on|off>                             app set: let anyone open the app without signing in
  --name <name>                                 app configure, init: app name, skipping the prompt (init: defaults to the directory name)
  --port <port>                                 app configure, init: internal port, skipping the prompt (init: defaults to 3000)
  --force                                       init: overwrite files that already exist
  --state <state>                               jobs list: only jobs in this state
  --status <status>                             jobs list: only jobs with this status (active, "Awaiting input", Failed)
  --app <app>                                   jobs list: only jobs belonging to this app; secrets: the app to manage
  --page <n>                                    jobs list: which page, from 0
  --page-size <n>                               jobs list: jobs per page (default 100)
  --oldest                                      jobs list: oldest first instead of newest`);
};

const parse = () => {
    try {
        return parseArgs({
            args: process.argv.slice(2),
            options: {
                "help": { type: "boolean", short: "h" },
                "platform-url": { type: "string" },
                "tenant": { type: "string" },
                "environment": { type: "string" },
                "yes": { type: "boolean" },
                "size": { type: "string" },
                "subdomain": { type: "string" },
                "zero-downtime": { type: "string" },
                "public": { type: "string" },
                "repository": { type: "string" },
                "name": { type: "string" },
                "port": { type: "string" },
                "state": { type: "string" },
                "status": { type: "string" },
                "app": { type: "string" },
                "page": { type: "string" },
                "page-size": { type: "string" },
                "oldest": { type: "boolean" },
                "force": { type: "boolean" },
            },
            allowPositionals: true,
        });
    } catch {
        usage();
        process.exit(1);
    }
};

const {values, positionals} = parse();

const skew = versionSkewWarning();
if (skew) console.warn(yellow(`⚠ ${skew}`));

if (values.help) {
    usage();
    process.exit(0);
}

const [command, ...commandArgs] = positionals;
const flags = { platformUrl: values["platform-url"], tenant: values.tenant };

const clientFromConfig = async () => {
    if (!flags.platformUrl && values.environment) {
        const platformUrl = platformUrlForEnvironment(values.environment);
        return new PlatformClient(await CliConfig.resolve({ ...flags, platformUrl }));
    }
    return new PlatformClient(await CliConfig.resolve(flags));
};

const clientForDeploy = async () => {
    if (flags.platformUrl || values.environment || !process.stdout.isTTY) return clientFromConfig();

    const platformUrl = await choosePlatformUrl();
    let options = await CliConfig.resolve({ ...flags, platformUrl });

    // First-time deploy from an interactive terminal: authorize inline (the
    // browser handles sign-up and provisioning) and then carry straight on with
    // the deploy, so it is one seamless command rather than "now run login".
    if (!options.key) {
        await new LoginCommand().run({ ...flags, platformUrl });
        options = await CliConfig.resolve({ ...flags, platformUrl });
    }

    return new PlatformClient(options);
};

const configureCommand = () => new ConfigureCommand({
    name: values.name,
    port: values.port === undefined ? undefined : Number(values.port),
});

const fail = (message : string) : number => {
    console.error(red(message));
    return 1;
};

const onOff = (value : string | undefined, flag : string) : boolean | undefined => {
    if (value === undefined) return undefined;
    if (value === "on" || value === "off") return value === "on";
    throw new Error(`--${flag} takes on or off, not "${value}"`);
};

const settingsChange = () => {
    if (values.size !== undefined && ! isAppSize(values.size)) throw new Error(`--size takes small, large, ml or ml_xl, not "${values.size}"`);
    return {
        size: values.size,
        subdomain: values.subdomain,
        zeroDowntime: onOff(values["zero-downtime"], "zero-downtime"),
        public: onOff(values.public, "public"),
        repository: values.repository === undefined ? undefined : values.repository === "none" ? null : values.repository,
    };
};

const runAppCommand = async (args : Array<string>) : Promise<number> => {
    const [subcommand, appName] = args;

    switch (subcommand) {
        case "configure":
            return configureCommand().run(findAppRoot());
        case "deploy":
            if (values.size !== undefined && ! isAppSize(values.size)) return fail(`--size takes small, large, ml or ml_xl, not "${values.size}"`);
            return new DeployCommand(await clientForDeploy(), values.yes ?? false, configureCommand(), values.size).run(findAppRoot());
        case "update":
            return new DeployCommand(await clientForDeploy(), true, configureCommand()).run(findAppRoot());
        case "status":
            return new AppStatusCommand(await clientFromConfig()).run(await resolveAppName(appName));
        case "tail":
            return new AppTailCommand(await clientFromConfig()).run(await resolveAppName(appName));
        case "tear-down":
        case "teardown":
            return new AppTearDownCommand(await clientFromConfig(), values.yes ?? false)
                .run(await resolveAppName(appName));
        case "settings":
            return new AppSettingsCommand(await clientFromConfig()).show(await resolveAppName(appName));
        case "set":
            return new AppSettingsCommand(await clientFromConfig(), values.yes ?? false).set(await resolveAppName(appName), settingsChange());
        case "docs":
            if (args[1] !== "regenerate") return fail("usage: anbaric app docs regenerate [name]");
            return new RegenerateDocsCommand(await clientFromConfig()).run(await resolveAppName(args[2]));
        default:
            usage();
            return 1;
    }
};

const runJobCommand = async (args : Array<string>) : Promise<number> => {
    const [subcommand, jobId, ...rest] = args;

    switch (subcommand) {
        case "create":
            if (!jobId || !rest[0]) return fail("usage: anbaric jobs create <state-machine-id> <start-state> [key=value ...]");
            return new JobCreateCommand(await clientFromConfig()).run(jobId, rest[0], rest.slice(1));
        case "list":
            return new JobsCommand(await clientFromConfig()).run(jobId, {
                state: values.state,
                status: values.status,
                app: values.app,
                page: values.page === undefined ? undefined : Number(values.page),
                pageSize: values["page-size"] === undefined ? undefined : Number(values["page-size"]),
                oldest: values.oldest ?? false,
            });
        case "stats":
            return new JobStatsCommand(await clientFromConfig()).run();
        case "watch":
            if (!jobId) return fail("usage: anbaric jobs watch <job-id>");
            return new WatchCommand(await clientFromConfig()).run(jobId);
        case "kill":
            if (!jobId) return fail("usage: anbaric jobs kill <job-id>");
            return new JobKillCommand(await clientFromConfig()).run(jobId);
        case "kill-old":
            if (!jobId) return fail("usage: anbaric jobs kill-old <age>   e.g. 24h, 7d");
            return new JobKillOldCommand(await clientFromConfig(), values.yes ?? false).run(jobId);
        case "set-state":
            if (!jobId || !rest[0]) return fail("usage: anbaric jobs set-state <job-id> <state>");
            return new JobSetStateCommand(await clientFromConfig()).run(jobId, rest[0]);
        case "update":
            if (!jobId || rest.length === 0) return fail("usage: anbaric jobs update <job-id> <key=value ...>");
            return new JobUpdateCommand(await clientFromConfig()).run(jobId, rest);
        default:
            usage();
            return 1;
    }
};

const runSecretsCommand = async (args : Array<string>) : Promise<number> => {
    const [subcommand, name] = args;
    const secrets = async () => new SecretsCommand(await clientFromConfig());

    switch (subcommand) {
        case "list":
            return (await secrets()).list(await resolveAppName(values.app));
        case "set":
            if (!name) return fail("usage: anbaric secrets set <name>   (the value is prompted for, or piped on stdin)");
            return (await secrets()).set(await resolveAppName(values.app), name);
        case "delete":
        case "remove":
            if (!name) return fail("usage: anbaric secrets delete <name>");
            return (await secrets()).delete(await resolveAppName(values.app), name);
        default:
            usage();
            return 1;
    }
};

try {
    switch (command) {
        case "init":
            process.exit(await new InitCommand({
                name: values.name,
                port: values.port === undefined ? undefined : Number(values.port),
                force: values.force ?? false,
            }).run(commandArgs[0]));
        case "login":
            process.exit(await new LoginCommand().run(flags, values.environment));
        case "logout":
            process.exit(await new LogoutCommand().run());
        case "apps":
            process.exit(await new AppsCommand(await clientFromConfig()).run());
        case "app":
            process.exit(await runAppCommand(commandArgs));
        case "state-machines":
            process.exit(await new StateMachinesCommand(await clientFromConfig()).run());
        case "jobs":
            process.exit(await runJobCommand(commandArgs));
        case "secrets":
            process.exit(await runSecretsCommand(commandArgs));
        default:
            usage();
            process.exit(command ? 1 : 0);
    }
} catch (error) {
    console.error(red(`✗ ${error instanceof Error ? error.message : error}`));
    process.exit(1);
}
