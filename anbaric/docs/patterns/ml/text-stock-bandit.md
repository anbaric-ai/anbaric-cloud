# Text-heavy, little data to start with: stock BERT with a bandit head

> [Machine learning patterns](README.md). **Anbaric Cloud only.**

**Use when** the signal is in prose but you are starting out, with little or no
labelled data: a new client brief, a new kind of document. A sentence-embedding
model that has already been trained on a great deal of text gives each document
a meaningful vector straight away. A bandit head learns, from the first few
outcomes, which kinds of document pay off.

Nothing is fine-tuned, so training is quick on a `cpu` instance. When you have
gathered thousands of outcomes, move to
[fine-tuned BERT with a bandit head](text-fine-tuned-bandit.md).

The example decides whether an article is worth sending to a client (arms
`send` and `skip`), with a reward of 1 when the client found it useful.

## Records

```ts
await ml.prepare("brief-decisions", sent.map(decision => ({
    text: decision.text, arm: decision.arm, propensity: decision.propensity, reward: decision.useful ? 1 : 0,
})));
```

A bandit can start with no outcomes at all. Prepare whatever decisions you
have, even a handful, and it explores until the rewards come in.

## `ml/brief-picker/linucb.py`

The same as in the [structured bandit](structured-bandit.md#mlfollow-uplinucbpy),
`replay` included. Copy it into this folder.

## `ml/brief-picker/train.py`

The encoder is saved with the weights, so the app never downloads it at run time.
With 50 decisions or more, a fifth are held out and replayed, as in the
[structured bandit](structured-bandit.md#mlfollow-uptrainpy), to report
`mean_reward` beside `logged_mean_reward`; the bandit saved is fitted on them all.

```python
import random
import anbaric_ml
import linucb
from sentence_transformers import SentenceTransformer

params = anbaric_ml.hyperparameters()
arms = params.get("arms", ["send", "skip"])
model_dir = anbaric_ml.model_dir()

encoder = SentenceTransformer(params.get("encoder", "sentence-transformers/all-MiniLM-L6-v2"))
encoder.save(f"{model_dir}/encoder")


def fit(decisions):
    return linucb.fit(decisions, arms, encoder.encode(["dimensions"]).shape[-1], ridge=params.get("ridge", 1.0))


records = list(anbaric_ml.dataset())
vectors = encoder.encode([record["text"] for record in records], normalize_embeddings=True) if records else []
decisions = [(x, record["arm"], record.get("propensity"), record["reward"]) for x, record in zip(vectors, records)]
if len(decisions) >= 50:
    random.Random(0).shuffle(decisions)
    held_out = len(decisions) // 5
    anbaric_ml.report(**linucb.replay(fit(decisions[held_out:]), decisions[:held_out]))

linucb.save(fit(decisions), model_dir, alpha=params.get("alpha", 1.0), epsilon=params.get("epsilon", 0.1))
```

## `ml/brief-picker/predict.py`

```python
import torch
import linucb
from sentence_transformers import SentenceTransformer


def load(weights_dir):
    torch.set_num_threads(1)
    loaded = SentenceTransformer(f"{weights_dir}/encoder"), linucb.load(weights_dir)
    predict(loaded, {"text": "warm up"})
    return loaded


def predict(loaded, article):
    encoder, bandit = loaded
    return linucb.choose(bandit, encoder.encode([article["text"]], normalize_embeddings=True)[0])
```

## `ml/brief-picker/requirements.txt`

```
--extra-index-url https://download.pytorch.org/whl/cpu
torch
sentence-transformers>=3.0
numpy>=1.26
```

## Train and use it

```ts
await ml.train("brief-picker", { dataset: "brief-decisions", instance: "cpu" });

const { arm, propensity, expected } = await ml.infer<{ arm : string, propensity : number, expected : Record<string, number> }>(
    "brief-picker", { text: `${article.title}\n\n${article.body}` });
```

Retrain daily so each day's outcomes are learned from. The app needs the `ml`
instance size.
