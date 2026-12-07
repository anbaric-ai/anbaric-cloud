import {describe, expect, it} from "vitest";
import {Human} from "../src/actors/Human.js";

describe("Human", () => {

    it("is a HUMAN actor with an id and roles", () => {
        const actor = new Human("chris", "admin");

        expect(actor.type).toBe("HUMAN");
        expect(actor.id).toBe("chris");
        expect(actor.roles).toEqual(["admin"]);
    });

    it("accepts multiple roles", () => {
        expect(new Human("chris", ["admin", "reviewer"]).roles).toEqual(["admin", "reviewer"]);
    });

    it("has no names unless given them", () => {
        const actor = new Human("chris", "admin");

        expect(actor.name).toBeUndefined();
        expect(actor.firstName).toBeUndefined();
    });

    it("holds the names it is given", () => {
        const actor = new Human("ada", "admin", { name: "Augusta Ada King", firstName: "Ada" });

        expect(actor.name).toBe("Augusta Ada King");
        expect(actor.firstName).toBe("Ada");
    });

    it("serializes the same with or without names, so they are never recorded", () => {
        const named = new Human("ada", ["admin"], { name: "Augusta Ada King", firstName: "Ada" });
        const unnamed = new Human("ada", ["admin"]);

        expect(JSON.stringify(named)).toBe(JSON.stringify(unnamed));
        expect(JSON.parse(JSON.stringify(named))).toEqual({ type: "HUMAN", id: "ada", roles: ["admin"] });
    });

});
