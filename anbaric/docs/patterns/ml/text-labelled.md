# Text-heavy, well labelled: BERT fine-tuned with a classifier head

> [Machine learning patterns](README.md). **Anbaric Cloud only.**

**Use when** the signal is in prose and you have thousands of examples with the
answer known: articles marked relevant or not, tickets with their category,
emails with their intent.

A pretrained BERT-family encoder already understands language. Fine-tuning it,
with a small classifier on top, teaches it your categories. This example uses
DistilBERT, which is nearly as accurate as BERT-base at twice the speed. Train
on a `gpu` instance; predicting one item at a time is quick enough on the `ml`
instance.

The example classifies articles as `relevant` or `irrelevant` to a client's
brief, and the score is the probability of `relevant`.

## Records

```ts
await ml.prepare("articles", reviewed.map(article => ({
    title: article.title, body: article.body, label: article.relevant ? "relevant" : "irrelevant",
})));
```

## `ml/relevance/text.py`

```python
def text_of(article):
    return f"{article.get('title', '')}\n\n{article.get('body', '')}"
```

## `ml/relevance/train.py`

A fifth of the articles are held out. Each epoch reports the training `loss`
and the held-out `val_loss`, which draw the version's curves: a `val_loss` that
rises while `loss` falls means more epochs are only memorising. At the end, the
held-out articles are classified and scored with `evaluate`, `relevant` being
the positive class. With more than two labels, leave out `positive` to average
over them.

```python
import anbaric_ml
from datasets import Dataset
from transformers import AutoModelForSequenceClassification, AutoTokenizer, Trainer, TrainerCallback, TrainingArguments
from text import text_of


class ReportEachEpoch(TrainerCallback):

    def on_log(self, args, state, control, logs=None, **kwargs):
        epoch = round(state.epoch or 0)
        if "loss" in logs:
            anbaric_ml.report(step=epoch, loss=logs["loss"])
        if "eval_loss" in logs:
            anbaric_ml.report(step=epoch, val_loss=logs["eval_loss"])


params = anbaric_ml.hyperparameters()
base = params.get("baseModel", "distilbert-base-uncased")
labels = params.get("labels", ["irrelevant", "relevant"])

records = list(anbaric_ml.dataset())
tokenizer = AutoTokenizer.from_pretrained(base)
data = Dataset.from_dict({
    "text": [text_of(record) for record in records],
    "label": [labels.index(record["label"]) for record in records],
}).train_test_split(test_size=0.2, seed=0)
data = data.map(lambda batch: tokenizer(batch["text"], truncation=True, max_length=256), batched=True)

model = AutoModelForSequenceClassification.from_pretrained(
    base, num_labels=len(labels), id2label=dict(enumerate(labels)), label2id={label: index for index, label in enumerate(labels)})

trainer = Trainer(
    model=model,
    args=TrainingArguments(
        output_dir="/tmp/relevance",
        num_train_epochs=params.get("epochs", 3),
        learning_rate=params.get("learningRate", 2e-5),
        per_device_train_batch_size=16,
        eval_strategy="epoch",
        logging_strategy="epoch",
        save_strategy="no",
        report_to=[],
    ),
    train_dataset=data["train"],
    eval_dataset=data["test"],
    processing_class=tokenizer,
    callbacks=[ReportEachEpoch()],
)
trainer.train()

held_out = trainer.predict(data["test"])
anbaric_ml.evaluate([labels[index] for index in held_out.label_ids],
                    [labels[index] for index in held_out.predictions.argmax(-1)], positive="relevant", prefix="val_")

trainer.save_model(anbaric_ml.model_dir())
tokenizer.save_pretrained(anbaric_ml.model_dir())
```

## `ml/relevance/predict.py`

```python
import torch
from transformers import AutoModelForSequenceClassification, AutoTokenizer
from text import text_of


def load(weights_dir):
    torch.set_num_threads(1)
    model = AutoModelForSequenceClassification.from_pretrained(weights_dir)
    model.eval()
    loaded = AutoTokenizer.from_pretrained(weights_dir), model
    predict(loaded, {"title": "warm up", "body": ""})
    return loaded


def predict(loaded, article):
    tokenizer, model = loaded
    with torch.inference_mode():
        logits = model(**tokenizer(text_of(article), truncation=True, max_length=256, return_tensors="pt")).logits[0]
    scores = {model.config.id2label[index]: probability for index, probability in enumerate(torch.softmax(logits, -1).tolist())}
    return {"label": max(scores, key=scores.get), "score": scores.get("relevant", 0.0), "scores": scores}
```

## `ml/relevance/requirements.txt`

The extra index installs PyTorch's CPU build in your app, a fraction of the
size of the GPU one. Training already has PyTorch for its GPU.

```
--extra-index-url https://download.pytorch.org/whl/cpu
torch
transformers>=4.46
datasets>=3.0
accelerate>=1.0
```

## Train and use it

```ts
await ml.train("relevance", { dataset: "articles", instance: "gpu", hyperparameters: { epochs: 3 } });

const { score } = await ml.infer<{ score : number }>("relevance", article);
```

With tens of thousands of examples, try `bert-base-uncased` as `baseModel` for
a little more accuracy, at twice the inference time. With only a few hundred
labelled examples, start with [stock BERT and a bandit head](text-stock-bandit.md)
instead.
