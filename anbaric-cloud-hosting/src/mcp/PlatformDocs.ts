import {readdir, readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {dirname, join, normalize, relative, sep} from "node:path";

/* Every guide this server serves comes from one place: the docs shipped in the
   anbaric package, the same docs a developer reads. So the guidance an agent
   gets always matches the platform it is talking to - there is nothing else
   to keep in step. */
const docsDirectory = () : string => join(dirname(createRequire(import.meta.url).resolve("anbaric/package.json")), "docs");

class PlatformDocs {

    constructor(private directory : string = docsDirectory()) {}

    async read(path : string) : Promise<string> {
        return readFile(this.located(path), "utf8");
    }

    // Several docs as one, each under its own path, in the order given.
    async joined(paths : Array<string>) : Promise<string> {
        const docs = await Promise.all(paths.map(async path => `<!-- ${path} -->\n${await this.read(path)}`));
        return docs.join("\n\n");
    }

    async list() : Promise<Array<string>> {
        const entries = await readdir(this.directory, { recursive: true, withFileTypes: true });
        return entries
            .filter(entry => entry.isFile() && entry.name.endsWith(".md"))
            .map(entry => relative(this.directory, join(entry.parentPath, entry.name)).split(sep).join("/"))
            .sort();
    }

    private located(path : string) : string {
        const resolved = normalize(join(this.directory, path));
        if (! resolved.startsWith(this.directory + sep) || ! resolved.endsWith(".md")) {
            throw new Error(`No doc at "${path}"; list them with no path to see what there is`);
        }
        return resolved;
    }

}

export { PlatformDocs };
