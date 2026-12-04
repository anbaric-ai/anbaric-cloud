# Machine learning

> **Only available to apps hosted in Anbaric Cloud.** See
> [Anbaric Extended Services](README.md).

`MachineLearning` lets an app train its own models in Python, on machines sized
for the job, and use them from its state machines. It takes three steps:

1. **Prepare** a dataset from your app's records.
2. **Train** a model on it with your Python code. Training runs on GPUs when you
   need them, and every run makes a new **version** of the model.
3. **Infer** with a version, in your app.

Which model suits which problem (gradient-boosted trees, a multi-arm bandit, a
fine-tuned BERT) is covered, with complete examples, in
[Machine learning patterns](../patterns/ml/README.md).

## Your model's code

A model lives in your app, by default in `ml/<model>/`:

```
ml/lead-score/
├── train.py          # reads the dataset, saves weights
├── predict.py        # load(weights_dir) and predict(model, input)
└── requirements.txt  # what both need: scikit-learn, torch, transformers...
```

Both scripts can `import anbaric_ml`:

```python
import anbaric_ml

anbaric_ml.dataset()          # every record you prepared, one at a time
anbaric_ml.dataframe()        # the same as a pandas DataFrame (needs pandas)
anbaric_ml.hyperparameters()  # what you passed to train()
anbaric_ml.model_dir()        # where train.py saves its weights

anbaric_ml.report(step=epoch, loss=0.21, val_loss=0.25)  # how training is going
anbaric_ml.evaluate(y_true, y_pred, prefix="val_")       # accuracy, precision, recall and F1
```

### Reporting metrics

`report` records named numbers as training goes: give it a `step` (an epoch, a
round) and any metrics you like. `evaluate` scores predictions against the truth
and reports accuracy, precision, recall and F1: for the positive class when
there are two (`1` or `True`, or the one you name with `positive=`), and
averaged over the classes otherwise. Score data the model did not train on - a
held-out slice - and name it apart with `prefix="val_"`.

Each version keeps the last value of every metric and its values by step. They
are in `versions()`, and the console's **Machine learning** page shows them
beside each version, with a curve for each metric reported more than once.

Whatever `train.py` leaves in `model_dir()` becomes the version's weights.
`predict.py` gets them back in the folder it is given:

```python
def load(weights_dir):
    return joblib.load(f"{weights_dir}/model.joblib")

def predict(model, input):
    return {"score": float(model.predict_proba([features(input)])[0][1])}
```

## 1. Prepare a dataset

```ts
import {DEFAULT_LABEL, MachineLearning} from "anbaric-extended-services";

const ml = new MachineLearning();
const prepared = await ml.prepare("leads", records);   // an array, or any (async) iterable
// { dataset: "leads", version: "20261202t101500-k3x9", parts: 1, records: 18234 }
```

Records are any JSON. They are uploaded in compressed parts as they are read,
so a dataset can be far larger than your app's memory: pass an async iterable
that reads from your database a page at a time. Each `prepare` makes a new
version of the dataset, and training uses the latest unless you name one.

## 2. Train

```ts
const run = await ml.train("lead-score", {
    dataset: "leads",
    instance: "cpu",                    // cpu, gpu or gpu-large
    hyperparameters: { maxDepth: 6 },
});
// { run: "a-produs-…", status: "starting", … }
```

Training takes minutes to hours, so `train` answers at once. Ask after the run
with `ml.run(run.run)`, from a state that waits for it (see
[Retraining as a state machine](../patterns/ml/README.md#retraining-as-a-state-machine)).
A run ends `completed`, with the `version` it made, or `failed`, with a
`failureReason` that ends with the last of what `train.py` printed before it
failed. Print what you will want to know: the run's own log is not passed back
to your app.

| Option | What it does |
|---|---|
| `dataset`, `datasetVersion` | What to train on; the latest complete version unless one is named |
| `code` | The folder with `train.py`; `ml/<model>` unless given |
| `instance` | `cpu` for trees, small networks and bandits; `gpu` for fine-tuning BERT; `gpu-large` for larger models |
| `spot` | Cheaper machines that may be interrupted; your `train.py` should save checkpoints to resume from |
| `maxRuntimeSeconds` | The longest a run may take; four hours unless given, a day at most |
| `hyperparameters` | Any JSON values, read back with `anbaric_ml.hyperparameters()` |

## 3. Infer

```ts
const { score } = await ml.infer<{ score : number }>("lead-score", lead);
```

`infer` loads the model once, in a Python process beside your app, and keeps it
loaded. With no options it uses the model's **default** version: the one
labelled `default`, or the latest while none is. Ask for a `version` or a
`label` to use another. Whenever the default or a label moves, a running app
moves onto that version within a minute, without a restart.

## Versions, labels and the default

```ts
await ml.models();                                     // the app's models, with their labels
await ml.versions("lead-score");                       // every version, its metrics, and what each label points at
await ml.promote("lead-score", run.version!, DEFAULT_LABEL);  // make a version the default
await ml.removeLabel("lead-score", DEFAULT_LABEL);     // back to the latest
await ml.promote("lead-score", run.version!, "canary");       // any other label
```

Until a version is made the default, every new run's version is used as soon as
it trains. Once one is, new versions wait until you promote them: compare a new
version's metrics with the default's and promote it if it is better, by hand on
the console's **Machine learning** page (**Make default**) or in a state machine
(see [retraining](../patterns/ml/README.md)). Rolling back is making the previous
version the default again.

## Instance sizes

Inference runs in your app, so the app needs Python, the libraries and the
memory to hold the model. An app with an `ml/` folder gets Python and each
model's `requirements.txt` when it is deployed. **Run it on an ML instance**:

| Size | For |
|---|---|
| `ml` (ML Optimized) | Bandits, gradient-boosted trees, small networks, and BERT-sized models predicting one item at a time |
| `ml_xl` (ML Optimized XL) | Larger models, predicting in big batches, or several models in one app |

```bash
anbaric app set --size ml
```

The `small` and `large` sizes are too small to load a model, and a deploy of an
ML app on one says so.

## Usage

Training is charged by the minute on each class of machine, from the first
minute. What you keep (datasets, code, weights and checkpoints) is charged by
the GB a month, on the month's average rounded up to a whole GB, and stays until
you delete it. There is no free tier for either. Inference is part of your
app's ML instance and costs nothing more.
