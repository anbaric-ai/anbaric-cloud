import {createServer, IncomingHttpHeaders, Server, ServerResponse} from "node:http";
import {AddressInfo} from "node:net";

type Received = {
    method : string,
    path : string,
    headers : IncomingHttpHeaders,
    body : any,
};

type Answer = (path : string, body : any, response : ServerResponse) => void;

const answerJson = (status : number, body : unknown) : Answer => (_path, _body, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
};

/* A stand-in for the service on an ephemeral port, recording what it was sent. */
const startFakeExtendedServices = async (answer : Answer) => {
    const received : Array<Received> = [];
    const server : Server = createServer((request, response) => {
        const chunks : Array<Buffer> = [];
        request.on("data", chunk => chunks.push(chunk));
        request.on("end", () => {
            const body = JSON.parse(Buffer.concat(chunks).toString() || "{}");
            received.push({ method: request.method ?? "", path: request.url ?? "", headers: request.headers, body });
            answer(request.url ?? "", body, response);
        });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));

    return {
        baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        received,
        close: () => new Promise<void>(resolve => server.close(() => resolve())),
    };
};

const connectionTo = (baseUrl : string) => ({ baseUrl, tenant: "acme", app: "news-sweep", key: "k1.app-key" });

export { answerJson, connectionTo, startFakeExtendedServices };
