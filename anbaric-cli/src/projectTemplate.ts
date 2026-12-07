type ProjectSettings = {
    name : string,
    port : number,
    anbaricVersion : string,
};

const DEFAULT_PROJECT_PORT = 3000;

const asJson = (value : object) : string => JSON.stringify(value, null, 2) + "\n";

const appConfig = (settings : ProjectSettings) : string => asJson({
    name: settings.name,
    internalPort: settings.port,
});

const packageManifest = (settings : ProjectSettings) : string => asJson({
    name: settings.name,
    version: "0.1.0",
    description: "An Anbaric app",
    type: "module",
    main: "src/main.ts",
    scripts: {
        start: "tsx src/main.ts",
        dev: "tsx watch src/main.ts",
    },
    dependencies: {
        anbaric: `^${settings.anbaricVersion}`,
    },
    devDependencies: {
        "@types/node": "^22.0.0",
        tsx: "^4.19.0",
        typescript: "^5.6.0",
    },
});

const typescriptConfig = () : string => asJson({
    compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
        noEmit: true,
    },
    include: ["src"],
});

const mainSource = (settings : ProjectSettings) : string => `import {createServer, IncomingMessage, ServerResponse} from "node:http";
import {Code, JobPersistenceFactory, QueueFactory, serializeJob} from "anbaric";
import {itemsMachine} from "./machine.js";

// Construct the stores once and wire the machine(s). Locally these are
// in-memory; deployed, the platform swaps them for cloud-backed ones.
const persistence = JobPersistenceFactory.instance();
const queue = QueueFactory.instance();
const items = itemsMachine(persistence, queue);
const appActor = new Code("app");

const readJson = (request : IncomingMessage) : Promise<any> =>
    new Promise((resolve, reject) => {
        const chunks : Array<Buffer> = [];
        request.on("data", (chunk) => chunks.push(chunk));
        request.on("error", reject);
        request.on("end", () => {
            try { resolve(JSON.parse(Buffer.concat(chunks).toString() || "{}")); }
            catch (error) { reject(error); }
        });
    });

const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
        response.writeHead(500, {"content-type": "application/json"});
        response.end(JSON.stringify({error: error instanceof Error ? error.message : "Internal error"}));
    });
});

// TODO: replace these routes with your app's. This scaffold starts and lists jobs.
const handle = async (request : IncomingMessage, response : ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://localhost");

    if (request.method === "POST" && url.pathname === "/items") {
        const body = await readJson(request);
        const job = await items.startJob(new Map(Object.entries(body)));
        response.writeHead(201, {"content-type": "application/json"});
        return response.end(JSON.stringify(serializeJob(job)));
    }

    if (request.method === "GET" && url.pathname === "/items") {
        const jobs = (await persistence.list(appActor)).map(serializeJob);
        response.writeHead(200, {"content-type": "application/json"});
        return response.end(JSON.stringify(jobs));
    }

    response.writeHead(200, {"content-type": "text/plain"}).end("ok");
};

const port = Number(process.env.PORT ?? ${settings.port});
server.listen(port, () => console.log(\`app listening on \${port}\`));
`;

const machineSource = () : string => `import {Action, Code, JobPersistence, PropertyDefinition, Queue, State, StateMachine, Transition} from "anbaric";

// TODO: model YOUR domain. Rename "items" and define the real lifecycle as
// states + transitions; give every property a definition with validation.

const title = new PropertyDefinition("title");
title.required = true;
title.validation = (value) => typeof value === "string" && value.length > 0;

const processed = new PropertyDefinition("processed");
processed.validation = (value) => typeof value === "boolean";

const processItem = new Action("Process the item", new Code("processor"),
    "Does the work for a newly created item");
processItem.run = async (job) => {
    // TODO: the real work, reading from job.properties
    return new Map([["processed", true]]);
};

export const itemsMachine = (persistence : JobPersistence, queue : Queue) => new StateMachine(
    "items",
    [
        new State("new", [processItem], [new Transition("done", async (job) => await job.properties.get("processed") === true)]),
        new State("done"),
    ],
    "new",
    [title, processed],
    persistence,
    queue,
);
`;

/* The files of a new Anbaric app, keyed by their path relative to the project
   directory. Embedded rather than read from disk because the CLI ships as a
   single bundled file. */
const projectTemplate = (settings : ProjectSettings) : Map<string, string> => new Map([
    [".anbaric/app-config.json", appConfig(settings)],
    ["package.json", packageManifest(settings)],
    ["tsconfig.json", typescriptConfig()],
    ["src/main.ts", mainSource(settings)],
    ["src/machine.ts", machineSource()],
]);

export { projectTemplate, DEFAULT_PROJECT_PORT };
export type { ProjectSettings };
