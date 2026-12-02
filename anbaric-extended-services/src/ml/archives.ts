import {spawn} from "node:child_process";

const run = (command : string, args : Array<string>) : Promise<void> =>
    new Promise((resolve, reject) => {
        const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
        let problem = "";
        child.stderr.on("data", chunk => { problem += chunk; });
        child.on("exit", code => code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} failed: ${problem.trim() || `exit ${code}`}`)));
        child.on("error", reject);
    });

/* A folder as a gzipped tar, leaving out what is rebuilt rather than shipped. */
const packFolder = (folder : string, tarball : string) : Promise<void> =>
    run("tar", ["--exclude", "__pycache__", "--exclude", ".venv", "--exclude", "node_modules", "-czf", tarball, "-C", folder, "."]);

const unpackInto = (tarball : string, folder : string) : Promise<void> =>
    run("tar", ["-xzf", tarball, "-C", folder]);

export { packFolder, unpackInto };
