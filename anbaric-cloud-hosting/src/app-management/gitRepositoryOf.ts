const HOSTED_SHORTHAND = /^(github|gitlab|bitbucket):([\w.-]+\/[\w.-]+)$/;
const GITHUB_SHORTHAND = /^([\w.-]+\/[\w.-]+)$/;
const SCP_STYLE = /^[\w.-]+@[\w.-]+:[\w./~-]+$/;
const HOSTS : Record<string, string> = { github: "github.com", gitlab: "gitlab.com", bitbucket: "bitbucket.org" };

/* Where an app's source lives, as something git can clone: what a builder's
   package.json "repository" says, in any of the forms npm allows - a URL, a
   git+ URL, an scp-style address, or a shorthand such as github:org/repo -
   made into a plain address. Undefined for an empty value, which clears it. An
   https address with a username or token in it is refused: every member of
   the tenant, and their agents, can read it. */
const gitRepositoryOf = (value : unknown) : string | undefined => {
    const given = typeof value === "object" && value !== null ? (value as { url? : unknown }).url : value;
    if (given === undefined || given === null) return undefined;
    if (typeof given !== "string") throw new Error("A repository is a git URL, such as https://github.com/acme/crm");

    const text = given.trim();
    if (! text) return undefined;
    if (text.length > 500 || /\s/.test(text)) throw new Error(`"${text}" is not a git URL`);

    const hosted = HOSTED_SHORTHAND.exec(text);
    if (hosted) return `https://${HOSTS[hosted[1]]}/${hosted[2]}`;
    if (GITHUB_SHORTHAND.test(text)) return `https://github.com/${text}`;
    if (SCP_STYLE.test(text)) return text;

    const address = text.replace(/^git\+/, "");
    let url : URL;
    try {
        url = new URL(address);
    } catch {
        throw new Error(`"${text}" is not a git URL`);
    }
    if (! ["https:", "http:", "ssh:", "git:"].includes(url.protocol)) throw new Error(`"${text}" is not a git URL`);
    if ((url.protocol === "https:" || url.protocol === "http:") && (url.username || url.password)) {
        throw new Error("A repository URL must not contain a username or token: every member of the tenant can read it");
    }
    return address;
};

export { gitRepositoryOf };
