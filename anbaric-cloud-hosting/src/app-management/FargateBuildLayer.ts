import {spawn} from "node:child_process";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {CodeBuildClient, BatchGetBuildsCommand, StartBuildCommand} from "@aws-sdk/client-codebuild";
import {ECSClient, CreateServiceCommand, DeleteServiceCommand, DescribeServicesCommand,
    DescribeTaskDefinitionCommand, ListServicesCommand as ListEcsServicesCommand,
    RegisterTaskDefinitionCommand, UpdateServiceCommand} from "@aws-sdk/client-ecs";
import {S3Client, GetObjectCommand, PutObjectCommand} from "@aws-sdk/client-s3";
import {ServiceDiscoveryClient, CreateServiceCommand as CreateDiscoveryServiceCommand,
    ListServicesCommand} from "@aws-sdk/client-servicediscovery";
import {CloudWatchLogsClient, FilterLogEventsCommand, StartLiveTailCommand} from "@aws-sdk/client-cloudwatch-logs";
import {BaseBuildLayer, Deployment, Probe} from "./BaseBuildLayer";
import {AppSize} from "./BuildLayer";
import {DocGenerator} from "../docs/DocGenerator";
import {dockerfileFor} from "./DockerBuildLayer";
import {ExtendedServicesAppKeys} from "./ExtendedServicesAppKeys";
import {hasPythonModels} from "./hasPythonModels";

type FargateBuildLayerOptions = {
    awsRegion : string,
    cluster : string,
    subnets : Array<string>,
    appSecurityGroup : string,
    namespaceId : string,
    namespaceName : string,
    appsRepositoryUrl : string,
    buildBucket : string,
    buildProject : string,
    baseImage : string,
    appExecutionRoleArn : string,
    appsLogGroup : string,
    appsLogGroupArn : string,
    platformUrl : string,
    servicesUrl? : string,
    servicesApiKey? : string,
    /* Anbaric Extended Services, where the deployment serving this tenant's
       geography exists; absent, apps are given nothing for them. */
    extendedServices? : ExtendedServicesAppKeys,
    sqlDatabaseUrlSecretArn? : string,
    sqlSchema? : string,
    docGenerator? : DocGenerator,
    /* Put on every task definition and service this layer makes, and from
       there on every task, so the cost of a tenant's apps can be told apart
       on the bill. Empty means untagged. */
    tags? : Record<string, string>,
};

type AwsClients = {
    s3 : { send(command : any) : Promise<any> },
    codeBuild : { send(command : any) : Promise<any> },
    ecs : { send(command : any) : Promise<any> },
    serviceDiscovery : { send(command : any) : Promise<any> },
    cloudWatchLogs : { send(command : any, options? : any) : Promise<any> },
};

const defaultClients = (region : string) : AwsClients => ({
    s3: new S3Client({ region }),
    codeBuild: new CodeBuildClient({ region }),
    ecs: new ECSClient({ region }),
    serviceDiscovery: new ServiceDiscoveryClient({ region }),
    cloudWatchLogs: new CloudWatchLogsClient({ region }),
});

const BUILD_TIMEOUT_MS = 900_000;
const FARGATE_LIVENESS_TIMEOUT_MS = 420_000;
const ROLL_POLL_INTERVAL_MS = 5_000;

type TaskSize = { cpu : string, memory : string, ephemeralStorage? : { sizeInGiB : number } };

/* What each size is on Fargate, in the units ECS wants. The large memory is
   what the console describes as "2× the RAM"; the CPU is not advertised, only
   felt. The ML sizes also get the disk that Python's libraries and a model's
   weights take, beyond Fargate's standard 20 GiB. */
const TASK_SIZES : Record<AppSize, TaskSize> = {
    small: { cpu: "256", memory: "1024" },
    large: { cpu: "512", memory: "2048" },
    ml: { cpu: "1024", memory: "4096", ephemeralStorage: { sizeInGiB: 30 } },
    ml_xl: { cpu: "4096", memory: "16384", ephemeralStorage: { sizeInGiB: 60 } },
};

