# Anbaric Extended Services

> **Only available to apps hosted in Anbaric Cloud.** Extended Services run
> beside your tenant in Anbaric Cloud and are reached over its private network.
> An app running on your laptop, or hosted anywhere else, cannot call them; a
> call made there fails with a message saying so.

Extended Services are capabilities your app can use without bringing its own
accounts, keys or infrastructure:

- [Smart web page retrieval](web-pages.md): read a web page or download a file,
  including from sites that turn away ordinary requests.
- [LLM completions](completions.md): instructions and input in, JSON that
  conforms to your schema out, at the difficulty the task needs.
- [Machine learning](machine-learning.md): prepare a dataset from your app's
  records, train your own Python models on machines sized for the job, and
  infer with them in your app.

## Using them

Install the package in your app:

```bash
npm install anbaric-extended-services
```

There is nothing to configure. When your app is deployed to Anbaric Cloud, the
platform tells it where the services are, which tenant it belongs to, and gives
it a key of its own. Every call is made as your app and counted against your
tenant.

```ts
import {Completions, WebPages} from "anbaric-extended-services";

const page = await new WebPages().fetch("https://example.com/news");
const summary = await new Completions().complete({
    instructions: "Summarise the article in two sentences.",
    input: page.html,
    outputSchema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] },
    difficulty: "easy",
});
```

## Usage

Usage is measured in four units, which you can see on your tenant's costs page:

- **Web reads**: each page fetched or file downloaded.
- **LLM credits**: an easy completion is 1 credit, medium is 2, hard is 4 and expert is 8.
- **Training minutes**: machine learning training, by the minute on each class
  of machine. Inference is part of your app's instance.
- **Storage**: what you keep for machine learning, by the GB a month.

On a pay-as-you-go plan, a daily Free Tier of web reads and LLM credits is
included, and each day's use beyond it is charged. Training and storage have no
free tier.

## Developing locally

Because the services only answer apps in Anbaric Cloud, keep calls to them
behind an action you can replace in tests and local runs, as
[Testing your app](../patterns/testing.md) describes.
