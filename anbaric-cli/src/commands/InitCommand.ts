import {existsSync} from "node:fs";
import {mkdir, writeFile} from "node:fs/promises";
import {basename, dirname, join, relative, resolve} from "node:path";
import {isValidAppName, toAppName} from "../AppConfig";
import {cliVersion} from "../cliVersion";
import {DEFAULT_PROJECT_PORT, projectTemplate} from "../projectTemplate";
import {bold, check, cross, dim, red} from "../ui/Ansi";

type InitOptions = {
    name? : string,
    port? : number,
    force? : boolean,
};

class InitCommand {

    constructor(
        private options : InitOptions = {},
        private anbaricVersion : string | undefined = cliVersion(),
    ) {}

    async run(directory : string = ".") : Promise<number> {
        const projectDir = resolve(directory);
        const files = projectTemplate({
            name: this.resolveName(projectDir),
            port: this.resolvePort(),
            anbaricVersion: this.resolveAnbaricVersion(),
        });

        const clashes = Array.from(files.keys()).filter((path) => existsSync(join(projectDir, path)));
        if (clashes.length > 0 && ! this.options.force) {
            console.error(red(`${cross} Not writing anything: these files already exist in ${projectDir}`));
            clashes.forEach((path) => console.error(red(`    ${path}`)));
            console.error(dim("  Pass --force to overwrite them."));
            return 1;
        }

        for (const [path, contents] of files) {
            const target = join(projectDir, path);
            await mkdir(dirname(target), { recursive: true });
            await writeFile(target, contents);
            console.log(`${check} ${path}`);
        }

        this.printNextSteps(projectDir);
        return 0;
    }

    private resolveName(projectDir : string) : string {
        if (this.options.name === undefined) return toAppName(basename(projectDir)) ?? "app";
        if (isValidAppName(this.options.name)) return this.options.name;
        throw new Error(`Invalid app name "${this.options.name}": app names may only contain lowercase letters, numbers, "-" and "_"`);
    }

    private resolvePort() : number {
        const port = this.options.port ?? DEFAULT_PROJECT_PORT;
        if (Number.isInteger(port) && port > 0 && port < 65536) return port;
        throw new Error(`Invalid internal port "${port}": expected a number between 1 and 65535`);
    }

    private resolveAnbaricVersion() : string {
        if (this.anbaricVersion) return this.anbaricVersion;
        throw new Error("Could not read this anbaric-cli's version, so cannot choose the anbaric version for the new app");
    }

    private printNextSteps(projectDir : string) {
        const changeDirectory = this.pathToShow(projectDir);

        console.log(`\n${bold("Next steps")}`);
        if (changeDirectory) console.log(`  cd ${changeDirectory.includes(" ") ? `"${changeDirectory}"` : changeDirectory}`);
        console.log("  npm install");
        console.log(`  npm start              ${dim("runs src/main.ts with tsx")}`);
        console.log(`  anbaric app deploy     ${dim("when it works locally")}`);
    }

    private pathToShow(projectDir : string) : string {
        const fromHere = relative(process.cwd(), projectDir);
        return fromHere.startsWith("..") ? projectDir : fromHere;
    }

}

export { InitCommand };
export type { InitOptions };
