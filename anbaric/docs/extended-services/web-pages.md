# Smart web page retrieval

> **Only available to apps hosted in Anbaric Cloud.** See
> [Anbaric Extended Services](README.md).

`WebPages` reads a web page however it has to be read and hands back its
content. Many sites refuse a plain request or draw their content in the
browser; retrieval adapts to the site, and remembers what each site needs, so
your app only asks for the page.

## Reading a page

```ts
import {WebPages} from "anbaric-extended-services";

const pages = new WebPages();
const page = await pages.fetch("https://example.com/news");

page.html;       // the page's body, cleaned to the text that matters
page.status;     // the HTTP status the site answered with
page.fetchedAt;  // when it was read, as an ISO timestamp
```

By default the body is cleaned of scripts, styles and other non-text nodes,
which is the form that suits a language model. The options:

| Option | What it does |
|---|---|
| `readySelector` | Waits for this CSS selector before reading, for pages that draw their content after loading |
| `selector` | Returns only the part of the page this CSS selector matches |
| `raw` | Returns the whole document as served, rather than the cleaned body |
| `timeoutMs` | The longest to wait for the page |
| `domainId` | Treats parts of one host as separate sites, for hosts that serve very different properties under one name |

## Downloading a file

```ts
const file = await pages.download("https://example.com/reports", { clickSelector: "#download-csv" });

file.contents;     // the bytes, as a Uint8Array
file.contentType;  // e.g. text/csv
file.fileName;     // the name the site gave it, when it gave one
```

Pass the file's own address, or a page and the `clickSelector` of the button
that starts the download.

## Usage

Each page read or file downloaded is one web read. A read that fails counts
nothing.
