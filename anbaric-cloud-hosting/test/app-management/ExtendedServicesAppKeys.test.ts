import {describe, expect, it} from "vitest";
import {ExtendedServicesKeys} from "anbaric-extended-services";
import {ExtendedServicesAppKeys} from "../../src/app-management/ExtendedServicesAppKeys";

const TENANT_KEY = ExtendedServicesKeys.tenantKey("master", "k1", "prod", "eu", "acme");

describe("ExtendedServicesAppKeys", () => {

    it("derives each app's key from the tenant's key", () => {
        const keys = new ExtendedServicesAppKeys("http://extended-services.anbaric-prod-eu.internal:8790", "acme", TENANT_KEY);

        expect(keys.keyFor("news-sweep")).toBe(ExtendedServicesKeys.appKey(TENANT_KEY, "news-sweep"));
        expect(keys.keyFor("news-sweep")).not.toBe(keys.keyFor("billing"));
    });

});
