import {ExtendedServicesClient} from "./ExtendedServicesClient.js";

/* How hard a completion is. The service chooses a model to suit: easy is
   fast and cheap, expert is the most capable and thinks hardest. Easy counts
   as 1 credit, medium as 2, hard as 4 and expert as 8. */
type Difficulty = "easy" | "medium" | "hard" | "expert";

/* A PDF the model reads alongside the input, as base64. */
type CompletionAttachment = {
    fileName : string,
    contentType : "application/pdf",
    data : string,
};

type CompletionRequest = {
    instructions : string,
    input? : unknown,
    inputSchema? : object,
    outputSchema : object,
    difficulty? : Difficulty,
    attachments? : Array<CompletionAttachment>,
};

/* LLM completions with structured output: instructions and input in, JSON
   conforming to the output schema back. Medium is the difficulty when none
   is given. */
class Completions {

    constructor(private client : ExtendedServicesClient = new ExtendedServicesClient()) {
    }

    async complete<T = Record<string, any>>(request : CompletionRequest) : Promise<T> {
        const result = await this.client.postJson<{ output : T }>("/agentic-actions", request);
        return result.output;
    }

}

export { Completions };
export type { CompletionAttachment, CompletionRequest, Difficulty };
