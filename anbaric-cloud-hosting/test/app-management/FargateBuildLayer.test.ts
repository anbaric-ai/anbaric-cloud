import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {spawn} from "node:child_process";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ExtendedServicesAppKeys} from "../../src/app-management/ExtendedServicesAppKeys";
import {AwsClients, FargateBuildLayer} from "../../src/app-management/FargateBuildLayer";

const APP_PORT = 4000;
const CONSUMER_PORT_BASE = 8950;

const FARGATE_OPTIONS = {
    awsRegion: "eu-west-3",
    cluster: "anbaric-test",
    subnets: ["subnet-1", "subnet-2"],
    appSecurityGroup: "sg-apps",
    namespaceId: "ns-1",
    namespaceName: "anbaric-test.local",
    appsRepositoryUrl: "123.dkr.ecr.eu-west-3.amazonaws.com/anbaric-test-apps",
    buildBucket: "anbaric-test-builds",
    buildProject: "anbaric-test-app-build",
    baseImage: "123.dkr.ecr.eu-west-3.amazonaws.com/anbaric-test-platform:latest",
    appExecutionRoleArn: "arn:role/app-execution",
    appsLogGroup: "/anbaric/test/apps",
    appsLogGroupArn: "arn:aws:logs:eu-west-3:123:log-group:/anbaric/test/apps",
    platformUrl: "http://platform.anbaric-test.local:8788",
};

const writeFixtureApp = async (dir : string) : Promise<void> => {
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "package.json"), JSON.stringify({
        name: "fixture-app",
        type: "module",
        main: "src/main.ts",
        dependencies: { "anbaric-tsapi": "*" },
    }));
    await writeFile(join(dir, "src", "main.ts"), "export {};");
};

const packFixture = async (dir : string) : Promise<Buffer> => {
    const tarballPath = join(dir, "..", "fixture.tar.gz");
    await new Promise<void>((resolve, reject) => {
        const tar = spawn("tar", ["-czf", tarballPath, "-C", dir, "."]);
        tar.on("exit", code => code === 0 ? resolve() : reject(new Error(`tar exited with ${code}`)));
        tar.on("error", reject);
    });
    return readFile(tarballPath);
};