// Every size has its own memory, so a running task's memory says which it is.
const sizeOfTask = (memory? : string) : AppSize =>
    (Object.keys(TASK_SIZES) as Array<AppSize>).find(size => TASK_SIZES[size].memory === memory) ?? "small";

/* What makes a roll zero-downtime: ECS only retires the old task once the
   new one is healthy, and without a health check "healthy" means "started",
   before the app inside is listening. This asks the app's admin port the
   same `ping` the platform's own probe sends. Only a task with zero-downtime
   deploys carries it, so nothing already running is touched. The start
   period is Fargate's longest, for apps that build at boot. */
const adminHealthCheck = (adminPort : number) => ({
    command: ["CMD-SHELL", `node -e "const s=require('net').connect(${adminPort},'127.0.0.1');`
        + `s.setTimeout(3000,()=>process.exit(1));s.on('connect',()=>s.write('ping\\n'));`
        + `s.on('data',d=>process.exit(String(d).startsWith('ok')?0:1));s.on('error',()=>process.exit(1))"`],
    interval: 10,
    timeout: 5,
    retries: 3,
    startPeriod: 300,
});

class FargateBuildLayer extends BaseBuildLayer {

    private aws : AwsClients;

    constructor(appsDir : string, private options : FargateBuildLayerOptions,
                consumerPortBase? : number,
                aws? : AwsClients, probe? : Probe,
                private buildPollIntervalMs : number = 5000) {
        super(appsDir, consumerPortBase, probe, FARGATE_LIVENESS_TIMEOUT_MS);
        this.aws = aws ?? defaultClients(options.awsRegion);
        this.docGenerator = options.docGenerator;
    }

    protected async diagnostics(deployment : Deployment) : Promise<Array<string>> {
        const response = await this.aws.cloudWatchLogs.send(new FilterLogEventsCommand({
            logGroupName: this.options.appsLogGroup,
            logStreamNamePrefix: deployment.appName,
            startTime: Date.now() - 10 * 60_000,
            limit: 40,
        }));
        return (response.events ?? [])
            .map((event : any) => (event.message ?? "").trimEnd())
            .filter((line : string) => line.length > 0)
            .slice(-30);
    }

    protected appHostFor(appName : string) : string {
        return `${appName}.${this.options.namespaceName}`;
    }

    protected async *streamLogs(deployment : Deployment, signal : AbortSignal) : AsyncIterable<string> {
        const response = await this.aws.cloudWatchLogs.send(new StartLiveTailCommand({
            logGroupIdentifiers: [this.options.appsLogGroupArn],
            logStreamNamePrefixes: [deployment.appName],
        }), { abortSignal: signal });

        try {
            for await (const event of response.responseStream) {
                for (const result of event.sessionUpdate?.sessionResults ?? []) {
                    if (result.message !== undefined) yield result.message;
                }
            }
        } catch (error) {
            if (!signal.aborted) throw error;
        }
    }

    protected async start(deployment : Deployment, appDir : string, entryPoint : string) : Promise<void> {
        const imageUri = `${this.options.appsRepositoryUrl}:${deployment.appName}`;

        const withPython = await hasPythonModels(appDir);
        if (withPython && (deployment.size === "small" || deployment.size === "large")) {
            this.log(deployment, `warning: this app runs ML models but is on the ${deployment.size} instance, which is too small to load one; `
                + "move it to ML Optimized with `anbaric app set --size ml`");
        }

        await writeFile(join(appDir, "Dockerfile"), dockerfileFor(this.options.baseImage, entryPoint, withPython));
        await this.uploadBundle(deployment, appDir);
        await this.bakeImage(deployment, imageUri);

        if (!this.isCurrent(deployment)) return;
        const taskDefinition = await this.registerTaskDefinition(deployment, imageUri);
        const registryArn = await this.discoveryServiceFor(deployment.appName);
        await this.upsertService(deployment, taskDefinition, registryArn);
    }

