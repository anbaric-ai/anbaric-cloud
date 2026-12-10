# LLM completions

> **Only available to apps hosted in Anbaric Cloud.** See
> [Anbaric Extended Services](README.md).

`Completions` runs a language model against your instructions and input and
returns JSON that conforms to your output schema. You say how hard the task is
and the service chooses a model to suit, so you bring no model provider key.

## A completion

```ts
import {Completions} from "anbaric-extended-services";

const scored = await new Completions().complete<{ relevance : number }>({
    instructions: "Score how relevant the article is to UK energy policy, from 0 to 1.",
    input: { title, body },
    outputSchema: {
        type: "object",
        properties: { relevance: { type: "number", minimum: 0, maximum: 1 } },
        required: ["relevance"],
    },
    difficulty: "easy",
});
```

| Field | What it is |
|---|---|
| `instructions` | What the model is to do |
| `input` | What it does it to: a string or any JSON value |
| `inputSchema` | Optional; the input is checked against it before the model is called |
| `outputSchema` | The JSON Schema the answer must conform to |
| `difficulty` | `easy`, `medium`, `hard` or `expert`; medium when not given |
| `attachments` | PDFs the model reads with the input: `{ fileName, contentType: "application/pdf", data }`, with `data` as base64 |

## Choosing a difficulty

| Difficulty | Credits | Suits |
|---|---|---|
| `easy` | 1 | Classifying, extracting fields, short summaries, scoring at volume |
| `medium` | 2 | Most reasoning over a document; the default |
| `hard` | 4 | Multi-step reasoning, long or subtle documents |
| `expert` | 8 | The hardest analysis, where a wrong answer is costly; slower, as the model thinks longer |

Start easy for anything you run at volume, and move up only when the results
need it. Calling a tool or correcting an answer to fit the schema is another
completion, at the same difficulty.

## As an agent

`ExtendedServicesAgent` is an agent whose completions run here, so it plugs into
`RemoteLLMAgenticAction` like any other agent (see [AI agents](../features/ai-agents.md)):

```ts
import {RemoteLLMAgenticAction} from "anbaric";
import {ExtendedServicesAgent} from "anbaric-extended-services";

const triager = new ExtendedServicesAgent("triager", "support", "easy");

const triage = new RemoteLLMAgenticAction(
    "Triage the ticket",
    triager,
    [{ role: "system", content: "Decide the priority of the support ticket from its subject." }],
    { type: "object", properties: { priority: { type: "string", enum: ["low", "high"] } } },
);
```
