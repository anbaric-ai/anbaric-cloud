# Structured data, sparse feedback: a multi-arm bandit

> [Machine learning patterns](README.md). **Anbaric Cloud only.**

**Use when** the input is fields, and you only learn how a choice turned out for
the choices you make: which leads to call first, which offer to make, which
channel to use. There are no labelled examples to train a classifier on, only
the outcomes of what you did.

A **contextual bandit** chooses an arm for each case from its fields, learns
from the reward, and keeps exploring a little so it never stops learning about
the arms it rarely picks. This one is LinUCB: a linear model per arm, plus a
bonus for arms it is unsure of. It needs only numpy, trains in seconds on a
`cpu` instance, and can start with no data at all.

The example chooses how to follow up a lead: `call`, `email` or `nurture`, with
a reward of 1 when the lead converts.

## Records

Each decision your app made, with how likely it was to make it (which
`predict` returns) and the reward once known. See
[bandits learn from what they chose](README.md#bandits-learn-from-what-they-chose).

```ts
await ml.prepare("follow-ups", decided.map(lead => ({
    context: { employees: lead.employees, pageViews: lead.pageViews, industry: lead.industry, source: lead.source },
    arm: lead.followUp, propensity: lead.propensity, reward: lead.converted ? 1 : 0,
})));
```

## `ml/follow-up/features.py`

Fields become a fixed-length vector: numbers on a log scale, categories hashed
into buckets, so a category never seen before still has a place.

```python
import hashlib
import math
import numpy

NUMERIC = ["employees", "pageViews"]
CATEGORICAL = ["industry", "source"]
BUCKETS = 16
DIMENSIONS = 1 + len(NUMERIC) + len(CATEGORICAL) * BUCKETS


def vector(context):
    x = numpy.zeros(DIMENSIONS)
    x[0] = 1.0
    for index, field in enumerate(NUMERIC):
        x[1 + index] = math.log1p(max(0.0, float(context.get(field) or 0)))
    for index, field in enumerate(CATEGORICAL):
        bucket = int(hashlib.sha256(str(context.get(field, "")).encode()).hexdigest(), 16) % BUCKETS
        x[1 + len(NUMERIC) + index * BUCKETS + bucket] = 1.0
    return x
```

## `ml/follow-up/linucb.py`

The bandit itself, shared by the text bandits too.

```python
import json
import random
import numpy


def fit(decisions, arms, dimensions, ridge=1.0):
    """decisions: (vector, arm, propensity, reward). Each is weighted by
    1 / propensity, so arms that were seldom chosen are not under-learned."""
    a = {arm: ridge * numpy.eye(dimensions) for arm in arms}
    b = {arm: numpy.zeros(dimensions) for arm in arms}
    for x, arm, propensity, reward in decisions:
        if arm not in a:
            continue
        weight = 1.0 / max(float(propensity or 1.0), 0.01)
        a[arm] += weight * numpy.outer(x, x)
        b[arm] += weight * float(reward) * x
    return {"arms": arms, "a": a, "b": b}


def save(bandit, folder, alpha, epsilon):
    arms = bandit["arms"]
    numpy.savez(f"{folder}/linucb.npz",
                a=numpy.stack([bandit["a"][arm] for arm in arms]),
                b=numpy.stack([bandit["b"][arm] for arm in arms]))
    with open(f"{folder}/linucb.json", "w") as settings:
        json.dump({"arms": arms, "alpha": alpha, "epsilon": epsilon}, settings)


def load(folder):
    with open(f"{folder}/linucb.json") as settings:
        bandit = json.load(settings)
    saved = numpy.load(f"{folder}/linucb.npz")
    bandit["inverses"] = [numpy.linalg.inv(a) for a in saved["a"]]
    bandit["thetas"] = [inverse @ b for inverse, b in zip(bandit["inverses"], saved["b"])]
    return bandit


def choose(bandit, x):
    """The arm to play for this vector, how likely that choice was, and each
    arm's expected reward. Mostly the best upper bound; now and then, at
    random, so every arm keeps being learned about."""
    arms, epsilon = bandit["arms"], bandit["epsilon"]
    expected = [float(theta @ x) for theta in bandit["thetas"]]
    upper = [mean + bandit["alpha"] * float(numpy.sqrt(x @ inverse @ x))
             for mean, inverse in zip(expected, bandit["inverses"])]
    best = int(numpy.argmax(upper))
    chosen = random.randrange(len(arms)) if random.random() < epsilon else best
    propensity = (1 - epsilon) + epsilon / len(arms) if chosen == best else epsilon / len(arms)
    return {"arm": arms[chosen], "propensity": propensity, "expected": dict(zip(arms, expected))}


def replay(bandit, decisions):
    """An offline estimate of how the bandit would do: of the held-out decisions
    where the arm it expects most of is the arm that was played, the mean reward,
    beside the mean reward of every decision as it was made."""
    thetas = {arm: numpy.linalg.solve(bandit["a"][arm], bandit["b"][arm]) for arm in bandit["arms"]}
    logged, matched = [], []
    for x, arm, propensity, reward in decisions:
        logged.append(float(reward))
        if max(bandit["arms"], key=lambda each: float(thetas[each] @ x)) == arm:
            matched.append(float(reward))
    scores = {"logged_mean_reward": sum(logged) / len(logged), "matched": len(matched)}
    if matched:
        scores["mean_reward"] = sum(matched) / len(matched)
    return scores
```

## `ml/follow-up/train.py`

With enough decisions to spare some, a fifth are held out: the bandit is fitted
on the rest and replayed against them, then fitted again on all of them, and
that is the one saved. The replay is an offline estimate, not a trial. It reports `mean_reward`,
the mean reward of the held-out decisions where the bandit would have chosen the
arm that was played, and `matched`, how many those were, beside
`logged_mean_reward`, the mean reward of the choices as they were made. A
`mean_reward` above `logged_mean_reward` suggests the bandit chooses better than
the log did; with few matches, it is only a hint.

```python
import random
import anbaric_ml
import linucb
from features import DIMENSIONS, vector

params = anbaric_ml.hyperparameters()
arms = params.get("arms", ["call", "email", "nurture"])


def fit(decisions):
    return linucb.fit(decisions, arms, DIMENSIONS, ridge=params.get("ridge", 1.0))


decisions = [(vector(record["context"]), record["arm"], record.get("propensity"), record["reward"])
             for record in anbaric_ml.dataset()]
if len(decisions) >= 50:
    random.Random(0).shuffle(decisions)
    held_out = len(decisions) // 5
    anbaric_ml.report(**linucb.replay(fit(decisions[held_out:]), decisions[:held_out]))

linucb.save(fit(decisions), anbaric_ml.model_dir(), alpha=params.get("alpha", 1.0), epsilon=params.get("epsilon", 0.1))
```

## `ml/follow-up/predict.py`

```python
import linucb
from features import vector


def load(weights_dir):
    return linucb.load(weights_dir)


def predict(bandit, context):
    return linucb.choose(bandit, vector(context))
```

## `ml/follow-up/requirements.txt`

```
numpy>=1.26
```

## Train and use it

```ts
await ml.train("follow-up", { dataset: "follow-ups", instance: "cpu", hyperparameters: { arms: ["call", "email", "nurture"] } });

const { arm, propensity } = await ml.infer<{ arm : string, propensity : number }>("follow-up", context);
```

A bandit can start before there are any outcomes: prepare the decisions you
have, even a handful, and it explores evenly until rewards arrive. Retrain often
(daily, say) so it learns from each day's outcomes; between trainings it keeps
choosing with what it knew at the last one. The app needs the `ml` instance size.
