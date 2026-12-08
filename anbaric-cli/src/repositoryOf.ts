import {readFile} from "node:fs/promises";
import {join} from "node:path";

/* Where the app's source lives, as its package.json "repository" says - a
   string, or { url } - so the platform can tell whoever comes to the app later
   where its code is. The platform makes it a plain git address. */
const repositoryOf = async (appDir : string) : Promise<string | undefined> => {
    try {
        const manifest = JSON.parse(await readFile(join(appDir, "package.json"), "utf8"));
        const repository = typeof manifest?.repository === "object" ? manifest.repository?.url : manifest?.repository;
        return typeof repository === "string" && repository.trim() ? repository.trim() : undefined;
    } catch {
        return undefined;
    }
};

export { repositoryOf };