describe("FargateBuildLayer", () => {

    let workDir : string;
    let buildLayer : FargateBuildLayer;
    let sent : Record<string, Array<any>>;
    let buildStatuses : Array<string>;
    let existingEcsService : boolean;
    let serviceDeployments : Array<any>;
    let existingDiscoveryService : boolean;
    let liveTailMessages : Array<string>;

    const record = (client : string, command : any) => {
        (sent[client] ??= []).push(command);
    };

    const clients = () : AwsClients => ({
        s3: { send: async (command) => { record("s3", command); return {}; } },
        codeBuild: {
            send: async (command) => {
                record("codeBuild", command);
                if (command.constructor.name === "StartBuildCommand") return { build: { id: "build-1" } };
                return { builds: [{ buildStatus: buildStatuses.shift() ?? "SUCCEEDED", currentPhase: "BUILD" }] };
            },
        },
        ecs: {
            send: async (command) => {
                record("ecs", command);
                if (command.constructor.name === "RegisterTaskDefinitionCommand") {
                    return { taskDefinition: { taskDefinitionArn: "arn:task-def/1" } };
                }
                if (command.constructor.name === "DescribeServicesCommand") {
                    return { services: existingEcsService ? [{ status: "ACTIVE", deployments: serviceDeployments }] : [] };
                }
                return {};
            },
        },
        serviceDiscovery: {
            send: async (command) => {
                record("serviceDiscovery", command);
                if (command.constructor.name === "ListServicesCommand") {
                    return { Services: existingDiscoveryService ? [{ Name: "crm", Arn: "arn:discovery/existing" }] : [] };
                }
                return { Service: { Arn: "arn:discovery/created" } };
            },
        },
        cloudWatchLogs: {
            send: async (command) => {
                record("cloudWatchLogs", command);
                return {
                    responseStream: (async function* () {
                        yield { sessionUpdate: { sessionResults: liveTailMessages.map(message => ({ message })) } };
                    })(),
                };
            },
        },
    });

    beforeEach(async () => {
        workDir = await mkdtemp(join(tmpdir(), "anbaric-fargate-"));
        await mkdir(join(workDir, "apps"), { recursive: true });
        sent = {};
        buildStatuses = [];
        existingEcsService = false;
        serviceDeployments = [{ status: "PRIMARY", rolloutState: "COMPLETED", runningCount: 1 }];
        existingDiscoveryService = false;
        liveTailMessages = [];
        buildLayer = new FargateBuildLayer(
            join(workDir, "apps"),
            FARGATE_OPTIONS,
            CONSUMER_PORT_BASE,
            clients(),
            async () => true,
            1,
        );
    });

    afterEach(async () => {
        await rm(workDir, { recursive: true, force: true });
    });

    const deployFixture = async (options : { zeroDowntime? : boolean } = {}) => {
        const fixtureDir = join(workDir, "fixture");
        await writeFixtureApp(fixtureDir);
        buildLayer.deploy("crm", APP_PORT, await packFixture(fixtureDir), options);
        await vi.waitFor(() => {
            const status = buildLayer.status("crm");
            expect(["running", "failed"]).toContain(status?.status);
        });
        return buildLayer.status("crm")!;
    };

    it("names app hosts through the cloud map namespace", async () => {
        const status = await deployFixture();

        expect(status.appHost).toBe("crm.anbaric-test.local");
    });

    it("uploads the build context and bakes the image with codebuild", async () => {
        await deployFixture();

        const upload = sent.s3[0].input;
        expect(upload.Bucket).toBe("anbaric-test-builds");
        expect(upload.Key).toBe("builds/crm.tar.gz");
        expect(upload.Body.length).toBeGreaterThan(0);

        const build = sent.codeBuild[0].input;
        expect(build.projectName).toBe("anbaric-test-app-build");
        expect(build.environmentVariablesOverride).toEqual([
            { name: "TARBALL_S3_URI", value: "s3://anbaric-test-builds/builds/crm.tar.gz" },
            { name: "IMAGE_URI", value: "123.dkr.ecr.eu-west-3.amazonaws.com/anbaric-test-apps:crm" },
            { name: "REPOSITORY_HOST", value: "123.dkr.ecr.eu-west-3.amazonaws.com" },
        ]);
    });

    it("registers a task definition wired to the platform", async () => {
        await deployFixture();

        const registered = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input;
        expect(registered.family).toBe("anbaric-app-crm");
        expect(registered.executionRoleArn).toBe("arn:role/app-execution");
        const container = registered.containerDefinitions[0];
        expect(container.image).toBe("123.dkr.ecr.eu-west-3.amazonaws.com/anbaric-test-apps:crm");
        expect(container.environment).toContainEqual({ name: "ANBARIC_CLOUD_URL", value: "http://platform.anbaric-test.local:8788" });
        expect(container.environment).toContainEqual({ name: "PORT", value: String(APP_PORT) });
        expect(container.environment).toContainEqual({ name: "ANBARIC_APP_ID", value: "crm" });
        expect(container.environment).toContainEqual({ name: "ANBARIC_CONSUMER_URL", value: `http://crm.anbaric-test.local:${CONSUMER_PORT_BASE}` });
    });

    it("gives an app its tenant, the Extended Services address and its own key", async () => {
        const extendedServices = new ExtendedServicesAppKeys("http://extended-services.anbaric-prod-eu.internal:8790", "acme", "k1.tenant-key");
        buildLayer = new FargateBuildLayer(join(workDir, "apps"), { ...FARGATE_OPTIONS, extendedServices },
            CONSUMER_PORT_BASE, clients(), async () => true, 1);

        await deployFixture();

        const container = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input.containerDefinitions[0];
        expect(container.environment).toContainEqual({ name: "ANBARIC_EXTENDED_SERVICES_URL", value: "http://extended-services.anbaric-prod-eu.internal:8790" });
        expect(container.environment).toContainEqual({ name: "ANBARIC_TENANT", value: "acme" });
        expect(container.environment).toContainEqual({ name: "ANBARIC_EXTENDED_SERVICES_KEY", value: extendedServices.keyFor("crm") });
    });

    it("gives an app nothing for Extended Services where there are none", async () => {
        await deployFixture();

        const container = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input.containerDefinitions[0];
        expect(container.environment.map((variable : any) => variable.name)).not.toContain("ANBARIC_EXTENDED_SERVICES_URL");
        expect(container.environment.map((variable : any) => variable.name)).not.toContain("ANBARIC_EXTENDED_SERVICES_KEY");
    });

    it("starts every app small", async () => {
        const status = await deployFixture();

        const registered = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input;
        expect(status.size).toBe("small");
        expect(registered).toMatchObject({ cpu: "256", memory: "1024" });
    });

    // The image is already baked; a resize is a new task shape and a roll.
    it("resizes a running app by registering a larger task and rolling the service", async () => {
        await deployFixture();
        existingEcsService = true;

        const resized = await buildLayer.resize("crm", "large");

        expect(resized?.size).toBe("large");
        const registrations = sent.ecs.filter(command => command.constructor.name === "RegisterTaskDefinitionCommand");
        expect(registrations.at(-1).input).toMatchObject({ cpu: "512", memory: "2048" });
        expect(registrations.at(-1).input.containerDefinitions[0].image).toBe("123.dkr.ecr.eu-west-3.amazonaws.com/anbaric-test-apps:crm");
        expect(sent.ecs.some(command => command.constructor.name === "UpdateServiceCommand")).toBe(true);
        expect(sent.codeBuild).toHaveLength(2);
    });

    it("gives the ML sizes their compute, memory and the disk Python and weights need", async () => {
        await deployFixture();
        existingEcsService = true;

        expect((await buildLayer.resize("crm", "ml"))?.size).toBe("ml");
        expect(sent.ecs.filter(command => command.constructor.name === "RegisterTaskDefinitionCommand").at(-1).input)
            .toMatchObject({ cpu: "1024", memory: "4096", ephemeralStorage: { sizeInGiB: 30 } });

        expect((await buildLayer.resize("crm", "ml_xl"))?.size).toBe("ml_xl");
        expect(sent.ecs.filter(command => command.constructor.name === "RegisterTaskDefinitionCommand").at(-1).input)
            .toMatchObject({ cpu: "4096", memory: "16384", ephemeralStorage: { sizeInGiB: 60 } });
    });

    /* With zero-downtime deploys the drained old version is not stopped first:
       the service is rolled onto the new task definition and the deploy is
       live when ECS says the roll is complete, not when the app's name answers. */
    it("rolls the service in place for a zero-downtime redeploy, leaving the old version up until then", async () => {
        await deployFixture();
        existingEcsService = true;
        sent = {};

        const status = await deployFixture({ zeroDowntime: true });

        expect(status.status).toBe("running");
        expect(sent.ecs.some(command => command.constructor.name === "UpdateServiceCommand")).toBe(true);
        expect(sent.ecs.some(command => command.constructor.name === "CreateServiceCommand")).toBe(false);
        expect(sent.ecs.some(command => command.constructor.name === "DescribeServicesCommand")).toBe(true);
        expect(status.log.at(-1)).toContain("rolled over");
    });

    it("reports a zero-downtime redeploy as serving while it builds, and an ordinary one as not", async () => {
        await deployFixture();
        existingEcsService = true;
        const fixtureDir = join(workDir, "fixture");

        buildLayer.deploy("crm", APP_PORT, await packFixture(fixtureDir), { zeroDowntime: true });
        expect(buildLayer.status("crm")).toMatchObject({ status: "building", serving: true });
        await vi.waitFor(() => expect(buildLayer.status("crm")?.status).toBe("running"));

        buildLayer.deploy("crm", APP_PORT, await packFixture(fixtureDir));
        expect(buildLayer.status("crm")).toMatchObject({ status: "building", serving: false });
        await vi.waitFor(() => expect(["running", "failed"]).toContain(buildLayer.status("crm")?.status));
    });

    /* ECS retires the old task once the new one is healthy, and without a
       health check that is the moment the container starts, before the app
       in it listens - so the check is what makes the roll zero-downtime. */
    it("gives a zero-downtime task a health check on the admin port, and an ordinary one none", async () => {
        await deployFixture({ zeroDowntime: true });
        const checked = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input;
        expect(checked.containerDefinitions[0].healthCheck).toMatchObject({ interval: 10, retries: 3, startPeriod: 300 });
        expect(checked.containerDefinitions[0].healthCheck.command[1]).toContain("connect(8791");

        sent = {};
        await deployFixture();
        const plain = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input;
        expect(plain.containerDefinitions[0].healthCheck).toBeUndefined();
    });

    it("waits for the app's name to answer, not for ECS, when zero-downtime is off", async () => {
        await deployFixture();
        existingEcsService = true;
        sent = {};

        const status = await deployFixture();

        expect(status.status).toBe("running");
        expect(sent.ecs.some(command => command.constructor.name === "UpdateServiceCommand")).toBe(true);
        expect(status.log.at(-1)).toContain("admin port");
    });

    /* Cost is per task, so the tags have to reach the tasks: they go on the
       task definition and the service, and both are told to pass them on. */
    it("tags the task definition and service, and has the tags propagate to tasks", async () => {
        buildLayer = new FargateBuildLayer(join(workDir, "apps"), { ...FARGATE_OPTIONS, tags: { Project: "anbaric-cloud-staging", "anbaric:tenant": "acme" } },
            CONSUMER_PORT_BASE, clients(), async () => true, 1);

        await deployFixture();

        const registered = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input;
        expect(registered.tags).toEqual([{ key: "Project", value: "anbaric-cloud-staging" }, { key: "anbaric:tenant", value: "acme" }]);
        const created = sent.ecs.find(command => command.constructor.name === "CreateServiceCommand").input;
        expect(created.tags).toEqual(registered.tags);
        expect(created.propagateTags).toBe("TASK_DEFINITION");
    });

    it("sends no tags at all when none are configured", async () => {
        await deployFixture();

        const registered = sent.ecs.find(command => command.constructor.name === "RegisterTaskDefinitionCommand").input;
        expect(registered.tags).toBeUndefined();
        expect(sent.ecs.find(command => command.constructor.name === "CreateServiceCommand").input.propagateTags).toBeUndefined();
    });

    it("creates the app service with cloud map discovery on first deploy", async () => {
        await deployFixture();

        const discovery = sent.serviceDiscovery.find(command => command.constructor.name === "CreateServiceCommand").input;
        expect(discovery.Name).toBe("crm");
        expect(discovery.NamespaceId).toBe("ns-1");

        const created = sent.ecs.find(command => command.constructor.name === "CreateServiceCommand").input;
        expect(created.cluster).toBe("anbaric-test");
        expect(created.serviceName).toBe("anbaric-app-crm");
        expect(created.taskDefinition).toBe("arn:task-def/1");
        expect(created.serviceRegistries).toEqual([{ registryArn: "arn:discovery/created" }]);
        expect(created.networkConfiguration.awsvpcConfiguration.securityGroups).toEqual(["sg-apps"]);
    });

    it("rolls the existing service instead of recreating it", async () => {
        existingEcsService = true;
        existingDiscoveryService = true;

        await deployFixture();

        const updated = sent.ecs.find(command => command.constructor.name === "UpdateServiceCommand").input;
        expect(updated.service).toBe("anbaric-app-crm");
        expect(updated.forceNewDeployment).toBe(true);
        expect(sent.ecs.some(command => command.constructor.name === "CreateServiceCommand")).toBe(false);
        expect(sent.serviceDiscovery.some(command => command.constructor.name === "CreateServiceCommand")).toBe(false);
    });

    it("marks the deployment failed when the build fails", async () => {
        buildStatuses = ["IN_PROGRESS", "FAILED"];

        const status = await deployFixture();

        expect(status.status).toBe("failed");
        expect(status.log.join("\n")).toContain("CodeBuild build finished with status FAILED");
        expect(sent.ecs?.some(command => command.constructor.name === "CreateServiceCommand") ?? false).toBe(false);
    });

    it("becomes running once the app answers its probe", async () => {
        const status = await deployFixture();

        expect(status.status).toBe("running");
        expect(status.log.join("\n")).toContain("app is live (admin port 8791)");
    });

    it("streams live-tail messages as runtime log lines", async () => {
        liveTailMessages = ["hello from the app", "processing job 1"];
        await deployFixture();

        const lines : Array<string> = [];
        for await (const line of buildLayer.logs("crm", new AbortController().signal)) lines.push(line);

        expect(lines).toEqual(["hello from the app", "processing job 1"]);
    });

    it("rehydrates its registry from the running ECS services after a restart", async () => {
        const appTaskDefinition = {
            memory: "2048",
            containerDefinitions: [{
                environment: [
                    { name: "PORT", value: "4000" },
                    { name: "ANBARIC_ADMIN_PORT", value: "8791" },
                    { name: "ANBARIC_CONSUMER_PORT", value: "8801" },
                ],
            }],
        };
        const ecs = {
            send: async (command : any) => {
                switch (command.constructor.name) {
                    case "ListServicesCommand":
                        return { serviceArns: [
                            "arn:aws:ecs:eu-west-3:1:service/anbaric-test/anbaric-app-crm",
                            "arn:aws:ecs:eu-west-3:1:service/anbaric-test/anbaric-staging-platform",
                        ] };
                    case "DescribeServicesCommand":
                        return { services: [{ serviceName: "anbaric-app-crm", status: "ACTIVE", runningCount: 1, taskDefinition: "arn:task-def/crm:3" }] };
                    case "DescribeTaskDefinitionCommand":
                        return { taskDefinition: appTaskDefinition };
                    default:
                        return {};
                }
            },
        };
        const restarted = new FargateBuildLayer(
            join(workDir, "apps"), FARGATE_OPTIONS, CONSUMER_PORT_BASE,
            { ...clients(), ecs }, async () => true, 1,
        );

        expect(restarted.list()).toEqual([]);
        await restarted.ensureHydrated();

        expect(restarted.list()).toEqual([
            { appName: "crm", status: "running", serving: true, appPort: 4000, appHost: "crm.anbaric-test.local", size: "large" },
        ]);
    });

    it("only describes the app services, not the platform, and rehydrates once", async () => {
        let listCalls = 0;
        const ecs = {
            send: async (command : any) => {
                switch (command.constructor.name) {
                    case "ListServicesCommand":
                        listCalls++;
                        return { serviceArns: ["arn:aws:ecs:eu-west-3:1:service/anbaric-test/anbaric-staging-platform"] };
                    default:
                        return {};
                }
            },
        };
        const restarted = new FargateBuildLayer(
            join(workDir, "apps"), FARGATE_OPTIONS, CONSUMER_PORT_BASE,
            { ...clients(), ecs }, async () => true, 1,
        );

        await restarted.ensureHydrated();
        await restarted.ensureHydrated();

        expect(restarted.list()).toEqual([]);
        expect(listCalls).toBe(1);
    });

});
