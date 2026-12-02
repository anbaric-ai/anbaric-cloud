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
"""
import glob
import gzip
import json
import os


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
