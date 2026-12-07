import {describe, expect, it} from "vitest";
import {consentPage} from "../../src/mcp/consentPage";

describe("consentPage", () => {

    it("names the agent, the person and where it will send them back", () => {
        const page = consentPage({ clientName: "Claude Code", redirectHost: "localhost:43123", tenant: "acme", person: "Ada", action: "/mcp/acme/oauth/authorize", fields: {} });

        expect(page).toContain("Connect Claude Code?");
        expect(page).toContain("<strong>Ada</strong>");
        expect(page).toContain("localhost:43123");
    });

    it("escapes everything it was given", () => {
        const page = consentPage({ clientName: "<script>x</script>", redirectHost: "h", person: "p", action: "/a", fields: { state: "\"><img>" } });

        expect(page).not.toContain("<script>x");
        expect(page).not.toContain("\"><img>");
    });

});
