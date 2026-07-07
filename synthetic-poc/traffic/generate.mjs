// Phase 2 — synthetic persona traffic generator.
// Drives the instrumented mock MCP server with realistic, persona-specific
// usage across simulated time, producing the behavioral dataset for modeling.
//
// Deterministic: seeded RNG + fixed base date => reproducible runs.
// IMPORTANT: persona labels are written ONLY to the subjects manifest, never
// into the captured events (so Phase 4 features can't cheat off the label).
//
// Run:  node traffic/generate.mjs   (from synthetic-poc/)
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { createWithinClient, instrument, runWithWithinContext } from '../../within-mcp-sdk/dist/index.js';
import { createLocalSink } from '../local-sink.mjs';
import { buildServer, callTool } from '../mock-server/server.mjs';
import { COMPANIES } from '../mock-server/data.mjs';

// ---- deterministic RNG ----------------------------------------------------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20260702);
const rand = () => rng();
const randInt = (min, max) => min + Math.floor(rand() * (max - min + 1));
const choice = (arr) => arr[Math.floor(rand() * arr.length)];
const chance = (p) => rand() < p;

// ---- domain constants -----------------------------------------------------
const COMPANY_IDS = COMPANIES.map((c) => c.id);
const SECTORS = ['fintech', 'devtools', 'healthtech', 'ai-infra', 'ecommerce', 'cybersecurity'];
const FREE_TOOLS = ['get_company_profile', 'get_funding_rounds', 'get_investors'];
const PREMIUM_TOOLS = ['get_valuation', 'get_headcount_trends'];
const BASE_TS = new Date('2026-06-01T09:00:00Z').getTime();
const DAY = 24 * 60 * 60 * 1000;

// ---- persona definitions --------------------------------------------------
// premiumProb = chance a given call targets premium data; errorProb = chance a
// call uses a bad company_id (=> captured as an error). These drive behavior;
// convertProb is used by Phase 3 to assign outcomes (kept out of events).
const PERSONAS = {
  enterprise_evaluator: { subjects: 8,  sessions: [3, 6], calls: [6, 12], premiumProb: 0.55, errorProb: 0.03, convertProb: 0.70 },
  serious_buyer:        { subjects: 12, sessions: [2, 4], calls: [4, 8],  premiumProb: 0.30, errorProb: 0.04, convertProb: 0.40 },
  hobbyist:             { subjects: 20, sessions: [1, 1], calls: [1, 3],  premiumProb: 0.00, errorProb: 0.03, convertProb: 0.03 },
  churned_prospect:     { subjects: 10, sessions: [1, 2], calls: [3, 6],  premiumProb: 0.05, errorProb: 0.45, convertProb: 0.05 },
  power_user:           { subjects: 6,  sessions: [4, 8], calls: [10, 20],premiumProb: 0.08, errorProb: 0.02, convertProb: 0.10, narrow: true },
};

function pickTool(cfg) {
  if (cfg.narrow) return chance(0.65) ? 'search_companies' : 'get_company_profile';
  if (chance(cfg.premiumProb)) return choice(PREMIUM_TOOLS);
  if (chance(0.25)) return 'search_companies';
  return choice(FREE_TOOLS);
}

function argsFor(tool, cfg) {
  if (tool === 'search_companies') return { sector: choice(SECTORS), limit: randInt(3, 10) };
  // error injection: bad company_id => captured as an error event
  const company_id = chance(cfg.errorProb) ? 'co_9999' : choice(COMPANY_IDS);
  return { company_id };
}

// ---- setup ----------------------------------------------------------------
const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const sink = createLocalSink(); // collect in memory; we write a flat per-event file after
const client = createWithinClient({
  vendorSlug: 'william-test',
  sdkApiKey: 'local-test',
  ingestBaseUrl: 'http://localhost:0',
  fetch: sink.fetch,
  flush: { intervalMs: 1000, maxBatchSize: 1000, maxRetries: 0 },
});

