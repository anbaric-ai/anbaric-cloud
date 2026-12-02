/* building: the new version is being built; draining: the running version has
   been told to stop taking on work and is finishing what it has in hand
   before being replaced or removed; then running, failed or stopped. */
type DeploymentStatus = "building" | "draining" | "running" | "failed" | "stopped";

type Draining = {
    inFlight : number,
    since : string,
};

/* How big an app's instance is. Small is what every app starts as; large is
   faster compute and twice the memory, and costs more. ml and ml_xl are for
   apps that run machine learning models: room for Python, its libraries and
   the weights, and the compute to infer with them. The sizes are named rather
   than numbered so the platform can change what they mean. */
type AppSize = "small" | "large" | "ml" | "ml_xl";

const APP_SIZES : Array<AppSize> = ["small", "large", "ml", "ml_xl"];

const isAppSize = (value : unknown) : value is AppSize =>
    typeof value === "string" && APP_SIZES.includes(value as AppSize);

type DeploymentSummary = {
    appName : string,
    status : DeploymentStatus,
    /* Whether something answers at the app's address right now. A running app
       does; so does one that is building when the version it replaces is
       being kept up for a rolling deploy. */
    serving : boolean,
    appPort : number,
    appHost : string,
    size : AppSize,
    draining? : Draining,
};

/* How a deploy replaces the running version. By default the old version is
   drained and stopped, then the new one started, so there is a gap. With
   zeroDowntime the new version is brought up beside the old once the drain is
   done and the old is let go only when the new answers - on a build layer that
   can do that; one that cannot ignores it. */
type DeployOptions = {
    zeroDowntime? : boolean,
};

interface BuildLayer {

    /* Moves a running app onto a different size of instance. The app is rolled
       as a deploy would roll it, so nothing in hand is lost. Returns undefined
       for an unknown app. */
    resize(appName : string, size : AppSize) : Promise<DeploymentSummary | undefined>;

    ensureHydrated() : Promise<void>;
    deploy(appName : string, appPort : number, tarball : Buffer, options? : DeployOptions) : DeploymentSummary;
    status(appName : string) : (DeploymentSummary & { log : Array<string> }) | undefined;
    list() : Array<DeploymentSummary>;
    ping(appName : string) : Promise<boolean>;
    logs(appName : string, signal : AbortSignal) : AsyncIterable<string>;
    /* Removes the app. One that is running its jobs is first drained, and the
       call returns as soon as that has begun - the summary says "draining" -
       so poll status until the app is gone. Returns undefined for an unknown
       app. */
    teardown(appName : string) : Promise<DeploymentSummary | undefined>;
    // Re-runs documentation generation for an already-deployed app from its
    // uploaded source, without redeploying it. Returns the number of docs written.
    regenerateDocs(appName : string) : Promise<number>;
    cleanUp() : Promise<void>;
    // Where a deployed app's queue consumer listens, which the layer itself
    // decided when it placed the app: the host it gave the app and the
    // consumer port. Undefined for an app the layer does not have.
    consumerUrlFor(appName : string) : string | undefined;
    // Where a running app's queue consumers can be reached, so it can be asked
    // to drain; the hosting server supplies it from what the app registered.
    consumerUrlsFor : (appName : string) => Promise<Array<string>>;

    /* Called once an app is really gone, which for one that drained is some
       minutes after the teardown returned. Whatever outlives the app - its
       public address, in a hosted platform - is let go here, because this is
       the only moment both paths out of teardown pass through. */
    appRemoved : (appName : string) => void;

}

export type { BuildLayer, DeploymentStatus, DeploymentSummary, Draining, AppSize, DeployOptions };
export { APP_SIZES, isAppSize };
