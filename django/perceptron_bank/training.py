import csv

import numpy as np
from django.utils import timezone

from .models import Perceptron, Weight


def sigmoid(z):
    return 1.0 / (1.0 + np.exp(-np.clip(z, -500, 500)))


def load_matrix():
    perceptrons = list(Perceptron.objects.order_by("index").only("id", "index", "label", "dim"))
    if not perceptrons:
        return [], np.zeros((0, 0)), np.zeros(0)
    dim = perceptrons[0].dim
    n = len(perceptrons)
    full = np.zeros((n, dim + 1), dtype=np.float64)
    row_of = {p.id: i for i, p in enumerate(perceptrons)}
    for pid, pos, val in Weight.objects.values_list("perceptron_id", "position", "value"):
        i = row_of.get(pid)
        if i is not None and 0 <= pos <= dim:
            full[i, pos] = val
    return perceptrons, full[:, :dim], full[:, dim]


def save_matrix(perceptrons, W, b):
    dim = W.shape[1]
    existing = {(w.perceptron_id, w.position): w for w in Weight.objects.filter(perceptron__in=perceptrons)}
    to_update = []
    to_create = []
    for i, p in enumerate(perceptrons):
        for pos in range(dim + 1):
            val = float(W[i, pos]) if pos < dim else float(b[i])
            w = existing.get((p.id, pos))
            if w is None:
                to_create.append(Weight(perceptron_id=p.id, position=pos, value=val))
            elif w.value != val:
                w.value = val
                to_update.append(w)
    if to_update:
        Weight.objects.bulk_update(to_update, ["value"], batch_size=10000)
    if to_create:
        Weight.objects.bulk_create(to_create, batch_size=10000)
    Perceptron.objects.filter(pk__in=[p.pk for p in perceptrons]).update(updated_at=timezone.now())


def load_dataset(path, perceptrons):
    if path.endswith(".npz"):
        data = np.load(path)
        X = np.asarray(data["X"], dtype=np.float64)
        y_raw = list(data["y"])
    else:
        with open(path, newline="", encoding="utf-8") as f:
            reader = csv.reader(f)
            next(reader, None)
            rows = [r for r in reader if r and any(c.strip() for c in r)]
        X = np.array([[float(v) for v in r[1:]] for r in rows], dtype=np.float64)
        y_raw = [r[0].strip() for r in rows]
    if X.ndim != 2 or X.shape[0] == 0:
        raise ValueError("dataset vide ou mal formé")
    dim = perceptrons[0].dim
    if X.shape[1] != dim:
        raise ValueError(f"dimension {X.shape[1]} fournie, {dim} attendue (seed_perceptrons --dim)")
    label_to_index = {p.label: p.index for p in perceptrons}
    n = len(perceptrons)

    def to_index(v):
        s = str(v).strip()
        if s.lstrip("-").isdigit():
            return int(s)
        if s in label_to_index:
            return label_to_index[s]
        raise ValueError(f"étiquette inconnue : {s!r} (ni index 0..{n - 1}, ni label connu)")

    y = np.array([to_index(v) for v in y_raw], dtype=np.int64)
    if y.min() < 0 or y.max() >= n:
        raise ValueError(f"index de classe hors banque (0..{n - 1})")
    return X, y


def train_bank(X, y, epochs, lr, lr_decay=1.0, log_every=0, stdout=None):
    perceptrons, W, b = load_matrix()
    n = len(perceptrons)
    m = X.shape[0]
    if n == 0 or m == 0:
        raise ValueError("banque ou dataset vide")
    Y = np.zeros((m, n), dtype=np.float64)
    Y[np.arange(m), y] = 1.0
    history = []
    cur_lr = lr
    for epoch in range(epochs):
        P = sigmoid(X @ W.T + b)
        eps = 1e-12
        loss = float(-np.mean(Y * np.log(P + eps) + (1.0 - Y) * np.log(1.0 - P + eps)))
        G = (P - Y).T @ X / m
        gb = (P - Y).mean(axis=0)
        W -= cur_lr * G
        b -= cur_lr * gb
        cur_lr *= lr_decay
        history.append(loss)
        if log_every and (epoch % log_every == 0 or epoch == epochs - 1) and stdout is not None:
            stdout.write(f"epoch {epoch + 1}/{epochs}  loss={loss:.6f}  lr={cur_lr:.4f}")
    save_matrix(perceptrons, W, b)
    return history


def predict_scores(features):
    perceptrons, W, b = load_matrix()
    if not perceptrons:
        return [], np.zeros(0)
    x = np.asarray(features, dtype=np.float64)
    if x.shape != (W.shape[1],):
        raise ValueError(f"vecteur de dimension {W.shape[1]} attendu, {x.shape} reçu")
    scores = sigmoid(W @ x + b)
    return perceptrons, scores
