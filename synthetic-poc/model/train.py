"""Phase 4 - feature engineering + baseline conversion model.

Builds leakage-safe, per-session cumulative features from the captured events,
labels them from the Phase 3 attribution, does a TIME-BASED train/test split,
trains a baseline classifier (scikit-learn if available, else a numpy logistic
regression), and reports AUC + feature importance.

Run:  python3 model/train.py   (from synthetic-poc/)
"""
import json
from pathlib import Path
import numpy as np
import pandas as pd

DATA = Path(__file__).resolve().parent.parent / "data"
PREMIUM = {"get_valuation", "get_headcount_trends"}
FEATURES = [
    "total_tool_calls", "unique_tools", "unique_tools_ratio",
    "premium_calls", "premium_ratio", "error_calls", "error_rate",
    "search_calls", "n_sessions_so_far", "avg_calls_per_session",
    "distinct_active_days", "activity_span_days",
]

# ---------- load ----------
events = pd.read_json(DATA / "phase2-events.jsonl", lines=True)
labels = json.loads((DATA / "phase3-labels.json").read_text())
sessions = pd.DataFrame(labels["sessions"])

events["externalId"] = events["identity"].apply(lambda d: d.get("externalId") if isinstance(d, dict) else None)
events["sim_ts"] = pd.to_datetime(events["metadata"].apply(lambda d: d.get("sim_ts") if isinstance(d, dict) else None))
sessions["session_ts"] = pd.to_datetime(sessions["session_ts"])

# ---------- feature engineering (cumulative per session, leakage-safe) ----------
rows = []
for _, s in sessions[sessions["eligible"]].iterrows():
    ev = events[(events["externalId"] == s["externalId"]) & (events["sim_ts"] <= s["session_ts"])]
    if len(ev) == 0:
        continue
    total = len(ev)
    tools = ev["tool_name"]
    unique_tools = tools.nunique()
    premium = int(tools.isin(PREMIUM).sum())
    errors = int((ev["result_status"] == "error").sum())
    searches = int((tools == "search_companies").sum())
    n_sessions = ev["session_id"].nunique()
    distinct_days = ev["sim_ts"].dt.date.nunique()
    span_days = (ev["sim_ts"].max() - ev["sim_ts"].min()).total_seconds() / 86400
    rows.append({
        "session_id": s["session_id"], "externalId": s["externalId"], "persona": s["persona"],
        "session_ts": s["session_ts"],
        "total_tool_calls": total, "unique_tools": unique_tools,
        "unique_tools_ratio": unique_tools / total,
        "premium_calls": premium, "premium_ratio": premium / total,
        "error_calls": errors, "error_rate": errors / total,
        "search_calls": searches, "n_sessions_so_far": n_sessions,
        "avg_calls_per_session": total / n_sessions,
        "distinct_active_days": distinct_days, "activity_span_days": span_days,
        "label": int(s["converted"]),
    })

df = pd.DataFrame(rows).sort_values("session_ts").reset_index(drop=True)
df.to_csv(DATA / "phase4-features.csv", index=False)

# ---------- time-based split (fallback to stratified if a class is missing) ----------
cutoff = df["session_ts"].quantile(0.70)
train = df[df["session_ts"] <= cutoff]
test = df[df["session_ts"] > cutoff]
split = "time-based (70/30 on session_ts)"
if train["label"].nunique() < 2 or test["label"].nunique() < 2:
    # ensure both classes present in each side
    df_shuf = df.sample(frac=1.0, random_state=42).reset_index(drop=True)
    k = int(len(df_shuf) * 0.70)
    train, test = df_shuf.iloc[:k], df_shuf.iloc[k:]
    split = "stratified random 70/30 (time split lacked both classes)"

Xtr, ytr = train[FEATURES].to_numpy(float), train["label"].to_numpy(int)
Xte, yte = test[FEATURES].to_numpy(float), test["label"].to_numpy(int)

# standardize using train stats
mu, sd = Xtr.mean(0), Xtr.std(0); sd[sd == 0] = 1.0
Xtr_s, Xte_s = (Xtr - mu) / sd, (Xte - mu) / sd


def auc(y, p):
    y, p = np.asarray(y), np.asarray(p)
    pos, neg = p[y == 1], p[y == 0]
    if len(pos) == 0 or len(neg) == 0:
        return float("nan")
    wins = sum(np.sum(pp > neg) + 0.5 * np.sum(pp == neg) for pp in pos)
    return wins / (len(pos) * len(neg))