    /* The image is the one already baked for this app; only the task's shape
       changes. Registering a definition at the new size and rolling the
       service onto it is exactly the tail of a deploy. */
    protected async applySize(deployment : Deployment) : Promise<void> {
        const imageUri = `${this.options.appsRepositoryUrl}:${deployment.appName}`;
        const taskDefinition = await this.registerTaskDefinition(deployment, imageUri);
        const registryArn = await this.discoveryServiceFor(deployment.appName);
        await this.upsertService(deployment, taskDefinition, registryArn);
    }

    /* ECS can run the new task beside the old one and swap the service over
       once the new one is up, which is what a zero-downtime deploy buys: the
       old version, already drained, keeps answering until then. */
    protected rollsInPlace(deployment : Deployment) : boolean {
        return deployment.zeroDowntime && deployment.replaces !== undefined;
    }

    /* The roll is done when ECS says so, not when something answers on the
       app's name: during the roll that name resolves to the old task as
       readily as the new, so a probe would call the deploy live too soon.
       ECS reports one deployment, completed, once the old task is gone. */
    protected async awaitRolled(deployment : Deployment) : Promise<void> {
        const deadline = Date.now() + this.livenessTimeoutMs;

        while (Date.now() < deadline) {
            if (deployment.status !== "building") return;
            if (await this.rolled(deployment.appName)) {
                deployment.status = "running";
                this.log(deployment, "app is live: the service has rolled over to the new version");
                return;
            }
            await new Promise(resolve => setTimeout(resolve, ROLL_POLL_INTERVAL_MS));
        }

        /* The old version is still serving - ECS keeps it until the new one
           is healthy - so nothing is torn down; the deploy is reported as
           failed and the app's log says why it never came up. */
        deployment.status = "failed";
        this.log(deployment, `the service did not roll over within ${this.livenessTimeoutMs / 1000}s; the previous version is still serving`);
        for (const line of await this.diagnostics(deployment).catch(() => [])) this.log(deployment, `  ${line}`);
    }

    private async rolled(appName : string) : Promise<boolean> {
        const {services} = await this.aws.ecs.send(new DescribeServicesCommand({
            cluster: this.options.cluster,
            services: [this.serviceNameFor(appName)],
        }));
        const deployments : Array<{ status? : string, rolloutState? : string, runningCount? : number }> = services?.[0]?.deployments ?? [];
        const primary = deployments.find(each => each.status === "PRIMARY");

        return deployments.length === 1 && primary !== undefined
            && (primary.rolloutState === "COMPLETED" || (primary.rolloutState === undefined && (primary.runningCount ?? 0) > 0));
    }

    protected async stop(deployment : Deployment) : Promise<void> {
        if (this.deployments.get(deployment.appName) !== deployment) return;

        await this.aws.ecs.send(new DeleteServiceCommand({
            cluster: this.options.cluster,
            service: this.serviceNameFor(deployment.appName),
            force: true,
        })).catch(() => {});
    }

    private async uploadBundle(deployment : Deployment, appDir : string) : Promise<void> {
        const bundlePath = join(this.appsDir, `${deployment.appName}-image.tar.gz`);
        await this.run(deployment, "tar", ["-czf", bundlePath, "-C", appDir, "."]);

        this.log(deployment, "uploading build context");
        await this.aws.s3.send(new PutObjectCommand({
            Bucket: this.options.buildBucket,
            Key: this.buildKeyFor(deployment.appName),
            Body: await readFile(bundlePath),
        }));
    }

