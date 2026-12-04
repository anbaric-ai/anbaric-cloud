/* The Python side of Anbaric machine learning, kept here as text so the
   package carries it wherever it goes: anbaric_ml.py is put beside a model's
   train.py when it is uploaded to train, and beside its predict.py when it is
   run to infer, so both can simply `import anbaric_ml`. */

const ANBARIC_ML_PY = `"""Anbaric machine learning helpers, for a model's train.py and predict.py.

    import anbaric_ml

    for record in anbaric_ml.dataset():    # every record the app prepared, in order
        ...
    frame = anbaric_ml.dataframe()        # the same, as a pandas DataFrame
    params = anbaric_ml.hyperparameters() # what the app passed to train()
    anbaric_ml.model_dir()                # where to save the weights

    anbaric_ml.report(step=epoch, loss=0.21, val_loss=0.25)  # shown with the version
    anbaric_ml.evaluate(y_true, y_pred)   # accuracy, precision, recall and F1, reported
"""
import glob
import gzip
import json
import math
import os
import sys

_last_step = -1


def dataset():
    """Yields every record of the dataset this run was given, a part at a time,
    so a dataset larger than memory can still be read through."""
    root = os.environ.get("SM_CHANNEL_TRAINING", "/opt/ml/input/data/training")
    for path in sorted(glob.glob(os.path.join(root, "**", "*.jsonl.gz"), recursive=True)):
        with gzip.open(path, "rt", encoding="utf-8") as lines:
            for line in lines:
                if line.strip():
                    yield json.loads(line)


def dataframe():
    """The whole dataset as a pandas DataFrame. Needs pandas in requirements.txt."""
    import pandas
    return pandas.DataFrame(list(dataset()))


def hyperparameters():
    """The hyperparameters passed to train(), as the JSON values they were given as."""
    passed = json.loads(os.environ.get("SM_HPS", "{}"))
    return {name: value for name, value in passed.items() if not name.startswith("sagemaker_")}


def model_dir():
    """Where train.py saves its weights. Everything left here becomes the version."""
    return os.environ.get("SM_MODEL_DIR", "/opt/ml/model")


def report(step=None, **metrics):
    """Reports how training is going, as named numbers: report(step=epoch, loss=0.21).
    Each metric's last value is shown with the version this run makes, and its
    values by step draw its curve. Without a step, a report follows the one before."""
    global _last_step
    step = _last_step + 1 if step is None else step
    _last_step = step
    plain = {}
    for name, value in metrics.items():
        value = float(value.item() if hasattr(value, "item") else value)
        if math.isfinite(value):
            plain[name] = value
    print("[anbaric-metric] " + json.dumps({"step": step, "metrics": plain}), file=sys.stdout, flush=True)
    return plain


def evaluate(y_true, y_pred, positive=None, step=None, prefix=""):
    """Scores predictions against the truth and reports them: accuracy, then
    precision, recall and F1 - for the positive class when there are two classes
    (1 or True, or the one named by positive), and averaged over the classes
    otherwise. prefix names them apart, as in prefix="val_". Returns the scores."""
    truth, predicted = list(y_true), list(y_pred)
    if len(truth) != len(predicted) or not truth:
        raise ValueError("evaluate() needs as many predictions as true values, and at least one")

    classes = sorted(set(truth) | set(predicted), key=str)
    if positive is None and len(classes) <= 2:
        positive = next((each for each in (1, True, "1", "true", "yes") if each in classes), classes[-1])
    scored = [positive] if positive is not None else classes

    def ratio(top, bottom):
        return top / bottom if bottom else 0.0

    precisions, recalls, f1s = [], [], []
    for each in scored:
        hits = sum(1 for t, p in zip(truth, predicted) if t == each and p == each)
        precision = ratio(hits, sum(1 for p in predicted if p == each))
        recall = ratio(hits, sum(1 for t in truth if t == each))
        precisions.append(precision)
        recalls.append(recall)
        f1s.append(ratio(2 * precision * recall, precision + recall))

    scores = {
        prefix + "accuracy": ratio(sum(1 for t, p in zip(truth, predicted) if t == p), len(truth)),
        prefix + "precision": sum(precisions) / len(precisions),
        prefix + "recall": sum(recalls) / len(recalls),
        prefix + "f1": sum(f1s) / len(f1s),
    }
    return report(step=step, **scores)
`;

/* Runs a model's predict.py for the app: load(weights_dir) once, then
   predict(model, input) for each request, one JSON line in and one out. A
   failure answers that request with its error and keeps the worker going. */
const WORKER_PY = `import importlib.util
import json
import os
import sys
import traceback

# Answers go out on the process's own standard output, and only answers:
# anything the model prints is sent to standard error instead.
answers = os.fdopen(os.dup(1), "w")
os.dup2(2, 1)
sys.stdout = sys.stderr


def plain(value):
    return value.tolist() if hasattr(value, "tolist") else str(value)


def answer(message):
    try:
        line = json.dumps(message, default=plain, allow_nan=False)
    except ValueError as error:
        line = json.dumps({"id": message.get("id"), "error": f"the prediction could not be returned as JSON: {error}"})
    answers.write(line + "\\n")
    answers.flush()


code_dir, weights_dir = sys.argv[1], sys.argv[2]
sys.path.insert(0, code_dir)

spec = importlib.util.spec_from_file_location("predict", f"{code_dir}/predict.py")
predict = importlib.util.module_from_spec(spec)
spec.loader.exec_module(predict)

model = predict.load(weights_dir)
answer({"ready": True})

for line in sys.stdin:
    if not line.strip():
        continue
    request = json.loads(line)
    try:
        reply = {"id": request["id"], "output": predict.predict(model, request["input"])}
    except Exception as error:
        traceback.print_exc(file=sys.stderr)
        reply = {"id": request["id"], "error": f"{type(error).__name__}: {error}"}
    answer(reply)
`;

export { ANBARIC_ML_PY, WORKER_PY };
