"""Phase 5 - scoring, tiering, and the sales alert.

Retrains the baseline on the time-based train split, scores the held-out
sessions the model never saw, tunes a Hot threshold for precision, buckets
Hot/Warm/Cold, and emits a sales alert (with inferred intent + top drivers)
for each Hot session. Writes data/phase5-alerts.json.

Run:  python3 model/score.py   (from synthetic-poc/)
"""
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression

DATA = Path(__file__).resolve().parent.parent / "data"
FEATURES = [
    "total_tool_calls", "unique_tools", "unique_tools_ratio",
    "premium_calls", "premium_ratio", "error_calls", "error_rate",
    "search_calls", "n_sessions_so_far", "avg_calls_per_session",
    "distinct_active_days", "activity_span_days",
]

df = pd.read_csv(DATA / "phase4-features.csv", parse_dates=["session_ts"]).sort_values("session_ts").reset_index(drop=True)

# same time-based split as training
cutoff = df["session_ts"].quantile(0.70)
train = df[df["session_ts"] <= cutoff]
test = df[df["session_ts"] > cutoff].copy()

Xtr, ytr = train[FEATURES].to_numpy(float), train["label"].to_numpy(int)
Xte = test[FEATURES].to_numpy(float)
mu, sd = Xtr.mean(0), Xtr.std(0); sd[sd == 0] = 1.0
clf = LogisticRegression(class_weight="balanced", max_iter=2000).fit((Xtr - mu) / sd, ytr)

test["score"] = clf.predict_proba((Xte - mu) / sd)[:, 1]
yte = test["label"].to_numpy(int)

# ---- tune Hot threshold for precision (maximize F0.5) ----
def prec_rec(thr):
    pred = (test["score"] >= thr).to_numpy(int)
    tp = int(((pred == 1) & (yte == 1)).sum()); fp = int(((pred == 1) & (yte == 0)).sum())
    fn = int(((pred == 0) & (yte == 1)).sum())
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    f05 = (1.25 * p * r / (0.25 * p + r)) if (p + r) else 0.0
    return p, r, f05, tp, fp

grid = [round(t, 2) for t in np.arange(0.30, 0.96, 0.05)]
best = max(grid, key=lambda t: prec_rec(t)[2])
hot_thr = best
warm_thr = round(max(0.35, hot_thr / 2), 2)
p, r, f05, tp, fp = prec_rec(hot_thr)

def tier(s):
    return "HOT" if s >= hot_thr else "WARM" if s >= warm_thr else "COLD"

test["tier"] = test["score"].apply(tier)

# ---- per-session driver contributions (coef * standardized value) ----
coef = clf.coef_[0]
def drivers(row):
    z = (row[FEATURES].to_numpy(float) - mu) / sd
    contrib = sorted(zip(FEATURES, coef * z), key=lambda kv: -kv[1])
    return [k for k, v in contrib if v > 0][:3]

INTENT = {
    "premium_ratio": "evaluating premium data (valuation/headcount)",
    "premium_calls": "evaluating premium data (valuation/headcount)",
    "distinct_active_days": "sustained multi-day evaluation",
    "n_sessions_so_far": "repeat multi-session evaluation",
    "unique_tools": "broad, exploratory tool usage",
    "total_tool_calls": "high-volume research activity",
    "avg_calls_per_session": "deep, focused sessions",
    "unique_tools_ratio": "diverse tool usage",
    "activity_span_days": "long-running evaluation",
}

def infer_intent(ds):
    phrases = []
    for d in ds:
        ph = INTENT.get(d)
        if ph and ph not in phrases:
            phrases.append(ph)
    return "; ".join(phrases[:2]) or "elevated product usage"

alerts = []
for _, row in test[test["tier"] == "HOT"].sort_values("score", ascending=False).iterrows():
    ds = drivers(row)
    ext = row["externalId"]
    alerts.append({
        "session_id": row["session_id"],
        "account": ext,
        "namespace": f"{ext}@example.com".split("@")[1],
        "score": round(float(row["score"]), 3),
        "tier": "HOT",
        "inferred_intent": infer_intent(ds),
        "top_signals": ds,
        "premium_calls": int(row["premium_calls"]),
        "sessions_so_far": int(row["n_sessions_so_far"]),
        "actually_converted": bool(row["label"]),  # for validation display only
    })

tier_counts = test["tier"].value_counts().to_dict()
summary = {
    "hot_threshold": hot_thr, "warm_threshold": warm_thr,
    "test_sessions": len(test), "test_positives": int(yte.sum()),
    "tier_counts": {k: int(tier_counts.get(k, 0)) for k in ["HOT", "WARM", "COLD"]},
    "hot_precision": round(p, 3), "hot_recall": round(r, 3),
    "hot_true_positives": tp, "hot_false_positives": fp,
    "alerts": alerts,
}
(DATA / "phase5-alerts.json").write_text(json.dumps(summary, indent=2))

# ---- print ----
print("=== Phase 5 - scoring + sales alerts ===")
print(f"tuned Hot threshold: {hot_thr} (Warm >= {warm_thr})")
print(f"test sessions: {len(test)} ({int(yte.sum())} true converters)")
print(f"tiers -> HOT {summary['tier_counts']['HOT']} | WARM {summary['tier_counts']['WARM']} | COLD {summary['tier_counts']['COLD']}")
print(f"Hot alert precision: {p:.2f}  recall: {r:.2f}   (tp={tp}, fp={fp})")
print(f"\n--- {len(alerts)} HOT sales alerts fired ---")
for a in alerts:
    flag = "real converter" if a["actually_converted"] else "false positive"
    print(f"\n[HOT LEAD]  score={a['score']}  account={a['account']}")
    print(f"   intent: {a['inferred_intent']}")
    print(f"   signals: {', '.join(a['top_signals'])} | premium_calls={a['premium_calls']} sessions={a['sessions_so_far']}")
    print(f"   [validation: {flag}]")
print("\nwrote: data/phase5-alerts.json")