results = {"split": split, "n_train": len(train), "n_test": len(test),
           "train_pos": int(ytr.sum()), "test_pos": int(yte.sum()), "models": {}}

# ---------- model: sklearn preferred, numpy LR fallback ----------
importances = {}
try:
    from sklearn.linear_model import LogisticRegression
    from sklearn.ensemble import HistGradientBoostingClassifier
    backend = "scikit-learn"

    lr = LogisticRegression(class_weight="balanced", max_iter=2000).fit(Xtr_s, ytr)
    p_lr = lr.predict_proba(Xte_s)[:, 1]
    results["models"]["logistic_regression"] = {"auc_test": auc(yte, p_lr), "auc_train": auc(ytr, lr.predict_proba(Xtr_s)[:, 1])}
    importances = dict(sorted(zip(FEATURES, lr.coef_[0]), key=lambda kv: -abs(kv[1])))

    gb = HistGradientBoostingClassifier(max_iter=200).fit(Xtr, ytr)
    p_gb = gb.predict_proba(Xte)[:, 1]
    results["models"]["gradient_boosting"] = {"auc_test": auc(yte, p_gb), "auc_train": auc(ytr, gb.predict_proba(Xtr)[:, 1])}
    p_final = p_lr
except ImportError:
    backend = "numpy-logistic-regression (sklearn unavailable)"
    n_pos, n_neg = max(ytr.sum(), 1), max((ytr == 0).sum(), 1)
    w_pos, w_neg = len(ytr) / (2 * n_pos), len(ytr) / (2 * n_neg)
    sw = np.where(ytr == 1, w_pos, w_neg)
    w, b, lr_rate, l2 = np.zeros(Xtr_s.shape[1]), 0.0, 0.2, 1e-3
    for _ in range(4000):
        p = 1 / (1 + np.exp(-(Xtr_s @ w + b)))
        g = (p - ytr) * sw
        w -= lr_rate * (Xtr_s.T @ g / len(ytr) + l2 * w)
        b -= lr_rate * g.mean()
    p_final = 1 / (1 + np.exp(-(Xte_s @ w + b)))
    results["models"]["logistic_regression"] = {"auc_test": auc(yte, p_final), "auc_train": auc(ytr, 1 / (1 + np.exp(-(Xtr_s @ w + b))))}
    importances = dict(sorted(zip(FEATURES, w), key=lambda kv: -abs(kv[1])))

results["backend"] = backend
results["feature_importance"] = {k: round(float(v), 4) for k, v in importances.items()}

# confusion matrix @0.5 for the primary model
pred = (p_final >= 0.5).astype(int)
tp = int(((pred == 1) & (yte == 1)).sum()); fp = int(((pred == 1) & (yte == 0)).sum())
tn = int(((pred == 0) & (yte == 0)).sum()); fn = int(((pred == 0) & (yte == 1)).sum())
prec = tp / (tp + fp) if tp + fp else 0.0
rec = tp / (tp + fn) if tp + fn else 0.0
results["at_threshold_0.5"] = {"tp": tp, "fp": fp, "tn": tn, "fn": fn, "precision": round(prec, 3), "recall": round(rec, 3)}

(DATA / "phase4-results.json").write_text(json.dumps(results, indent=2))

# ---------- print ----------
print("=== Phase 4 - baseline conversion model ===")
print("backend:", backend)
print(f"rows: {len(df)} sessions | features: {len(FEATURES)}")
print(f"split: {split}")
print(f"  train {len(train)} ({int(ytr.sum())} pos) | test {len(test)} ({int(yte.sum())} pos)")
print("\nAUC-ROC:")
for m, v in results["models"].items():
    print(f"  {m:<22} test={v['auc_test']:.3f}  train={v['auc_train']:.3f}")
print(f"\n@0.5 threshold (primary): precision={prec:.2f} recall={rec:.2f}  [tp={tp} fp={fp} tn={tn} fn={fn}]")
print("\ntop feature signals (by weight/|coef|):")
for k, v in list(results["feature_importance"].items())[:8]:
    print(f"  {k:<22} {v:+.3f}")
print("\nwrote: data/phase4-features.csv, data/phase4-results.json")
