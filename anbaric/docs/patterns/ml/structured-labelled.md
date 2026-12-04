# Structured data, well labelled: gradient-boosted trees

> [Machine learning patterns](README.md). **Anbaric Cloud only.**

**Use when** the input is fields (numbers, categories) and you have plenty of
examples with the answer known: leads that did or didn't convert, invoices that
were or weren't paid late.

Gradient-boosted trees are the strongest general choice for this. They need
little data preparation, train in seconds to minutes on a `cpu` instance, and
predict in microseconds. An MLP (a small neural network) is the alternative
when you have a great deal of data; see the end of this page.

The example scores leads: the probability that a lead converts.

## Records

Prepare one record per lead whose outcome you know:

```ts
await ml.prepare("leads", leads.map(lead => ({
    employees: lead.employees, pageViews: lead.pageViews, daysSinceSignup: lead.daysSinceSignup,
    industry: lead.industry, source: lead.source, country: lead.country,
    converted: lead.converted,
})));
```

## `ml/lead-score/features.py`

Shared by training and prediction, so a lead is described the same way to both:

```python
import pandas

NUMERIC = ["employees", "pageViews", "daysSinceSignup"]
CATEGORICAL = ["industry", "source", "country"]


def frame(records):
    rows = pandas.DataFrame.from_records(records).reindex(columns=CATEGORICAL + NUMERIC)
    for column in NUMERIC:
        rows[column] = pandas.to_numeric(rows[column], errors="coerce")
    for column in CATEGORICAL:
        rows[column] = rows[column].fillna("unknown").astype(str)
    return rows
```

## `ml/lead-score/train.py`

A fifth of the leads are held out of training to measure the model on, and the
model trained on the rest is the one saved. The held-out scores are reported
with the version: `val_auc` for how well it ranks leads, and accuracy,
precision, recall and F1 of calling a lead with a score of 0.5 or more a
conversion.

```python
import joblib
import anbaric_ml
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import train_test_split
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OrdinalEncoder
from features import CATEGORICAL, frame

records = list(anbaric_ml.dataset())
params = anbaric_ml.hyperparameters()

features = frame(records)
converted = [1 if record["converted"] else 0 for record in records]
train_x, test_x, train_y, test_y = train_test_split(features, converted, test_size=0.2, random_state=0, stratify=converted)

categories = ColumnTransformer(
    [("categories", OrdinalEncoder(handle_unknown="use_encoded_value", unknown_value=-1, encoded_missing_value=-1), CATEGORICAL)],
    remainder="passthrough",
)
model = make_pipeline(categories, HistGradientBoostingClassifier(
    categorical_features=list(range(len(CATEGORICAL))),
    max_depth=params.get("maxDepth", 6),
    learning_rate=params.get("learningRate", 0.1),
    max_iter=params.get("iterations", 300),
))
model.fit(train_x, train_y)

anbaric_ml.report(val_auc=roc_auc_score(test_y, model.predict_proba(test_x)[:, 1]))
anbaric_ml.evaluate(test_y, model.predict(test_x), prefix="val_")
joblib.dump(model, f"{anbaric_ml.model_dir()}/model.joblib")
```

## `ml/lead-score/predict.py`

```python
import joblib
from features import frame


def load(weights_dir):
    return joblib.load(f"{weights_dir}/model.joblib")


def predict(model, lead):
    return {"score": float(model.predict_proba(frame([lead]))[0][1])}
```

## `ml/lead-score/requirements.txt`

```
scikit-learn>=1.5
pandas>=2.2
joblib
```

## Train and use it

```ts
await ml.train("lead-score", { dataset: "leads", instance: "cpu" });
// with no version named, inference uses the default version, or the latest while none is
const { score } = await ml.infer<{ score : number }>("lead-score", lead);
```

To predict a number rather than a class (a deal's value, say), use
`HistGradientBoostingRegressor`, split without `stratify`, return
`float(model.predict(frame([lead]))[0])` from `predict`, and report the errors
on the held-out leads in place of `evaluate`:

```python
from sklearn.metrics import mean_absolute_error, root_mean_squared_error

predicted = model.predict(test_x)
anbaric_ml.report(val_mae=mean_absolute_error(test_y, predicted), val_rmse=root_mean_squared_error(test_y, predicted))
```

Retrain on a schedule as new outcomes arrive, with the
[retraining state machine](README.md#retraining-as-a-state-machine). The app
needs the `ml` instance size.

## The MLP alternative

With hundreds of thousands of examples, a small neural network can edge ahead.
Swap the model in `train.py`, and nothing else changes:

```python
from sklearn.impute import SimpleImputer
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import OneHotEncoder, StandardScaler

encode = ColumnTransformer([
    ("categories", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL),
    ("numbers", make_pipeline(SimpleImputer(), StandardScaler()), ["employees", "pageViews", "daysSinceSignup"]),
])
model = make_pipeline(encode, MLPClassifier(hidden_layer_sizes=(64, 32), early_stopping=True, random_state=0))
```

An MLP trains in epochs, so it can draw a curve: after `model.fit`, report its
training loss and its score on the slice `early_stopping` keeps back, one step
per epoch.

```python
network = model[-1]
for epoch, (loss, score) in enumerate(zip(network.loss_curve_, network.validation_scores_)):
    anbaric_ml.report(step=epoch, loss=loss, stopping_accuracy=score)
```
