"""Fits the confidence of an answer: logistic regression on the numbers behind it. Run lab/dump.ts first."""
import json, numpy as np
from pathlib import Path
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_val_predict

rows = [r for r in json.loads((Path(__file__).parent / "dump.json").read_text()) if r["latin"] and not r["exact"] and r["kind"] in ("fake", "typo", "new-latin")]
FEATURES = ["familiar", "letters", "margin", "match", "surprise", "rest"]
x = np.array([[r[f] for f in FEATURES] for r in rows])
fake = np.array([r["kind"] == "fake" for r in rows])
y = np.array([r["near"] for r in rows])
# Answers that are wrong for real names cost nothing extra, so only made-up names and right answers count.
use = fake | y
model = LogisticRegression(C=1e4, max_iter=10000)
def recall(score):
    cut = np.sort(score[fake])[::-1][int(fake.sum() * 0.05)]
    return {k: round(100 * np.mean([s > cut and n for s, n, r in zip(score, y, rows) if r["kind"] + r["sample"][:1] == k]), 1) for k in ["typou", "typow", "new-latinu", "new-latinw"]}
old = x @ np.array([0.12, 0, 0, -0.12, -0.12, -0.12])
print("old", recall(old), "near", recall(np.where(fake, 0, 1.0)))
score = np.zeros(len(rows))
score[use] = cross_val_predict(model, x[use], y[use], cv=5, method="decision_function")
model.fit(x[use], y[use])
score[~use] = model.decision_function(x[~use])
print("new", recall(score))
print("confidence:", [round(float(model.intercept_[0]), 3), *[round(float(c), 3) for c in model.coef_[0]]])
