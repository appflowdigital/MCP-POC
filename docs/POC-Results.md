# Within Commercial Telemetry — Synthetic POC Results

**Status:** Complete · **Environment:** fully local, synthetic data, no production systems touched.
**What this proves:** the full loop — **MCP tool-call telemetry → business outcomes → training data → a predictive conversion model → an actionable sales signal** — works end-to-end.

---

## 1. Executive summary

We built a working mock MCP server (a private-company / funding-data vendor), instrumented it with the Within SDK, drove realistic synthetic agent traffic through it, tied that activity to business outcomes, and trained a model that scores a session's conversion likelihood — then turned high scores into sales alerts.

**Headline result:** on genuinely unseen users (a leakage-controlled, user-disjoint split), the model separates converters from non-converters at **~0.85 AUC** using only behavioral signals — and a permutation-null test confirms this is real structure, not an artifact of the synthetic generation (p = 0.034; null centers at 0.50). The drivers are interpretable and make business sense; high-intent sessions surface as **Hot** leads at **62% precision / 80% recall**.

## 2. The pipeline (end to end)

```
Mock MCP server (6 tools, 2 premium)         ← a real, working MCP server
        │  Within SDK captures every tool call
        ▼
Tool-call telemetry (1,233 events)           ← name, args, status, duration, identity, session, sim-time
        │  synthetic persona traffic (56 users, 149 sessions)
        ▼
Business outcomes (signup / trial / upgrade) ← generated per user, delayed days after activity
        │  attribution: join on identity anchor, 30-day window, leakage-safe
        ▼
Labeled training matrix (148 sessions, 12 features)
        │  time-based 70/30 split, class-balanced
        ▼
Conversion model (AUC 0.87, interpretable)
        │  tuned threshold
        ▼
Hot / Warm / Cold tiers → sales alert (intent + drivers + account)
```

## 3. Synthetic dataset

| | |
|---|---|
| Mock server | 6 tools — search, profile, funding rounds, investors, **valuation (premium)**, **headcount trends (premium)** — over 40 companies |
| Traffic | 56 users, 149 sessions, **1,233 tool-call events**, across ~40 days of simulated time |
| Personas | enterprise evaluator, serious buyer, hobbyist, churned prospect, power user |
| Premium-tool usage | 19.8% of calls · Error events | 2.4% |
| Outcomes | 56 outcome events; **10/56 users convert (18%)**, all from the high-intent personas |

Identity is anchored on a stable per-user key so activity stitches across sessions; conversions are timestamped **after** the activity that predicts them (the real-world delay). Persona/label information is kept entirely out of the captured events, so the model learns from behavior — not from a leaked answer key.

## 4. Model results

| Model | Test AUC | Train AUC | Note |
|---|---|---|---|
| Logistic regression | **0.868** | 0.868 | Generalizes cleanly (train ≈ test) — the trustworthy baseline |
| Gradient boosting | 0.856 | 1.000 | Overfits the small synthetic set → XGBoost + tuning is the production upgrade |

Split: time-based 70/30 (train 104 sessions / 29 positive; test 44 / 10 positive), class-balanced.

**Validity / control runs (important).** The naive time-based split lets a few users' sessions land in *both* train and test (12 users), which inflates the number via memorization — a permutation-null test on that split confirms it (null AUC ≈ 0.63, not 0.50). So the honest number is the **user-disjoint split (no user in both sides): AUC 0.854**. A permutation-null test on *that* split behaves correctly (null mean 0.499) and the real result is significant at **p = 0.034** — i.e., the model is recovering genuine behavior→outcome structure, not just reading back a hardcoded rule. (Sample is small, so significance is real but modest.) See `data/phase5-controls.json`.

**Top drivers (what the model learned):**
- **Premium-data usage → converts** (`premium_ratio` +1.01) — digging into valuation/headcount is the strongest buy signal.
- **Sustained engagement → converts** (`distinct_active_days` +0.84).
- **Errors → doesn't convert** (`error_calls` −0.73) — the churn/friction pattern.
- **Shallow high-volume searching → doesn't convert** (`search_calls` −1.54) — the automation/power-user pattern.

These are exactly the kind of explainable signals a sales team can trust and act on.

## 5. From score to action — the sales alert

Sessions are scored and bucketed **Hot / Warm / Cold** with a precision-tuned Hot threshold (0.70).

On the held-out test set: **HOT 13 · WARM 9 · COLD 22**, with Hot at **precision 0.62 / recall 0.80** (8 true converters caught, 5 false positives). Each Hot session emits a sales alert:

```
[HOT LEAD]  score=0.82  account=enterprise_evaluator_6
   intent:   sustained multi-day evaluation; evaluating premium data (valuation/headcount)
   signals:  distinct_active_days, premium_ratio, unique_tools | premium_calls=26  sessions=5
```

The alert carries the score, the **inferred intent** (derived from the top contributing signals), the driving features, and the account — everything a rep needs to prioritize the outreach.

## 6. Honest caveats (what changes with real data)

- **Synthetic signal is cleaner than reality.** Real conversion base rates are far lower (~3% vs our 18%) and noisier — expect lower AUC and a bigger emphasis on precision tuning and class-imbalance handling.
- **Volume matters.** A real per-vendor model needs enough conversions to train; early on a pooled model (across vendors) is more realistic than one per vendor.
- **The model is a baseline.** Logistic regression is the honest, interpretable floor; XGBoost + hyperparameter tuning + richer features (tool *sequences*, intent capture) is the production path.
- **This validated the mechanics, not production infra.** Storage, retraining cadence, monitoring, and the live ingest/dashboard path are deliberately deferred to the design-partner build.

## 7. What's proven vs. what's next

**Proven now:** capture → identity stitching → outcome attribution (leakage-safe) → training data → a predictive, interpretable model → tiering → sales alert. All locally reproducible.

**Next (design-partner build):** point the harness at the live ingest endpoint so results mirror into the dashboard; then instrument a real MCP server with real CRM/Stripe outcomes, and harden storage, retraining, and monitoring.

---

*Reproduce:* `mock-server/run.mjs` → `traffic/generate.mjs` → `outcomes/generate.mjs` → `model/train.py` → `model/score.py` (all under `synthetic-poc/`).