const server = buildServer();
instrument(server, client, {}); // no bound identity -> per-session context comes from runWithWithinContext

// ---- generate -------------------------------------------------------------
const subjects = [];
let sessionSeq = 0;

for (const [persona, cfg] of Object.entries(PERSONAS)) {
  for (let s = 0; s < cfg.subjects; s++) {
    const externalId = `${persona}_${s + 1}`;
    const anonymousId = `anon_${externalId}`;
    const email = `${externalId}@example.com`;
    const nSessions = randInt(cfg.sessions[0], cfg.sessions[1]);
    const startDay = randInt(0, 20); // first activity somewhere in a 20-day window
    const sessionLog = [];

    for (let k = 0; k < nSessions; k++) {
      sessionSeq++;
      const sessionId = `${externalId}_s${k + 1}`;
      const simTs = new Date(BASE_TS + (startDay + k * randInt(1, 5)) * DAY + randInt(0, 8) * 60 * 60 * 1000).toISOString();
      const nCalls = randInt(cfg.calls[0], cfg.calls[1]);
      let premiumCalls = 0;
      let errorCalls = 0;

      await runWithWithinContext(
        { identity: { externalId, email }, anonymousId, sessionId, metadata: { sim_ts: simTs } },
        async () => {
          for (let c = 0; c < nCalls; c++) {
            const tool = pickTool(cfg);
            const args = argsFor(tool, cfg);
            if (PREMIUM_TOOLS.includes(tool)) premiumCalls++;
            if (args.company_id === 'co_9999') errorCalls++;
            await callTool(server, tool, args);
          }
        },
      );
      sessionLog.push({ sessionId, sim_ts: simTs, calls: nCalls, premiumCalls, errorCalls });
    }

    subjects.push({
      externalId, persona,
      convertProb: cfg.convertProb, // used by Phase 3 to assign outcomes (NOT in events)
      sessions: sessionLog,
      last_activity: sessionLog[sessionLog.length - 1]?.sim_ts,
    });
  }
}

// ---- flush + write --------------------------------------------------------
await client.flushNow();
let prev = -1;
while (sink.records.length !== prev) { prev = sink.records.length; await client.flushNow(); await new Promise((r) => setTimeout(r, 20)); }

const events = sink.records.filter((r) => r.path.endsWith('/mcp-events')).flatMap((r) => r.body.events);
const eventsFile = path.join(dataDir, 'phase2-events.jsonl');
fs.writeFileSync(eventsFile, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
const subjectsFile = path.join(dataDir, 'phase2-subjects.json');
fs.writeFileSync(subjectsFile, JSON.stringify(subjects, null, 2));

// ---- summary --------------------------------------------------------------
const byPersona = {};
for (const subj of subjects) {
  const p = (byPersona[subj.persona] ??= { subjects: 0, sessions: 0 });
  p.subjects++; p.sessions += subj.sessions.length;
}
const premiumEvents = events.filter((e) => PREMIUM_TOOLS.includes(e.tool_name)).length;
const errorEvents = events.filter((e) => e.result_status === 'error').length;

console.log('=== Phase 2 traffic generated ===');
console.log('subjects:', subjects.length, '| sessions:', sessionSeq, '| events:', events.length);
console.log('premium-tool events:', premiumEvents, `(${((premiumEvents / events.length) * 100).toFixed(1)}%)`);
console.log('error events:', errorEvents, `(${((errorEvents / events.length) * 100).toFixed(1)}%)`);
console.log('distinct subjects (anon) in events:', new Set(events.map((e) => e.anonymous_id)).size);
console.log('distinct sessions in events:', new Set(events.map((e) => e.session_id)).size);
console.log('\nper persona (subjects / sessions):');
for (const [p, v] of Object.entries(byPersona)) console.log(`  ${p.padEnd(22)} ${v.subjects} / ${v.sessions}`);
console.log('\nwrote:', eventsFile);
console.log('wrote:', subjectsFile);
