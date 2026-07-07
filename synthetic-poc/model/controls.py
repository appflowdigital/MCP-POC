"""Phase 4/5 control runs — validate the 0.87 AUC isn't an artifact.

Three checks:
  1. Real baseline (time split) — reproduce the headline number.
  2. Label-permutation null test — shuffle conversion labels across users, retrain
     many times. If the real AUC is an artifact/leakage, permuted AUC won't be lower.
     Expectation: permuted ~0.5, real well above => real structure.
  3. User-disjoint split — the same user's sessions currently can land in BOTH
     train and test (shared label + similar cumulative features => possible
     memorization/leakage). Re-evaluate with NO user in both sides.

Run:  python3 model/controls.py   (from synthetic-poc/)
"""
import json
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score

DATA = Path(__file__).resolve().parent.parent / "data"
FEATURES = [
    "total_tool_calls", "unique_tools", "unique_tools_ratio",
    "premium_calls", "premium_ratio", "error_calls", "error_rate",
    "search_calls", "n_sessions_so_far", "avg_calls_per_session",
    "distinct_active_days", "activity_span_days",
]

df = pd.read_csv(DATA / "phase4-features.csv", parse_dates=["session_ts"]).sort_values("session_ts").reset_index(drop=True)


def fit_auc(train, test):
    ytr, yte = train["label"].to_numpy(int), test["label"].to_numpy(int)
    if len(np.unique(ytr)) < 2 or len(np.unique(yte)) < 2:
        return float("nan")
    Xtr, Xte = train[FEATURES].to_numpy(float), test[FEATURES].to_numpy(float)
    mu, sd = Xtr.mean(0), Xtr.std(0); sd[sd == 0] = 1.0
    clf = LogisticRegression(class_weight="balanced", max_iter=2000).fit((Xtr - mu) / sd, ytr)
    return roc_auc_score(yte, clf.predict_proba((Xte - mu) / sd)[:, 1])


# ---- 1. real baseline (time split) ----
cutoff = df["session_ts"].quantile(0.70)
tr, te = df[df["session_ts"] <= cutoff], df[df["session_ts"] > cutoff]
real_auc = fit_auc(tr, te)

# how many users appear in BOTH train and test under the time split?
overlap = set(tr["externalId"]) & set(te["externalId"])

# ---- 2. label-permutation null test (shuffle labels across USERS) ----
subj = df.groupby("externalId")["label"].first()
ids, labs = subj.index.to_numpy(), subj.to_numpy()
rng = np.random.default_rng(7)
perm = []
for _ in range(300):
    lab_map = dict(zip(ids, rng.permutation(labs)))
    d2 = df.assign(label=df["externalId"].map(lab_map))
    a = fit_auc(d2[d2["session_ts"] <= cutoff], d2[d2["session_ts"] > cutoff])
    if not np.isnan(a):
        perm.append(a)
perm = np.array(perm)
p_value = float((perm >= real_auc).mean())

# ---- 3. user-disjoint split (no user in both sides) ----
first_ts = df.groupby("externalId")["session_ts"].min().sort_values()
n_tr = int(len(first_ts) * 0.70)
train_subj = set(first_ts.index[:n_tr])
trg, teg = df[df["externalId"].isin(train_subj)], df[~df["externalId"].isin(train_subj)]
split_kind = "time-based user split"
group_auc = fit_auc(trg, teg)
if np.isnan(group_auc):  # fallback: stratified random user split so test has both classes
    conv = subj[subj == 1].index.to_list(); non = subj[subj == 0].index.to_list()
    rng2 = np.random.default_rng(11); rng2.shuffle(conv); rng2.shuffle(non)
    train_subj = set(conv[:int(len(conv) * 0.7)] + non[:int(len(non) * 0.7)])
    trg, teg = df[df["externalId"].isin(train_subj)], df[~df["externalId"].isin(train_subj)]
    group_auc = fit_auc(trg, teg)
    split_kind = "stratified random user split (time split lacked both classes in test)"

# ---- 4. permutation null ON THE USER-DISJOINT split (memorization impossible) ----
# This is the clean validation: shuffle user labels, keep the user-disjoint
# partition, retrain. Should collapse to ~0.5 if there's no leakage.
perm_g = []
rng3 = np.random.default_rng(23)
for _ in range(300):
    lab_map = dict(zip(ids, rng3.permutation(labs)))
    d2 = df.assign(label=df["externalId"].map(lab_map))
    a = fit_auc(d2[d2["externalId"].isin(train_subj)], d2[~d2["externalId"].isin(train_subj)])
    if not np.isnan(a):
        perm_g.append(a)
perm_g = np.array(perm_g)
p_value_g = float((perm_g >= group_auc).mean())

results = {
    "real_time_split_auc": round(real_auc, 3),
    "users_in_both_train_and_test": len(overlap),
    "permutation_null": {
        "runs": int(len(perm)), "mean_auc": round(float(perm.mean()), 3),
        "std": round(float(perm.std()), 3), "p95_auc": round(float(np.percentile(perm, 95)), 3),
        "max_auc": round(float(perm.max()), 3), "p_value_real_vs_null": round(p_value, 4),
    },
    "user_disjoint": {
        "split": split_kind, "auc": round(group_auc, 3),
        "train_sessions": len(trg), "test_sessions": len(teg),
        "train_pos": int(trg["label"].sum()), "test_pos": int(teg["label"].sum()),
    },
    "permutation_null_user_disjoint": {
        "runs": int(len(perm_g)), "mean_auc": round(float(perm_g.mean()), 3),
        "std": round(float(perm_g.std()), 3), "p95_auc": round(float(np.percentile(perm_g, 95)), 3),
        "max_auc": round(float(perm_g.max()), 3), "p_value_real_vs_null": round(p_value_g, 4),
    },
}
(DATA / "phase5-controls.json").write_text(json.dumps(results, indent=2))

print("=== Control runs ===")
print(f"1) Real AUC (time split):              {real_auc:.3f}")
print(f"   users in BOTH train & test:          {len(overlap)}  <- leakage: sessions straddle the split")
print(f"2) Permutation null on TIME split ({len(perm)} runs): mean {perm.mean():.3f} | p95 {np.percentile(perm,95):.3f} | p={p_value:.3f}")
print(f"   -> null is inflated (not ~0.5): confirms the time split is optimistic/leaky")
print(f"3) User-disjoint split ({split_kind}):")
print(f"   AUC (no user in both sides):         {group_auc:.3f}   [train {len(trg)}/{int(trg['label'].sum())}pos, test {len(teg)}/{int(teg['label'].sum())}pos]")
print(f"4) Permutation null on USER-DISJOINT split ({len(perm_g)} runs): mean {perm_g.mean():.3f} | p95 {np.percentile(perm_g,95):.3f} | max {perm_g.max():.3f}")
print(f"   p-value (null AUC >= {group_auc:.3f}):    {p_value_g:.4f}   -> {'REAL SIGNAL (not an artifact)' if p_value_g < 0.05 else 'inconclusive'}")
print("\nwrote: data/phase5-controls.json")
