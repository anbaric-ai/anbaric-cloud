import {describe, expect, it} from "vitest";
import {gitRepositoryOf} from "../../src/app-management/gitRepositoryOf";

describe("gitRepositoryOf", () => {

    it("keeps a plain git address as it is", () => {
        expect(gitRepositoryOf("https://github.com/acme/crm")).toBe("https://github.com/acme/crm");
        expect(gitRepositoryOf("git@github.com:acme/crm.git")).toBe("git@github.com:acme/crm.git");
        expect(gitRepositoryOf("ssh://git@gitlab.example/acme/crm.git")).toBe("ssh://git@gitlab.example/acme/crm.git");
    });

    it("makes npm's other forms a cloneable address", () => {
        expect(gitRepositoryOf("git+https://github.com/acme/crm.git")).toBe("https://github.com/acme/crm.git");
        expect(gitRepositoryOf("github:acme/crm")).toBe("https://github.com/acme/crm");
        expect(gitRepositoryOf("gitlab:acme/crm")).toBe("https://gitlab.com/acme/crm");
        expect(gitRepositoryOf("acme/crm")).toBe("https://github.com/acme/crm");
        expect(gitRepositoryOf({ type: "git", url: "https://github.com/acme/crm" })).toBe("https://github.com/acme/crm");
    });

    it("takes nothing as clearing it", () => {
        expect(gitRepositoryOf("")).toBeUndefined();
        expect(gitRepositoryOf(null)).toBeUndefined();
        expect(gitRepositoryOf(undefined)).toBeUndefined();
    });

    it("refuses an address with a username or token in it", () => {
        expect(() => gitRepositoryOf("https://ghp_secret@github.com/acme/crm")).toThrow("must not contain a username or token");
        expect(() => gitRepositoryOf("https://ada:pw@github.com/acme/crm")).toThrow("must not contain");
    });

    it("refuses what is not a git address", () => {
        expect(() => gitRepositoryOf("not a url")).toThrow("is not a git URL");
        expect(() => gitRepositoryOf("javascript:alert(1)")).toThrow("is not a git URL");
        expect(() => gitRepositoryOf("file:///etc/passwd")).toThrow("is not a git URL");
        expect(() => gitRepositoryOf(42)).toThrow("git URL");
    });

});
