# MCP Commercial-Telemetry POC

A synthetic, end-to-end validation that **MCP tool-call telemetry can be turned into a predictive conversion signal** — captured through the Within SDK, tied to business outcomes, used to train a model, and surfaced as a sales alert.

Everything here runs locally on synthetic data. No production systems are touched and no real customer data is involved.

---

## What this proves

```
Mock MCP server (6 tools, 2 premium)          ← a real, working MCP server
        │  Within SDK instruments the server and captures every tool call
        ▼
Tool-call telemetry                            ← tool name, arguments, result status,
        │                                         session id, identity id, timestamp, duration
        ▼
Business outcomes (signup / trial / upgrade)   ← generated per user, delayed after activity
        │  attribution: join on identity, 30-day window, leakage-safe
        ▼
Labeled training matrix (leakage-safe features)
        │  time-based split, class-balanced
        ▼
Conversion model (interpretable)
        │  precision-tuned threshold
        ▼
Hot / Warm / Cold tiers → sales alert (intent + drivers + account)
```

---

## How the SDK captures telemetry  (start here for review)

The mock MCP server is instrumented with the Within SDK — the SDK **is** the capture layer, not a side channel.

- The SDK wraps each tool's handler in [`within-mcp-sdk/src/index.ts`](within-mcp-sdk/src/index.ts) (`instrument()` replaces the tool's `.handler` / `.executor` slot).
- On every call, `recordToolCall()` builds the event and runs the SDK's **redaction** over the arguments and result (`redactValue()` → secret/PII keys become `[redacted]`), then enqueues it. See [`within-mcp-sdk/src/redact.ts`](within-mcp-sdk/src/redact.ts).
- The harness applies the instrumentation at the run entrypoints:
  - [`synthetic-poc/mock-server/run.mjs`](synthetic-poc/mock-server/run.mjs) — `createWithinClient()` + `instrument(server, client)`, then exercises every tool.
  - [`synthetic-poc/traffic/generate.mjs`](synthetic-poc/traffic/generate.mjs) — same instrumentation, driven by synthetic persona traffic.
- Events are captured to a local sink ([`synthetic-poc/local-sink.mjs`](synthetic-poc/local-sink.mjs), a `fetch` override) so the pipeline runs fully offline. In production the same events POST to the configured `ingestBaseUrl`.

**Current state, stated plainly:** the instrumentation is currently applied by the run entrypoint (not embedded inside `server.mjs`), and events are written to a local file rather than pushed to a live backend. Embedding the wrap directly in the server module, hosting it remotely, and pushing to the backend is the natural next step to close the loop on live infrastructure.

---

## Repository layout

```
within-mcp-sdk/          the Within SDK (built dist/ + TypeScript src/). Used as-is; not modified.
synthetic-poc/
  mock-server/
    data.mjs             40 deterministic mock companies (the vendor's data)
    server.mjs           the MCP server: 6 tools (2 premium: valuation, headcount)
    run.mjs              instruments the server + exercises every tool (capture check)
  traffic/generate.mjs   synthetic persona traffic → session telemetry
  outcomes/generate.mjs  synthetic outcomes (signup/trial/upgrade) + leakage-safe attribution
  model/
    train.py             leakage-safe features + baseline model + AUC
    score.py             Hot/Warm/Cold scoring + sales alerts
    controls.py          validation: permutation-null + user-disjoint split
  local-sink.mjs         local capture sink (fetch override) — runs with no backend/key
  .env.example           config template (no real credentials in this repo)
  data/                  generated artifacts land here (starts empty)
docs/POC-Results.md      results write-up: pipeline, dataset, metrics, caveats
```

---

## Running it end to end

**Prerequisites:** Node.js 20+ and Python 3.10+ (`pip install scikit-learn pandas numpy`).

Install JS dependencies once, from each folder:

```
cd within-mcp-sdk && npm install && cd ..
cd synthetic-poc  && npm install
```

Then, from `synthetic-poc/`, run in order:

```
node   mock-server/run.mjs      # 1  server works; SDK captures every tool call
node   traffic/generate.mjs     # 2  synthetic usage traffic
node   outcomes/generate.mjs    # 3  outcomes + leakage-safe attribution
python model/train.py           # 4  train baseline model, report AUC
python model/score.py           # 5  score sessions + fire sales alerts
python model/controls.py        # 6  validation / control runs
```

The pipeline is deterministic — the numbers below reproduce on every run.

---

## Results (summary)

- **1,233** tool-call events captured across **56 users / 149 sessions**, 19.8% premium-tool usage.
- Baseline model separates converters from non-converters at **~0.85 AUC on genuinely unseen users** (user-disjoint split).
- A **permutation-null test** confirms this is real structure, not an artifact of the synthetic data (null centers at 0.50; real result significant at **p = 0.034**).
- High-scoring sessions surface as **Hot** leads at **62% precision / 80% recall**, each with an interpretable reason (premium-data usage, repeat multi-day activity).

Interpretable drivers: premium-data usage and sustained active days push conversion **up**; errors and shallow high-volume searching push it **down**.

Full write-up: [`docs/POC-Results.md`](docs/POC-Results.md).

---

## Notes

- **Synthetic data only.** Conversion rates here are cleaner than reality; this validates the mechanics, not a real-world accuracy figure.
- **No credentials in this repo.** Copy `synthetic-poc/.env.example` to `.env` and supply your own values only if pushing to a live backend; the local pipeline needs none.
