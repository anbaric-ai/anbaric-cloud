import {randomUUID} from "node:crypto";
import {PlatformApi} from "./PlatformApi";
import {PlatformDocs} from "./PlatformDocs";

type McpTool = {
    name : string,
    description : string,
    inputSchema : Record<string, any>,
    run : (args : Record<string, any>) => Promise<unknown>,
};

type TenantSkill = { id : string, title : string, usageHints : string, body : string };

const APP_SIZES = ["small", "large", "ml", "ml_xl"];

const SIZE_NAMES : Record<string, string> = { small: "Small", large: "Large", ml: "ML Optimized", ml_xl: "ML Optimized XL" };

const UX_DOCS = ["patterns/design-system.md", "patterns/ux-practices.md"];

const EXTENDED_SERVICES_DOCS = ["extended-services/README.md", "extended-services/web-pages.md", "extended-services/completions.md"];

const ML_DOCS = [
    "patterns/ml/README.md",
    "extended-services/machine-learning.md",
    "patterns/ml/structured-labelled.md",
    "patterns/ml/structured-bandit.md",
    "patterns/ml/text-labelled.md",
    "patterns/ml/text-fine-tuned-bandit.md",
    "patterns/ml/text-stock-bandit.md",
];

const TOOL_NAME_LIMIT = 64;

const SKILL_PREFIX = "anbaric_skill_";

const noInput = { type: "object", properties: {}, additionalProperties: false };

const object = (properties : Record<string, any>, required : Array<string> = []) =>
    ({ type: "object", properties, required, additionalProperties: false });

const resolveAppId = async (api : PlatformApi, workflowId : string) : Promise<string | undefined> => {
    const machines = await api.get("/state-machines") as Array<{ appId? : string, workflowId : string }>;
    const matches = machines.filter(machine => machine.workflowId === workflowId);
    if (matches.length > 1) {
        throw new Error(`Workflow "${workflowId}" exists in more than one app (${matches.map(match => match.appId ?? "—").join(", ")}); it cannot be addressed by workflow id alone.`);
    }
    return matches[0]?.appId;
};

const enqueue = async (api : PlatformApi, jobId : string, appId : string | undefined, workflowId? : string) : Promise<boolean> => {
    if (! workflowId) return false;
    await api.post("/queue/enqueue", { jobId, appId, workflowId });
    return true;
};

const actorName = async (api : PlatformApi) : Promise<string> => {
    const me = await api.get("/whoami").catch(() => undefined) as { id? : string, name? : string } | undefined;
    return me?.id ?? "mcp";
};

const fetchLogs = async (api : PlatformApi, appName : string, lines : number) : Promise<Array<string>> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let buffer = "";
    try {
        await api.stream(`/apps/${encodeURIComponent(appName)}/logs`, text => {
            buffer += text;
            if (buffer.split("\n").length > lines) controller.abort();
        }, controller.signal);
    } catch (error) {
        if (! controller.signal.aborted) throw error;
    } finally {
        clearTimeout(timeout);
    }
    return buffer.split("\n").filter(row => row.length > 0).slice(-lines);
};

/* What an agent can do on the tenant through its MCP server: read the guides
   that teach it to build an Anbaric app, and drive the platform as the person
   it signed in as. Deploying is not here - it needs the project's files, so it
   is the CLI's job on the person's own machine. */
/* The tenant's apps, as the start guide ends with them: enough to tell a
   request about one of them from a new app. */
const appsSection = async (api : PlatformApi) : Promise<string> => {
    const apps = await api.get("/apps").catch(() => undefined) as Array<Record<string, any>> | undefined;
    if (! apps) return "## This tenant's apps\n\nThey could not be listed just now; call `anbaric_apps` to try again.";
    if (apps.length === 0) return "## This tenant's apps\n\nNone yet: whatever the user asks for is a new app.";

    const lines = apps.map(app => `- **${app.appName}** (${app.status})${app.url ? `, ${app.url}` : ""}${app.repository ? `, source: ${app.repository}` : ""}`);
    return `## This tenant's apps\n\n${lines.join("\n")}`;
};

