import {Agent, AgentRequest} from "anbaric-tsapi";
import {Completions, Difficulty} from "./Completions.js";

const DEFAULT_INSTRUCTIONS = "Produce output conforming to the schema.";

/* The functional half of an agent backed by Extended Services completions:
   the request's system messages become the instructions, the rest the input,
   and the schema-conforming output comes back as the properties to write. */
class ExtendedServicesAgentClient extends Agent.Client {

    constructor(private difficulty? : Difficulty,
                private completions : Completions = new Completions()) {
        super();
    }

    async generate(request : AgentRequest) : Promise<Record<string, any>> {
        const instructions = request.messages.filter(message => message.role === "system")
            .map(message => message.content).join("\n\n") || DEFAULT_INSTRUCTIONS;
        const input = request.messages.filter(message => message.role !== "system");

        return this.completions.complete({ instructions, input, outputSchema: request.outputSchema, difficulty: this.difficulty });
    }

}

/* A light agent whose completions run on Anbaric Extended Services, for use
   with RemoteLLMAgenticAction. */
class ExtendedServicesAgent extends Agent {

    constructor(id : string, role : string, difficulty? : Difficulty, completions : Completions = new Completions()) {
        super(id, role, new ExtendedServicesAgentClient(difficulty, completions));
    }

}

export { ExtendedServicesAgent, ExtendedServicesAgentClient };
