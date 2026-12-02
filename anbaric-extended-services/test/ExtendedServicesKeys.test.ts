import {createHmac} from "node:crypto";
import {describe, expect, it} from "vitest";
import {ExtendedServicesKeys} from "../src/ExtendedServicesKeys";

const hmac = (key : string, value : string) => createHmac("sha256", key).update(value).digest("base64url");

describe("ExtendedServicesKeys", () => {

    it("derives a tenant key as the master's signature of environment, geography and tenant", () => {
        expect(ExtendedServicesKeys.tenantKey("master", "k1", "prod", "eu", "acme"))
            .toBe(`k1.${hmac("master", "prod/eu/acme")}`);
    });

    it("derives an app key as the tenant key's signature of the app, under the same key id", () => {
        const tenantKey = ExtendedServicesKeys.tenantKey("master", "k1", "prod", "eu", "acme");

        expect(ExtendedServicesKeys.appKey(tenantKey, "news-sweep")).toBe(`k1.${hmac(tenantKey, "news-sweep")}`);
    });

    it("gives different apps and different tenants different keys", () => {
        const acme = ExtendedServicesKeys.tenantKey("master", "k1", "prod", "eu", "acme");
        const globex = ExtendedServicesKeys.tenantKey("master", "k1", "prod", "eu", "globex");

        expect(ExtendedServicesKeys.appKey(acme, "news-sweep")).not.toBe(ExtendedServicesKeys.appKey(acme, "billing"));
        expect(ExtendedServicesKeys.appKey(acme, "news-sweep")).not.toBe(ExtendedServicesKeys.appKey(globex, "news-sweep"));
    });

    it("refuses a tenant key with no key id", () => {
        expect(() => ExtendedServicesKeys.appKey("no-key-id", "news-sweep")).toThrow("must start with its master's key id");
    });

    it("derives new keys from the first master in a list", () => {
        expect(ExtendedServicesKeys.currentMaster("k2:new-secret, k1:old-secret")).toEqual({ keyId: "k2", master: "new-secret" });
    });

});