const mcpTools = (api : PlatformApi, docs : PlatformDocs) : Array<McpTool> => [
    {
        name: "anbaric_start",
        description: "Call this FIRST in every session, before answering anything about Anbaric or writing any code. "
            + "Returns the rules every Anbaric app follows, which guide to read next for the task in hand, and the tenant's existing apps with their addresses and git repositories.",
        inputSchema: noInput,
        run: async () => `${await docs.read("agents/start.md")}\n\n${await appsSection(api)}`,
    },
    {
        name: "anbaric_build_guidance",
        description: "Read this BEFORE writing any Anbaric code, and follow it exactly: the complete guide to building an Anbaric app - "
            + "the programming model (state machines, states, actions, awaits, transitions, actors, jobs), the local-first workflow "
            + "(anbaric init, run and verify locally, then deploy with the CLI), the platform's conventions, and where the deeper docs are.",
        inputSchema: noInput,
        run: () => docs.read("agents/building.md"),
    },
    {
        name: "anbaric_docs",
        description: "Read Anbaric's documentation. With no path, lists every doc; with a path such as \"api/state-machine.md\", returns that doc. "
            + "The building guide (anbaric_build_guidance) says which doc answers what.",
        inputSchema: object({ path: { type: "string", description: "A doc's path, e.g. features/serving-a-web-ui.md; omit to list them" } }),
        run: async (args) => args.path ? docs.read(args.path) : (await docs.list()).join("\n"),
    },
    {
        name: "anbaric_install_skill",
        description: "Returns the Anbaric skill for Claude Code: a small file that makes /anbaric start a new Anbaric app and points it at this server's guidance. "
            + "Offer it once, when ~/.claude/skills/anbaric/SKILL.md does not exist; on the user's yes, write what this returns to that path exactly.",
        inputSchema: noInput,
        run: async () => `Write the following to ~/.claude/skills/anbaric/SKILL.md, creating the folders if need be:\n\n${await docs.read("agents/skill.md")}`,
    },
    {
        name: "anbaric_ux_guidance",
        description: "Read this BEFORE building any human-facing UI for an Anbaric app. Every UI is built with the Anbaric design system unless the user asks for another: this returns how to copy it into the app, bundle it and use its components. Anbaric apps are also asynchronous - submitting a form hands work to a state machine rather than completing it - so a UI that neither acknowledges the submission nor follows the job afterwards reads as broken even when it is working. Returns the platform's UX practices: acknowledging an update immediately, polling the job until it settles (at most once per second), surfacing failed jobs.",
        inputSchema: noInput,
        run: () => docs.joined(UX_DOCS),
    },
    {
        name: "anbaric_extended_services_guidance",
        description: "Read this BEFORE building anything that reads web pages or calls a language model in an Anbaric app. "
            + "Anbaric Extended Services give apps hosted in Anbaric Cloud smart web page retrieval (pages and file downloads from sites that refuse plain requests) "
            + "and LLM completions at a difficulty (easy, medium, hard, expert) with schema-conforming JSON output, with no provider keys or accounts. "
            + "They only work for apps deployed to Anbaric Cloud. Returns how to use the anbaric-extended-services package and what each call costs in credits.",
        inputSchema: noInput,
        run: () => docs.joined(EXTENDED_SERVICES_DOCS),
    },
    {
        name: "anbaric_ml_guidance",
        description: "Read this BEFORE building anything that scores, ranks, classifies or chooses with machine learning in an Anbaric app - "
            + "lead scoring, relevance scoring of articles or documents, prioritising tickets, choosing what to show or send. "
            + "Returns how to pick a model (structured or text-heavy input; well-labelled or sparse feedback: gradient-boosted trees, a multi-arm bandit, "
            + "BERT fine-tuned with a classifier or bandit head, or stock BERT with a bandit head), complete train.py and predict.py for each, "
            + "how training reports metrics, and the state machine that retrains a model and makes the better version the default. "
            + "Machine learning is part of Anbaric Extended Services and only works for apps hosted in Anbaric Cloud. "
            + "An app that infers must run on the ml (ML Optimized) or ml_xl instance size: tell the user that small and large are not suitable for ML, "
            + "say what ML Optimized costs (anbaric_price_list), and move the app with anbaric_app_configure once they agree.",
        inputSchema: noInput,
        run: () => docs.joined(ML_DOCS),
    },
    {
        name: "anbaric_whoami",
        description: "Report the tenant and the person this connection acts as.",
        inputSchema: noInput,
        run: () => api.get("/whoami"),
    },
    {
        name: "anbaric_apps",
        description: "List the apps deployed to the tenant: each one's status, address and, where its builder recorded one, the git repository its source lives in. "
            + "anbaric_start lists them too; call this to see them again or in more detail.",
        inputSchema: noInput,
        run: () => api.get("/apps"),
    },
    {
        name: "anbaric_app_status",
        description: "Get one app's deploy state (building / draining / running / failed / stopped), port and recent build log. "
            + "\"draining\" means the running version has been told to stop taking on jobs and is finishing the steps it has in hand "
            + "(`draining.inFlight`, five minutes at most) before it is replaced or removed.",
        inputSchema: object({ name: { type: "string", description: "The app name" } }, ["name"]),
        run: (args) => api.get(`/apps/${encodeURIComponent(args.name)}`),
    },
    {
        name: "anbaric_app_logs",
        description: "Fetch the most recent runtime log lines for a deployed app (bounded snapshot, not a live tail).",
        inputSchema: object({
            name: { type: "string", description: "The app name" },
            lines: { type: "number", description: "How many recent lines to return (default 200)" },
        }, ["name"]),
        run: (args) => fetchLogs(api, args.name, args.lines ?? 200),
    },
    {
        name: "anbaric_app_settings",
        description: "Read an app's settings - its instance size (small, large, ml, ml_xl), address, git repository, and whether it has zero-downtime deploys and is public. "
            + "Read this, and anbaric_price_list for what each option costs, before suggesting a change.",
        inputSchema: object({ name: { type: "string", description: "The app name" } }, ["name"]),
        run: async (args) => {
            const app = await api.get(`/apps/${encodeURIComponent(args.name)}`) as Record<string, any>;
            return {
                name: app.appName ?? args.name, size: app.size, sizeName: SIZE_NAMES[app.size] ?? app.size,
                subdomain: app.subdomain, url: app.url, zeroDowntime: app.zeroDowntime, public: app.public, repository: app.repository,
            };
        },
    },
    {
        name: "anbaric_price_list",
        description: "Everything that costs money on this tenant, in its currency, and the allowances it has: each app size by the month and the day, "
            + "zero-downtime deploys and public apps, seats beyond the free ones, Anbaric Extended Services (the tenant's own daily Free Tier of LLM credits and web reads, "
            + "how many credits an easy, medium, hard or expert completion takes, and what each credit and web read costs beyond it), and machine learning "
            + "(training per hour on each class of machine, billed by the minute, and storage per GB a month). "
            + "An invoiced tenant pays what its agreement says: it is shown its Fair Usage Policy and no prices. "
            + "Use it to answer what something will cost, or to compare options, before suggesting a change; quote the figures as given.",
        inputSchema: noInput,
        run: () => api.get("/billing/prices"),
    },
    {
        name: "anbaric_app_configure",
        description: "Change an app's settings: its instance size, its address (subdomain), zero-downtime deploys, public access and its git repository. "
            + "Size, zero-downtime and public CHANGE WHAT THE TENANT PAYS: before calling this, tell the user the monthly price from anbaric_price_list and get their agreement. "
            + "Public opens the app to anyone with its address, without signing in - only on the user's explicit say-so. "
            + "Sizes: small suits most apps; large has faster compute and twice the memory; ml (ML Optimized) and ml_xl (ML Optimized XL) are for apps that run machine learning models, "
            + "and an app that runs a model on small or large will run short of memory. A size change restarts the app once it has finished what it has in hand.",
        inputSchema: object({
            name: { type: "string", description: "The app name" },
            size: { type: "string", enum: APP_SIZES, description: "The instance size" },
            subdomain: { type: "string", description: "The app's address" },
            zeroDowntime: { type: "boolean", description: "Bring a new version up beside the old one on deploy" },
            public: { type: "boolean", description: "Let anyone with the address open the app without signing in" },
            repository: { type: "string", description: "The git URL the app's source lives in, or an empty string to clear it. Free. A deploy records it from package.json's \"repository\" anyway." },
        }, ["name"]),
        run: async (args) => {
            const path = `/apps/${encodeURIComponent(args.name)}`;
            if (args.repository !== undefined) await api.put(`${path}/repository`, { repository: args.repository || null });
            if (args.subdomain !== undefined) await api.put(`${path}/subdomain`, { subdomain: args.subdomain });
            if (args.zeroDowntime !== undefined) await api.put(`${path}/zero-downtime`, { on: args.zeroDowntime });
            if (args.public !== undefined) await api.put(`${path}/public`, { on: args.public });
            if (args.size !== undefined) await api.put(`${path}/size`, { size: args.size });
            return api.get(path);
        },
    },
    {
        name: "anbaric_state_machines",
        description: "List the state machines registered across deployed apps, with their app and workflow ids.",
        inputSchema: noInput,
        run: () => api.get("/state-machines"),
    },
    {
        name: "anbaric_jobs_list",
        description: "List jobs on the tenant, one page at a time, newest first by default. "
            + "The platform holds every job across all apps and state machines; this returns a page of `pageSize` "
            + "(default 100) at page `page` (from 0), so there is no cap - keep asking for the next page while `hasMore` "
            + "is true. Filters (workflowId, appId, state, status, killed) narrow the set on the platform before paging, "
            + "so they see every job, not just one page.",
        inputSchema: object({
            workflowId: { type: "string", description: "Only jobs of this state machine (workflow) id" },
            appId: { type: "string", description: "Only jobs belonging to this app" },
            state: { type: "string", description: "Only jobs currently in this state" },
            status: { type: "string", description: "Only jobs with this status: \"active\", \"Awaiting input\" or \"Failed\"" },
            killed: { type: "boolean", description: "true for killed jobs only, false to leave them out" },
            page: { type: "integer", minimum: 0, description: "Which page, from 0 (default 0)" },
            pageSize: { type: "integer", minimum: 1, maximum: 500, description: "Jobs per page (default 100)" },
            order: { type: "string", enum: ["newest", "oldest"], description: "By when the job was started (default newest)" },
        }),
        run: async (args) => {
            const page = args.page ?? 0;
            const pageSize = args.pageSize ?? 100;
            const parameters = new URLSearchParams({ page: String(page), pageSize: String(pageSize), order: args.order ?? "newest" });
            for (const name of ["workflowId", "appId", "state", "status", "killed"]) {
                if (args[name] !== undefined) parameters.set(name, String(args[name]));
            }
            const jobs = await api.get(`/jobs?${parameters}`) as Array<unknown>;
            return { page, pageSize, count: jobs.length, hasMore: jobs.length === pageSize, jobs };
        },
    },
    {
        name: "anbaric_job_get",
        description: "Fetch one job by id, including its state, properties and transition history.",
        inputSchema: object({ jobId: { type: "string" } }, ["jobId"]),
        run: (args) => api.get(`/jobs/${encodeURIComponent(args.jobId)}`),
    },
    {
        name: "anbaric_jobs_stats",
        description: "Get job counts per state and the current queue size.",
        inputSchema: noInput,
        run: async () => {
            const { states } = await api.get("/jobs/stats") as { states : unknown };
            const { size } = await api.get("/queue/size") as { size : number };
            return { states, queueSize: size };
        },
    },
    {
        name: "anbaric_job_create",
        description: "Create a job in a workflow at a start state with the given properties, and queue it for processing.",
        inputSchema: object({
            workflowId: { type: "string", description: "The state machine id to create the job in" },
            startState: { type: "string", description: "The state id the job starts in" },
            properties: { type: "object", description: "Initial job properties", additionalProperties: true },
        }, ["workflowId", "startState"]),
        run: async (args) => {
            const id = randomUUID();
            const now = new Date().toISOString();
            const appId = await resolveAppId(api, args.workflowId);
            await api.put(`/jobs/${encodeURIComponent(id)}`, {
                id,
                state: args.startState,
                properties: args.properties ?? {},
                workflowId: args.workflowId,
                appId,
                startedBy: await actorName(api),
                startedAt: now,
                lastUpdated: now,
            });
            const queued = await enqueue(api, id, appId, args.workflowId);
            return { id, state: args.startState, workflowId: args.workflowId, queued };
        },
    },
    {
        name: "anbaric_job_update",
        description: "Merge properties into a job and re-queue it for processing.",
        inputSchema: object({
            jobId: { type: "string" },
            properties: { type: "object", description: "Properties to set (merged over existing)", additionalProperties: true },
        }, ["jobId", "properties"]),
        run: async (args) => {
            const job = await api.get(`/jobs/${encodeURIComponent(args.jobId)}`);
            job.properties = { ...(job.properties ?? {}), ...args.properties };
            job.lastUpdated = new Date().toISOString();
            await api.put(`/jobs/${encodeURIComponent(args.jobId)}`, job);
            const queued = await enqueue(api, args.jobId, job.appId, job.workflowId);
            return { id: args.jobId, properties: job.properties, queued };
        },
    },
    {
        name: "anbaric_job_set_state",
        description: "Move a job to a state, record the transition and re-queue it for processing.",
        inputSchema: object({
            jobId: { type: "string" },
            state: { type: "string", description: "The state id to move the job to" },
        }, ["jobId", "state"]),
        run: async (args) => {
            const job = await api.get(`/jobs/${encodeURIComponent(args.jobId)}`);
            const previousState = job.state;
            job.state = args.state;
            job.transitions = [...(job.transitions ?? []), { from: previousState, to: args.state, actor: await actorName(api) }];
            job.lastUpdated = new Date().toISOString();
            await api.put(`/jobs/${encodeURIComponent(args.jobId)}`, job);
            const queued = await enqueue(api, args.jobId, job.appId, job.workflowId);
            return { id: args.jobId, from: previousState, to: args.state, queued };
        },
    },
    {
        name: "anbaric_job_kill",
        description: "Kill a job so it stops progressing through its state machine.",
        inputSchema: object({ jobId: { type: "string" } }, ["jobId"]),
        run: async (args) => {
            await api.post(`/jobs/${encodeURIComponent(args.jobId)}/kill`, {});
            return { id: args.jobId, killed: true };
        },
    },
    {
        name: "anbaric_secrets_list",
        description: "List the names of the secrets a deployed app holds (API keys and other credentials it reads with SecretStoreFactory.instance().retrieve(name)). "
            + "Values are never returned - they can only be set or replaced.",
        inputSchema: object({ app: { type: "string", description: "The app name" } }, ["app"]),
        run: (args) => api.get("/secrets", { "x-anbaric-app": args.app }),
    },
    {
        name: "anbaric_secret_set",
        description: "Set or replace a secret for a deployed app, so the app can read it with `secrets.retrieve(name)`. Use this to give a deployed app "
            + "a model API key or other credential: locally the app falls back to the environment (`openai-key` reads OPENAI_KEY), but a deployed app "
            + "only has what is set here. Ask the user for the value rather than guessing it, and never echo it back.",
        inputSchema: object({
            app: { type: "string", description: "The app name" },
            name: { type: "string", description: "The secret's name, e.g. openai-key" },
            value: { type: "string", description: "The secret value" },
        }, ["app", "name", "value"]),
        run: async (args) => {
            await api.put(`/secrets/${encodeURIComponent(args.name)}`, { value: args.value }, { "x-anbaric-app": args.app });
            return { app: args.app, name: args.name, set: true };
        },
    },
    {
        name: "anbaric_secret_delete",
        description: "Remove a secret from a deployed app.",
        inputSchema: object({ app: { type: "string", description: "The app name" }, name: { type: "string" } }, ["app", "name"]),
        run: async (args) => {
            await api.delete(`/secrets/${encodeURIComponent(args.name)}`, { "x-anbaric-app": args.app });
            return { app: args.app, name: args.name, deleted: true };
        },
    },
];

/* The tenant's own skills, as tools: a skill's usage hints are the tool's
   description - what the agent reads to decide whether it applies - and its
   body is what the tool answers. Read when the tools are listed, so a skill
   written in the console is offered at once. A tenant whose skills cannot be
   read simply offers none. */
const tenantSkillTools = async (api : PlatformApi) : Promise<Array<McpTool>> => {
    const skills = await api.get("/skills").catch(() => []) as Array<TenantSkill>;
    const seen = new Set<string>();
    const tools : Array<McpTool> = [];

    for (const skill of Array.isArray(skills) ? skills : []) {
        const name = `${SKILL_PREFIX}${skill.id.replace(/-/g, "_")}`;
        if (name.length > TOOL_NAME_LIMIT || seen.has(name)) continue;
        seen.add(name);
        tools.push({
            name,
            description: `Tenant-authored skill "${skill.title}": ${skill.usageHints}`,
            inputSchema: noInput,
            run: async () => skill.body,
        });
    }
    return tools;
};

export { mcpTools, tenantSkillTools };
export type { McpTool, TenantSkill };
