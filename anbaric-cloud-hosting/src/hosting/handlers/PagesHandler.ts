import {readFile} from "node:fs/promises";
import {Request} from "../Request";
import {RequestHandler} from "../RequestHandler";

const SCRIPT_URL_SHAPE = /^(\/(?!\/)|https:\/\/)[^\s"'<>]*$/;

/* Serves the console. An operator may name one script for the head of every
   page (ANBARIC_CONSOLE_SCRIPT_URL), a path on this host or an https url -
   analytics, say - which the console itself knows nothing about. */
class PagesHandler implements RequestHandler {

    private headScript : string;

    constructor(scriptUrl : string | undefined = process.env.ANBARIC_CONSOLE_SCRIPT_URL || undefined) {
        if (scriptUrl !== undefined && ! SCRIPT_URL_SHAPE.test(scriptUrl)) {
            throw new Error(`ANBARIC_CONSOLE_SCRIPT_URL "${scriptUrl}" must be a path on this host or an https url`);
        }

        this.headScript = scriptUrl === undefined ? "" : `<script src="${scriptUrl}"></script>`;
    }

    async handle(request : Request) : Promise<void> {
        if (request.method === "GET" && !request.id) return this.serve(request);
        request.notFound();
    }

    async serve(request : Request) : Promise<void> {
        let page : Buffer;
        try {
            page = await readFile(new URL("../pages/platform-ui.html", import.meta.url));
        } catch {
            return request.reply(501, { error: "The platform UI has not been built - run npm run build in anbaric-cloud-hosting/ui" });
        }

        request.replyHtml(this.headScript ? Buffer.from(page.toString("utf-8").replace("<head>", `<head>${this.headScript}`)) : page);
    }

}

export { PagesHandler }
