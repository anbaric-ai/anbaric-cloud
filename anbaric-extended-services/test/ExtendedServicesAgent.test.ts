import {describe, expect, it, vi} from "vitest";
import {Completions} from "../src/Completions";
import {ExtendedServicesAgent} from "../src/ExtendedServicesAgent";

const mockCompletions = () => ({
    complete: vi.fn(async () => ({ sentiment: "positive" })),
}) as unknown as Completions & { complete : ReturnType<typeof vi.fn> };

const OUTPUT_SCHEMA = { type: "object", properties: { sentiment: { type: "string" } } };

describe("ExtendedServicesAgent", () => {

    it("turns system messages into instructions and the rest into input, at its difficulty", async () => {
        const completions = mockCompletions();
        const agent = new ExtendedServicesAgent("triager", "assistant", "easy", completions);

        const output = await agent.client.generate({
            messages: [
                { role: "system", content: "Classify sentiment." },
                { role: "user", content: "lovely" },
            ],
            outputSchema: OUTPUT_SCHEMA,
        } as any);

        expect(output).toEqual({ sentiment: "positive" });
        expect(completions.complete).toHaveBeenCalledExactlyOnceWith({
            instructions: "Classify sentiment.",
            input: [{ role: "user", content: "lovely" }],
            outputSchema: OUTPUT_SCHEMA,
            difficulty: "easy",
        });
    });

    it("asks for schema-conforming output when it has no instructions of its own", async () => {
        const completions = mockCompletions();

        await new ExtendedServicesAgent("triager", "assistant", undefined, completions).client.generate({
            messages: [{ role: "user", content: "lovely" }], outputSchema: OUTPUT_SCHEMA,
        } as any);

        expect(completions.complete.mock.calls[0][0].instructions).toBe("Produce output conforming to the schema.");
    });

});
