import {createHmac} from "node:crypto";

const sign = (key : string, value : string) : string =>
    createHmac("sha256", key).update(value).digest("base64url");

/* The keys a caller proves itself with. A tenant's key is a deployment
   master's signature of "<environment>/<geography>/<tenant>", prefixed with
   the master's key id; central derives it and writes it to the tenant's
   platform secrets. An app's key is the tenant key's signature of the app's
   name, under the same key id; the tenant's platform derives it for each app
   it deploys. The service recomputes both to check a request. */
const ExtendedServicesKeys = {

    tenantKey(master : string, keyId : string, environment : string, geography : string, tenant : string) : string {
        return `${keyId}.${sign(master, `${environment}/${geography}/${tenant}`)}`;
    },

    appKey(tenantKey : string, app : string) : string {
        const keyId = tenantKey.split(".")[0];
        if (! keyId || keyId === tenantKey) throw new Error("A tenant's Extended Services key must start with its master's key id");
        return `${keyId}.${sign(tenantKey, app)}`;
    },

    /* The first entry of a "<key id>:<secret>, ..." master list, which is the
       one new keys are derived from; any after it are only still accepted. */
    currentMaster(masters : string) : { keyId : string, master : string } {
        const first = masters.split(",")[0]?.trim() ?? "";
        const separator = first.indexOf(":");
        if (separator < 1) throw new Error("An Extended Services master list must start with <key id>:<secret>");
        return { keyId: first.slice(0, separator), master: first.slice(separator + 1) };
    },

};

export { ExtendedServicesKeys };