    private async bakeImage(deployment : Deployment, imageUri : string) : Promise<void> {
        this.log(deployment, `baking image ${imageUri} with CodeBuild`);
        const started = await this.aws.codeBuild.send(new StartBuildCommand({
            projectName: this.options.buildProject,
            environmentVariablesOverride: [
                { name: "TARBALL_S3_URI", value: `s3://${this.options.buildBucket}/${this.buildKeyFor(deployment.appName)}` },
                { name: "IMAGE_URI", value: imageUri },
                { name: "REPOSITORY_HOST", value: this.options.appsRepositoryUrl.split("/")[0] },
            ],
        }));

        const deadline = Date.now() + BUILD_TIMEOUT_MS;
        let lastPhase = "";
        while (Date.now() < deadline) {
            const {builds} = await this.aws.codeBuild.send(new BatchGetBuildsCommand({ ids: [started.build.id] }));
            const build = builds[0];

            if (build.currentPhase && build.currentPhase !== lastPhase) {
                lastPhase = build.currentPhase;
                this.log(deployment, `build ${lastPhase.toLowerCase()}`);
            }
            if (build.buildStatus === "SUCCEEDED") return;
            if (build.buildStatus !== "IN_PROGRESS") {
                throw new Error(`CodeBuild build finished with status ${build.buildStatus}`);
            }
            await new Promise(resolve => setTimeout(resolve, this.buildPollIntervalMs));
        }

        throw new Error(`CodeBuild build did not finish within ${BUILD_TIMEOUT_MS / 1000}s`);
    }

    private async registerTaskDefinition(deployment : Deployment, imageUri : string) : Promise<string> {
        const extendedServices = this.options.extendedServices;
        const registered = await this.aws.ecs.send(new RegisterTaskDefinitionCommand({
            family: this.serviceNameFor(deployment.appName),
            requiresCompatibilities: ["FARGATE"],
            ...this.taggedWith(),
            networkMode: "awsvpc",
            ...TASK_SIZES[deployment.size],
            executionRoleArn: this.options.appExecutionRoleArn,
            runtimePlatform: { operatingSystemFamily: "LINUX", cpuArchitecture: "X86_64" },
            containerDefinitions: [{
                name: deployment.appName,
                image: imageUri,
                essential: true,
                // The most Fargate allows between SIGTERM and SIGKILL, so an
                // app signalled with steps still in hand gets to finish them.
                stopTimeout: 120,
                ...(deployment.zeroDowntime ? { healthCheck: adminHealthCheck(deployment.adminPort) } : {}),
                portMappings: [
                    { containerPort: deployment.appPort, protocol: "tcp" },
                    { containerPort: deployment.adminPort, protocol: "tcp" },
                    { containerPort: deployment.consumerPort, protocol: "tcp" },
                ],
                environment: [
                    { name: "PORT", value: String(deployment.appPort) },
                    { name: "ANBARIC_APP_ID", value: deployment.appName },
                    { name: "ANBARIC_ADMIN_PORT", value: String(deployment.adminPort) },
                    { name: "ANBARIC_CLOUD_URL", value: this.options.platformUrl },
                    { name: "ANBARIC_JOB_PERSISTENCE_TYPE", value: "cloud" },
                    { name: "ANBARIC_QUEUE_TYPE", value: "cloud" },
                    { name: "ANBARIC_JSON_STORE_TYPE", value: "cloud" },
                    { name: "ANBARIC_SECRET_STORE_TYPE", value: "cloud" },
                    { name: "ANBARIC_FILE_STORAGE_TYPE", value: "cloud" },
                    { name: "ANBARIC_AUDITOR_TYPE", value: "cloud" },
                    { name: "ANBARIC_SESSION_RESOLVER_TYPE", value: "cloud" },
                    { name: "ANBARIC_ENTITLEMENTS_TYPE", value: "cloud" },
                    { name: "ANBARIC_PROMPT_MANAGER_TYPE", value: "cloud" },
                    { name: "ANBARIC_NOTIFIER_TYPE", value: "cloud" },
                    { name: "ANBARIC_CONSUMER_PORT", value: String(deployment.consumerPort) },
                    { name: "ANBARIC_CONSUMER_URL", value: `http://${deployment.appHost}:${deployment.consumerPort}` },
                    ...(this.options.servicesUrl ? [{ name: "ANBARIC_SERVICES_URL", value: this.options.servicesUrl }] : []),
                    ...(this.options.servicesApiKey ? [{ name: "ANBARIC_SERVICES_API_KEY", value: this.options.servicesApiKey }] : []),
                    ...(extendedServices ? [
                        { name: "ANBARIC_EXTENDED_SERVICES_URL", value: extendedServices.url },
                        { name: "ANBARIC_TENANT", value: extendedServices.tenant },
                        { name: "ANBARIC_EXTENDED_SERVICES_KEY", value: extendedServices.keyFor(deployment.appName) },
                    ] : []),
                    ...(this.options.sqlDatabaseUrlSecretArn ? [
                        { name: "ANBARIC_SQL_STORE_TYPE", value: "cloud" },
                        { name: "ANBARIC_SQL_SCHEMA", value: this.options.sqlSchema ?? "anbaric_app_data" },
                    ] : []),
                ],
                secrets: this.options.sqlDatabaseUrlSecretArn
                    ? [{ name: "ANBARIC_SQL_DATABASE_URL", valueFrom: this.options.sqlDatabaseUrlSecretArn }]
                    : undefined,
                logConfiguration: {
                    logDriver: "awslogs",
                    options: {
                        "awslogs-group": this.options.appsLogGroup,
                        "awslogs-region": this.options.awsRegion,
                        "awslogs-stream-prefix": deployment.appName,
                    },
                },
            }],
        }));

        return registered.taskDefinition.taskDefinitionArn;
    }

