import {describe, expect, it} from "vitest";
import {OAuthTokens, pkceChallengeOf} from "../../src/mcp/OAuthTokens";

describe("OAuthTokens", () => {

    it("opens what it sealed, for the same purpose", () => {
        const tokens = new OAuthTokens("secret");

        expect(tokens.open("code", tokens.seal("code", { sub: "ada" }, 60))).toMatchObject({ sub: "ada" });
    });

    it("will not open a token sealed for another purpose, or with another key", () => {
        const sealed = new OAuthTokens("secret").seal("client", { redirectUris: [] });

        expect(new OAuthTokens("secret").open("refresh", sealed)).toBeUndefined();
        expect(new OAuthTokens("other").open("client", sealed)).toBeUndefined();
    });

    it("will not open an expired or tampered token", () => {
        let now = 0;
        const tokens = new OAuthTokens("secret", () => now);
        const sealed = tokens.seal("code", { sub: "ada" }, 60);
        const [, signature] = sealed.split(".");

        expect(tokens.open("code", `${Buffer.from(JSON.stringify({ sub: "eve" })).toString("base64url")}.${signature}`)).toBeUndefined();
        now = 61_000;
        expect(tokens.open("code", sealed)).toBeUndefined();
    });

    it("seals nothing it can open without a secret", () => {
        const tokens = new OAuthTokens("");

        expect(tokens.configured).toBe(false);
        expect(tokens.open("code", tokens.seal("code", {}))).toBeUndefined();
    });

    it("transforms a PKCE verifier as S256 does", () => {
        expect(pkceChallengeOf("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    });

});
