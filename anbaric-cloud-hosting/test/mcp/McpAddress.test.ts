import {describe, expect, it} from "vitest";
import {McpAddress} from "../../src/mcp/McpAddress";

describe("McpAddress", () => {

    it("puts the tenant's server under the platform's public address", () => {
        expect(new McpAddress(() => "https://cloud.anbaric.ai/", "acme").base).toBe("https://cloud.anbaric.ai/mcp/acme");
    });

    it("finds the path within its own tenant's address, and nothing in another's", () => {
        const address = new McpAddress(() => "https://cloud.anbaric.ai", "acme");

        expect(address.within("/mcp/acme")).toBe("");
        expect(address.within("/mcp/acme/oauth/token")).toBe("/oauth/token");
        expect(address.within("/mcp/globex/oauth/token")).toBeUndefined();
        expect(address.within("/apps")).toBeUndefined();
    });

    it("answers to any name where it serves no named tenant", () => {
        expect(new McpAddress(() => "http://localhost:8787").within("/mcp/local")).toBe("");
    });

});
