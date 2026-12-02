import {afterEach, describe, expect, it} from "vitest";
import {Completions} from "../src/Completions";
import {ExtendedServicesClient} from "../src/ExtendedServicesClient";
import {answerJson, connectionTo, startFakeExtendedServices} from "./fakeExtendedServices";

const OUTPUT_SCHEMA = { type: "object", properties: { relevance: { type: "number" } }, required: ["relevance"] };

describe("Completions", () => {

    let service : Awaited<ReturnType<typeof startFakeExtendedServices>>;

    afterEach(async () => {
        await service?.close();
    });

    it("sends the request at its difficulty and returns only the output", async () => {
        service = await startFakeExtendedServices(answerJson(200, { output: { relevance: 0.8 }, model: "hidden", difficulty: "hard" }));

        const output = await new Completions(new ExtendedServicesClient(connectionTo(service.baseUrl))).complete({
            instructions: "Score relevance.", input: { title: "Rates rise" }, outputSchema: OUTPUT_SCHEMA, difficulty: "hard",
        });

        expect(output).toEqual({ relevance: 0.8 });
        expect(service.received[0]).toMatchObject({
            path: "/agentic-actions",
            body: { instructions: "Score relevance.", input: { title: "Rates rise" }, outputSchema: OUTPUT_SCHEMA, difficulty: "hard" },
        });
    });

});
