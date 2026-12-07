import {describe, expect, it} from "vitest";
import {InMemorySessionResolver} from "../src/sessions/InMemorySessionResolver.js";

describe("InMemorySessionResolver", () => {

    it("resolves an unknown token to undefined", async () => {
        expect(await new InMemorySessionResolver().resolve("unknown")).toBeUndefined();
    });

    it("resolves a seeded token to its session, names included", async () => {
        const session = { id: "ada", roles: ["admin"], name: "Augusta Ada King", firstName: "Ada" };
        const resolver = new InMemorySessionResolver().seed("token-1", session);

        expect(await resolver.resolve("token-1")).toEqual(session);
    });

});
