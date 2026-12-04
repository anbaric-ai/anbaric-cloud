# Text-heavy, lots of examples, sparse feedback: fine-tuned BERT with a bandit head

> [Machine learning patterns](README.md). **Anbaric Cloud only.**

**Use when** the signal is in prose and you have many examples, but the outcome
you care about is only known for what you act on. For example, a news monitor
has crawled a hundred thousand articles with their topics, but knows whether an
article was useful to a client only for the ones it sent.

Two parts, trained together:

1. **Fine-tune the encoder** on what you do have in quantity (here, each
   article's topic), so its embeddings separate your domain's articles well.
2. **Fit a bandit head** on those embeddings, from the decisions you made and
   their rewards. It learns which articles pay off and keeps exploring.

Train on a `gpu` instance; the app needs the `ml` instance size.

## Records

One dataset with both kinds of record: articles with a `topic` for the encoder,
and decisions with an `arm`, `propensity` and `reward` for the head. A record
may be both.

```ts
await ml.prepare("articles", [
    ...crawled.map(article => ({ text: `${article.title}\n\n${article.body}`, topic: article.topic })),
    ...sent.map(decision => ({ text: decision.text, arm: decision.arm, propensity: decision.propensity, reward: decision.useful ? 1 : 0 })),
]);
```

Here the arms are `send` and `skip`. Only sent articles get a reward, so the
head learns the value of sending, and its exploration keeps a few
borderline articles going out to learn from.

## `ml/article-picker/linucb.py`

The same as in the [structured bandit](structured-bandit.md#mlfollow-uplinucbpy),
`replay` included. Copy it into this folder.

## `ml/article-picker/embed.py`

```python
import torch


def embed(tokenizer, encoder, texts, batch_size=32):
    """Mean-pooled embeddings, one row per text, unit length."""
    rows = []
    with torch.inference_mode():
        for start in range(0, len(texts), batch_size):
            batch = tokenizer(texts[start:start + batch_size], truncation=True, max_length=256, padding=True, return_tensors="pt")
            batch = {name: tensor.to(encoder.device) for name, tensor in batch.items()}
            hidden = encoder(**batch).last_hidden_state
            mask = batch["attention_mask"].unsqueeze(-1)
            pooled = (hidden * mask).sum(1) / mask.sum(1)
            rows.append(torch.nn.functional.normalize(pooled, dim=-1).cpu())
    return torch.cat(rows).numpy()
```

## `ml/article-picker/train.py`

With 50 decisions or more, a fifth are held out and replayed against a head
fitted on the rest, as in the
[structured bandit](structured-bandit.md#mlfollow-uptrainpy), to report
`mean_reward` beside `logged_mean_reward`. The head saved is fitted on them all.

```python
import random
import anbaric_ml
import linucb
from datasets import Dataset
from transformers import AutoModel, AutoModelForSequenceClassification, AutoTokenizer, Trainer, TrainingArguments
from embed import embed

params = anbaric_ml.hyperparameters()
base = params.get("baseModel", "distilbert-base-uncased")
arms = params.get("arms", ["send", "skip"])
model_dir = anbaric_ml.model_dir()

records = list(anbaric_ml.dataset())
tokenizer = AutoTokenizer.from_pretrained(base)

topics = sorted({record["topic"] for record in records if record.get("topic")})
labelled = [record for record in records if record.get("topic")]
data = Dataset.from_dict({"text": [record["text"] for record in labelled], "label": [topics.index(record["topic"]) for record in labelled]})
data = data.map(lambda batch: tokenizer(batch["text"], truncation=True, max_length=256), batched=True)

classifier = AutoModelForSequenceClassification.from_pretrained(base, num_labels=len(topics))
Trainer(
    model=classifier,
    args=TrainingArguments(output_dir="/tmp/encoder", num_train_epochs=params.get("epochs", 2), learning_rate=2e-5,
                           per_device_train_batch_size=16, save_strategy="no", report_to=[]),
    train_dataset=data,
    processing_class=tokenizer,
).train()

classifier.save_pretrained(f"{model_dir}/encoder")
tokenizer.save_pretrained(f"{model_dir}/encoder")
encoder = AutoModel.from_pretrained(f"{model_dir}/encoder").to(classifier.device)
encoder.eval()


def fit(decisions):
    return linucb.fit(decisions, arms, encoder.config.hidden_size, ridge=params.get("ridge", 1.0))


outcomes = [record for record in records if "reward" in record]
vectors = embed(tokenizer, encoder, [record["text"] for record in outcomes]) if outcomes else []
decisions = [(x, record["arm"], record.get("propensity"), record["reward"]) for x, record in zip(vectors, outcomes)]
if len(decisions) >= 50:
    random.Random(0).shuffle(decisions)
    held_out = len(decisions) // 5
    anbaric_ml.report(**linucb.replay(fit(decisions[held_out:]), decisions[:held_out]))

linucb.save(fit(decisions), model_dir, alpha=params.get("alpha", 0.5), epsilon=params.get("epsilon", 0.05))
```

## `ml/article-picker/predict.py`

```python
import torch
from transformers import AutoModel, AutoTokenizer
import linucb
from embed import embed


def load(weights_dir):
    torch.set_num_threads(1)
    encoder = AutoModel.from_pretrained(f"{weights_dir}/encoder")
    encoder.eval()
    loaded = AutoTokenizer.from_pretrained(f"{weights_dir}/encoder"), encoder, linucb.load(weights_dir)
    predict(loaded, {"text": "warm up"})
    return loaded


def predict(loaded, article):
    tokenizer, encoder, bandit = loaded
    return linucb.choose(bandit, embed(tokenizer, encoder, [article["text"]])[0])
```

## `ml/article-picker/requirements.txt`

```
--extra-index-url https://download.pytorch.org/whl/cpu
torch
transformers>=4.46
datasets>=3.0
accelerate>=1.0
numpy>=1.26
```

## Train and use it

```ts
await ml.train("article-picker", { dataset: "articles", instance: "gpu" });

const { arm, propensity, expected } = await ml.infer<{ arm : string, propensity : number, expected : Record<string, number> }>(
    "article-picker", { text: `${article.title}\n\n${article.body}` });
// expected.send is the article's relevance score; arm says whether to send it
```

Retrain as rewards accumulate: daily for the head is cheap. The encoder only
needs fine-tuning again when the kind of article changes, so pass a
hyperparameter to skip that step on routine runs if training time matters.
