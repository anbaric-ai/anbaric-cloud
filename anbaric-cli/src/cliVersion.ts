import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const cliVersion = () : string | undefined => {

    try {
        return JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")).version;
    } catch {
        return undefined;
    }
};

export { cliVersion };
