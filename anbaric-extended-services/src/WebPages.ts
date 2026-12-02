import {ExtendedServicesClient} from "./ExtendedServicesClient.js";

type PageOptions = {
    /* A CSS selector to wait for before the page is read, for pages that
       draw their content after loading. */
    readySelector? : string,
    /* Only the part of the page this CSS selector matches. */
    selector? : string,
    /* The whole document as served, rather than its body cleaned to text. */
    raw? : boolean,
    timeoutMs? : number,
    /* Splits one host into separately remembered sites, for hosts that serve
       very different properties under one name. */
    domainId? : string,
};

type Page = {
    url : string,
    html : string,
    status : number,
    fetchedAt : string,
};

type DownloadOptions = {
    /* What to click to start the download, when the url is a page with a
       download button rather than the file itself. */
    clickSelector? : string,
    timeoutMs? : number,
    settleMs? : number,
};

type DownloadedFile = {
    url : string,
    contents : Uint8Array,
    contentType : string,
    fileName? : string,
};

/* Smart web page retrieval: reads a page however it has to be read - many
   sites refuse a plain request - and hands back its content. By default the
   body is cleaned to the text that matters, the form that suits a language
   model. Each page read or file downloaded counts as one smart web read. */
class WebPages {

    constructor(private client : ExtendedServicesClient = new ExtendedServicesClient()) {
    }

    async fetch(url : string, options : PageOptions = {}) : Promise<Page> {
        const page = await this.client.postJson<Page>("/html", { ...options, url });
        return { url: page.url, html: page.html, status: page.status, fetchedAt: page.fetchedAt };
    }

    async download(url : string, options : DownloadOptions = {}) : Promise<DownloadedFile> {
        const response = await this.client.post("/download", { ...options, url });
        const disposition = response.headers.get("content-disposition") ?? "";
        const fileName = /filename="([^"]+)"/.exec(disposition)?.[1];

        return {
            url: response.headers.get("x-anbaric-source-url") ?? url,
            contents: new Uint8Array(await response.arrayBuffer()),
            contentType: response.headers.get("content-type") ?? "application/octet-stream",
            ...(fileName ? { fileName } : {}),
        };
    }

}

export { WebPages };
export type { DownloadedFile, DownloadOptions, Page, PageOptions };
