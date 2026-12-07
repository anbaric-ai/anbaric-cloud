import {createHash, createHmac, timingSafeEqual} from "node:crypto";

type Purpose = "client" | "code" | "refresh" | "consent";

/* What the platform hands an agent's MCP client while it signs a person in,
   each one signed and stamped with what it is for, so none can stand in for
   another and none needs storing: a registered client is its own redirect
   addresses, a code is the session it will become, a refresh token is the
   person it renews. The key is derived from the session signing secret, so a
   platform that can sign sessions can sign these, and nothing signed here is
   ever a valid session. */
class OAuthTokens {

    constructor(private secret : string = process.env.ANBARIC_SESSION_SIGNING_SECRET ?? "",
                private now : () => number = () => Date.now()) {}

    get configured() : boolean {
        return this.secret.length > 0;
    }

    seal(purpose : Purpose, claims : Record<string, unknown>, ttlSeconds? : number) : string {
        const body = { ...claims, ...(ttlSeconds ? { exp: Math.floor(this.now() / 1000) + ttlSeconds } : {}) };
        const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
        return `${payload}.${this.signature(purpose, payload)}`;
    }

    // Undefined when the token is malformed, for another purpose, or expired.
    open<T extends Record<string, unknown>>(purpose : Purpose, token : unknown) : T | undefined {
        if (typeof token !== "string" || ! this.configured) return undefined;

        const [payload, signature] = token.split(".");
        if (! payload || ! signature) return undefined;

        const expected = Buffer.from(this.signature(purpose, payload));
        const given = Buffer.from(signature);
        if (expected.length !== given.length || ! timingSafeEqual(expected, given)) return undefined;

        try {
            const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as T & { exp? : number };
            if (typeof claims.exp === "number" && claims.exp * 1000 < this.now()) return undefined;
            return claims;
        } catch {
            return undefined;
        }
    }

    private signature(purpose : Purpose, payload : string) : string {
        return createHmac("sha256", `${this.secret}:oauth:${purpose}`).update(payload).digest("base64url");
    }

}

// The S256 transformation a client's PKCE verifier must match.
const pkceChallengeOf = (verifier : string) : string => createHash("sha256").update(verifier).digest("base64url");

export { OAuthTokens, pkceChallengeOf };
export type { Purpose };