    private async discoveryServiceFor(appName : string) : Promise<string> {
        const {Services} = await this.aws.serviceDiscovery.send(new ListServicesCommand({
            Filters: [{ Name: "NAMESPACE_ID", Values: [this.options.namespaceId], Condition: "EQ" }],
        }));
        const existing = (Services ?? []).find((service : { Name : string }) => service.Name === appName);
        if (existing) return existing.Arn;

        /* With a custom health check ECS reports each task's container health
           to Cloud Map, so the name only resolves to tasks that are answering;
           without one a task is in DNS from the moment it starts, before the
           app in it listens. */
        const created = await this.aws.serviceDiscovery.send(new CreateDiscoveryServiceCommand({
            Name: appName,
            NamespaceId: this.options.namespaceId,
            DnsConfig: { DnsRecords: [{ Type: "A", TTL: 10 }], RoutingPolicy: "MULTIVALUE" },
            HealthCheckCustomConfig: { FailureThreshold: 1 },
        }));
        return created.Service.Arn;
    }

    private async upsertService(deployment : Deployment, taskDefinition : string, registryArn : string) : Promise<void> {
        const serviceName = this.serviceNameFor(deployment.appName);
        const {services} = await this.aws.ecs.send(new DescribeServicesCommand({
            cluster: this.options.cluster,
            services: [serviceName],
        }));
        const active = (services ?? []).find((service : { status : string }) => service.status === "ACTIVE");

        if (active) {
            this.log(deployment, `rolling service ${serviceName}`);
            await this.aws.ecs.send(new UpdateServiceCommand({
                cluster: this.options.cluster,
                service: serviceName,
                taskDefinition,
                desiredCount: 1,
                forceNewDeployment: true,
                ...this.propagatingTags(),
            }));
            return;
        }

        this.log(deployment, `creating service ${serviceName}`);
        await this.aws.ecs.send(new CreateServiceCommand({
            cluster: this.options.cluster,
            serviceName,
            taskDefinition,
            desiredCount: 1,
            launchType: "FARGATE",
            ...this.taggedWith(),
            ...this.propagatingTags(),
            networkConfiguration: {
                awsvpcConfiguration: {
                    subnets: this.options.subnets,
                    securityGroups: [this.options.appSecurityGroup],
                    assignPublicIp: "ENABLED",
                },
            },
            serviceRegistries: [{ registryArn }],
        }));
    }

    /* ECS is the durable record of what is deployed, so on the first read after
       a restart the registry is rebuilt from the running anbaric-app-* services
       and their task definitions (ports come from the container environment the
       platform set at deploy time). */
    protected async rehydrate() : Promise<void> {
        const serviceArns = await this.appServiceArns();

        for (let batch = 0; batch < serviceArns.length; batch += 10) {
            const {services} = await this.aws.ecs.send(new DescribeServicesCommand({
                cluster: this.options.cluster,
                services: serviceArns.slice(batch, batch + 10),
            }));
            for (const service of services ?? []) {
                if (service.status !== "ACTIVE" || !service.serviceName?.startsWith("anbaric-app-")) continue;
                const appName = service.serviceName.slice("anbaric-app-".length);
                if (this.deployments.has(appName)) continue;
                const deployment = await this.deploymentFromService(appName, service);
                if (deployment) this.deployments.set(appName, deployment);
            }
        }
    }

