# Machine learning patterns

> Uses [machine learning](../../extended-services/machine-learning.md) from
> Anbaric Extended Services, **only available to apps hosted in Anbaric Cloud**.

Asked for a score (lead scoring, the relevance of an article, the priority of a
ticket), you are choosing a model. Two questions settle which:

- **What is the input?** *Structured* means fields: numbers, categories, dates.
  *Text-heavy* means the signal is mostly in prose: an article, an email, a
  description.
- **What is the feedback?** *Well labelled* means plenty of examples with the
  right answer already known. *Sparse* means you learn the answer only for
  what you act on: the lead you called converted or didn't, the article you
  showed was read or wasn't.

| Input | Feedback | Pattern |
|---|---|---|
| Structured | Well labelled | [Gradient-boosted trees](structured-labelled.md), or an MLP |
| Structured | Sparse | [Multi-arm bandit](structured-bandit.md) |
| Text-heavy | Well labelled | [BERT, fine-tuned, with a classifier head](text-labelled.md) |
| Text-heavy | Lots of examples, sparse feedback | [BERT, fine-tuned, with a bandit head](text-fine-tuned-bandit.md) |
| Text-heavy | Little data to start with | [Stock BERT with a bandit head](text-stock-bandit.md) |

These are starting points that work, not the only answers: design your own
model when the problem calls for it. Whatever you build has the same shape: a
`train.py` and a `predict.py` in `ml/<model>/`, trained by a state machine and
called from your actions.

**Tell the user before you build:**

- **The app must run on an ML instance.** Inference runs inside the app, and
  `small` and `large` instances are too small to load a model. Move it with
  `anbaric app set --size ml` (or the `anbaric_app_configure` tool), after
  telling the user what ML Optimized costs a month. Use `ml_xl` only for large
  models, big batches, or several models in one app.
- **Training is charged by the minute,** more on a GPU. Use `cpu` unless the
  pattern says otherwise.

## Retraining as a state machine

Training is slow, so it belongs in a state machine. This one prepares the data,
trains, compares the new version's metrics with the default version's, and makes
it the default only if it is better. Schedule it to run nightly or weekly with
the [job run scheduler](../../features/scheduled-runs.md).

```ts
// src/retraining.ts
import {Action, Code, JobRunScheduler, PropertyDefinition, Schedule, State, StateMachine, Terminal, Transition} from "anbaric";
import {DEFAULT_LABEL, MachineLearning} from "anbaric-extended-services";
import {labelledLeads} from "./data";

const MODEL = "lead-score";
const METRIC = "val_auc";
const ml = new MachineLearning();
const trainer = new Code("retraining");

const prepare = new Action("Prepare the dataset", trainer);
prepare.longRunning = true;
prepare.run = async () => {
    const prepared = await ml.prepare("leads", labelledLeads());
    return new Map([["datasetVersion", prepared.version]]);
};

const train = new Action("Start training", trainer);
train.predicate = async (job) => ! await job.properties.has("run");
train.run = async (job) => {
    const run = await ml.train(MODEL, { dataset: "leads", datasetVersion: await job.properties.get("datasetVersion"), instance: "cpu" });
    return new Map([["run", run.run]]);
};

/* Asked every pass while training; writing when it asked keeps the job coming
   back until the run ends. */
const checkRun = new Action("Check the training run", trainer);
checkRun.run = async (job) => {
    const run = await ml.run(await job.properties.get("run"));
    return new Map<string, unknown>([["runStatus", run.status], ["checkedAt", new Date().toISOString()],
        ...(run.version ? [["version", run.version]] as const : [])]);
};

const evaluate = new Action("Compare with the default", trainer);
evaluate.run = async (job) => {
    const { versions, labels } = await ml.versions(MODEL);
    const metricOf = (version? : string) => versions.find(each => each.version === version)?.metrics?.final[METRIC];
    const candidate = metricOf(await job.properties.get("version"));
    const current = metricOf(labels.find(each => each.label === DEFAULT_LABEL)?.version);
    return new Map([["better", candidate !== undefined && (current === undefined || candidate > current)]]);
};

const promote = new Action("Make it the default", trainer);
promote.run = async (job) => {
    await ml.promote(MODEL, await job.properties.get("version"), DEFAULT_LABEL);
    return new Map([["promoted", true]]);
};

const retraining = new StateMachine("retraining", [
    new State("preparing", [prepare], [
        new Transition("training", async (job) => await job.properties.has("datasetVersion")),
    ]),
    new State("training", [train, checkRun], [
        new Transition("evaluating", async (job) => await job.properties.get("runStatus") === "completed"),
        new Transition("failed", async (job) => ["failed", "stopped"].includes(await job.properties.get("runStatus"))),
    ]),
    new State("evaluating", [evaluate], [
        new Transition("promoting", async (job) => await job.properties.get("better") === true),
        new Transition("kept", async (job) => await job.properties.get("better") === false),
    ]),
    new State("promoting", [promote], [
        new Transition("promoted", async (job) => await job.properties.get("promoted") === true),
    ]),
    new Terminal("promoted", Terminal.Outcome.SUCCESS),
    new Terminal("kept", Terminal.Outcome.SUCCESS),
    new Terminal("failed", Terminal.Outcome.FAILURE),
], "preparing", ["datasetVersion", "run", "runStatus", "checkedAt", "version", "better", "promoted"].map(name => new PropertyDefinition(name)));

JobRunScheduler.instance().schedule(retraining, new Schedule(Schedule.everyDay(), [{ hours: 2, minutes: 0 }]));

export {retraining};
```

