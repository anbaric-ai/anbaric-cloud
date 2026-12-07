import {describe, expect, it} from "vitest";
import {firstNameOf} from "../../src/auth/firstNameOf";

describe("firstNameOf", () => {

    it("prefers the given name", () => {
        expect(firstNameOf("Ada", "Augusta Ada King")).toBe("Ada");
    });

    it("trims the given name", () => {
        expect(firstNameOf("  Ada  ", undefined)).toBe("Ada");
    });

    it("falls back to the first word of the full name", () => {
        expect(firstNameOf(undefined, "  Ada   Lovelace ")).toBe("Ada");
    });

    it("falls back to the full name when the given name is blank", () => {
        expect(firstNameOf("   ", "Ada Lovelace")).toBe("Ada");
    });

    it("gives none when the name is an email address", () => {
        expect(firstNameOf(undefined, "ada@example.com")).toBeUndefined();
    });

    it("gives none when there is no name at all", () => {
        expect(firstNameOf(undefined, undefined)).toBeUndefined();
        expect(firstNameOf(undefined, "   ")).toBeUndefined();
    });

});