    private async appServiceArns() : Promise<Array<string>> {
        const arns : Array<string> = [];
        let nextToken : string | undefined;
        do {
            const page = await this.aws.ecs.send(new ListEcsServicesCommand({ cluster: this.options.cluster, nextToken }));
            for (const arn of page.serviceArns ?? []) {
                if (arn.includes("/anbaric-app-")) arns.push(arn);
            }
            nextToken = page.nextToken;
        } while (nextToken);
        return arns;
    }

    private async deploymentFromService(appName : string, service : { taskDefinition : string, runningCount? : number }) : Promise<Deployment | undefined> {
        const {taskDefinition} = await this.aws.ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: service.taskDefinition }));
        const container = taskDefinition?.containerDefinitions?.[0];
        if (!container) return undefined;

        const environment = new Map<string, string>(
            (container.environment ?? []).map((entry : { name : string, value : string }) => [entry.name, entry.value]),
        );
        const port = (name : string, fallback : number) => {
            const value = Number(environment.get(name));
            return Number.isInteger(value) ? value : fallback;
        };
        const appPort = Number(environment.get("PORT"));
        if (!Number.isInteger(appPort)) return undefined;

        return {
            appName,
            status: (service.runningCount ?? 0) > 0 ? "running" : "stopped",
            appPort,
            appHost: this.appHostFor(appName),
            size: sizeOfTask(taskDefinition.memory),
            zeroDowntime: false,
            adminPort: port("ANBARIC_ADMIN_PORT", 8791),
            consumerPort: port("ANBARIC_CONSUMER_PORT", 0),
            log: [],
        };
    }

    private serviceNameFor(appName : string) : string {
        return `anbaric-app-${appName}`;
    }

    private taggedWith() : { tags? : Array<{ key : string, value : string }> } {
        const entries = Object.entries(this.options.tags ?? {});
        return entries.length === 0 ? {} : { tags: entries.map(([key, value]) => ({ key, value })) };
    }

    // The task definition's tags become each task's, which is where the cost is.
    private propagatingTags() : { propagateTags? : "TASK_DEFINITION" } {
        return Object.keys(this.options.tags ?? {}).length === 0 ? {} : { propagateTags: "TASK_DEFINITION" };
    }

    private buildKeyFor(appName : string) : string {
        return `builds/${appName}.tar.gz`;
    }

    protected async sourceDir(appName : string) : Promise<{ dir : string, cleanup : () => Promise<void> }> {
        const work = await mkdtemp(join(tmpdir(), `anbaric-docs-${appName}-`));
        const cleanup = () => rm(work, { recursive: true, force: true });

        try {
            const object = await this.aws.s3.send(new GetObjectCommand({
                Bucket: this.options.buildBucket,
                Key: this.buildKeyFor(appName),
            }));
            const bytes = await object.Body.transformToByteArray();

            const tarballPath = join(work, "source.tar.gz");
            await writeFile(tarballPath, Buffer.from(bytes));
            const dir = join(work, "src");
            await mkdir(dir, { recursive: true });
            await extractTarball(tarballPath, dir);

            return { dir, cleanup };
        } catch (error) {
            await cleanup();
            throw error;
        }
    }

}

const extractTarball = (tarballPath : string, dir : string) : Promise<void> =>
    new Promise((resolve, reject) => {
        const tar = spawn("tar", ["-xzf", tarballPath, "-C", dir]);
        tar.on("error", reject);
        tar.on("close", code => code === 0 ? resolve() : reject(new Error(`tar exited with code ${code}`)));
    });

export { FargateBuildLayer };
export type { AwsClients, FargateBuildLayerOptions };