`METRIC` is the one that matters for the pattern, as its `train.py` reports it:
`val_auc` for lead scores, `val_recall` when missing a relevant article is the
costly mistake, `mean_reward` for a bandit. For a metric where lower is better,
such as `val_rmse`, flip the comparison. Each version is measured on its own
held-out data, so the comparison is a fair guide rather than an exact one.

The first time, no version is the default, so the first version that reports the
metric becomes it. A version that reports no metric is never made the default,
and until one is, inference uses the latest version.

## Metrics and the default version

A `train.py` reports how training went with `anbaric_ml.report`, as named
numbers, and `anbaric_ml.evaluate`, which scores predictions against the truth
and reports accuracy, precision, recall and F1:

```python
anbaric_ml.report(step=epoch, loss=0.21, val_loss=0.25)
anbaric_ml.evaluate(true_labels, predicted_labels, prefix="val_")
```

With two classes, precision, recall and F1 are for the positive one (`1` or
`True`, or the one named by `positive=`); with more, they are averaged over the
classes. `prefix="val_"` names held-out scores apart from training ones. Report
once per epoch or round where training has them, so each metric draws a curve.

Each metric's last value is kept with the version the run makes. The console's
Machine learning page shows each version's metrics and curves, and
`ml.versions(MODEL)` returns them as `metrics.final` (each metric's last value)
and `metrics.history` (its values by step).

Inference that names no version or label uses the version labelled `"default"`,
and the latest version while none is. Make a version the default with
`ml.promote(MODEL, version, DEFAULT_LABEL)` or "Make default" on the console's
Machine learning page, and go back to the latest with
`ml.removeLabel(MODEL, DEFAULT_LABEL)`. Running apps pick up the change within a
minute, with no redeploy.

## Keeping inference fast

The first `infer` for a model loads it, which can take seconds. After that the
model stays loaded, and a prediction is one message to Python and back, so its
speed is your `predict()`. Write `predict.py` so the work happens once:

- **Do everything expensive in `load()`:** read the weights, build the
  tokenizer, set up the model. `predict()` should do no file or network I/O and
  never load anything.
- **Warm the model in `load()`** with one throwaway prediction, so the first
  real request doesn't pay for lazy initialisation.
- **Match threads to the instance:** with PyTorch, call
  `torch.set_num_threads(1)` on `ml` and `torch.set_num_threads(4)` on `ml_xl`
  in `load()`. More threads than vCPUs makes predictions slower.
- **Predict in inference mode:** `model.eval()` once in `load()`, and wrap
  each prediction in `with torch.inference_mode():`.
- **Keep text short:** truncate to what the model needs (256 tokens in the
  examples).
- **Return plain values:** `float(...)`, `str(...)`, lists and dicts. Never
  NaN or infinity, and not numpy types.
- **For a bigger, slower model,** quantise it in `load()` for about twice the
  speed on CPU, at a small cost in accuracy:
  `model = torch.quantization.quantize_dynamic(model, {torch.nn.Linear}, dtype=torch.qint8)`.

Warm predictions take well under 5 ms for trees and bandits, and roughly 20 to
80 ms for a DistilBERT or MiniLM model on `ml`. To spare the first user the load,
call `infer` once when your app starts.

## Using a model from an action

```ts
const score = new Action("Score the lead", new Code("scoring"));
score.run = async (job) => {
    const lead = await job.properties.toMap();
    const { score } = await ml.infer<{ score : number }>("lead-score", Object.fromEntries(lead));
    return new Map([["score", score]]);
};
```

## Bandits learn from what they chose

A bandit chooses (which lead to call first, which article to show) and learns
from the outcome of its choice. To learn without bias it must know **how likely
it was to make each choice**, so every bandit's `predict` returns a
`propensity` with its choice. Keep both with the outcome, and train on that
log:

```ts
const { arm, propensity } = await ml.infer<{ arm : string, propensity : number }>("article-ranker", article);
return new Map<string, unknown>([["shownAs", arm], ["propensity", propensity]]);
// later, when the reader acts: new Map([["reward", clicked ? 1 : 0]])
```

Each record in a bandit's dataset is then `{ context, arm, propensity, reward }`.
The patterns' `train.py` weights each record by `1 / propensity`, so choices the
bandit seldom made are not under-learned, and keep a little exploration
(`epsilon`) so it never stops trying the alternatives.
