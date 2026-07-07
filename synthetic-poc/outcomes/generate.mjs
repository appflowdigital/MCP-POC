// Phase 3 — synthetic business outcomes + attribution.
// Reads the Phase 2 subjects (persona + convertProb + session times) and the
// captured events, generates outcome events (signup / trial / demo / upgrade)
// correlated to persona, then joins them to activity on the identity anchor
// (externalId) with a time window to produce a leakage-safe labeled dataset.
//
// Deterministic (seeded). Run:  node outcomes/generate.mjs   (from synthetic-poc/)
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, '..', 'data');

const subjects = JSON.parse(fs.readFileSync(path.join(dataDir, 'phase2-subjects.json'), 'utf8'));
const events = fs.readFileSync(path.join(dataDir, 'phase2-events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

// ---- deterministic RNG ----
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(30030703);
const rand = () => rng();
const randInt = (min, max) => min + Math.floor(rand() * (max - min + 1));
const chance = (p) => rand() < p;

const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const ATTRIBUTION_WINDOW_DAYS = 30;

const PLANS = { enterprise_evaluator: 'enterprise', serious_buyer: 'team', power_user: 'team' };

const outcomeEvents = [];
const labels = [];

for (const subj of subjects) {
  const sessionTs = subj.sessions.map((s) => Date.parse(s.sim_ts)).sort((a, b) => a - b);
  const firstTs = sessionTs[0];
  const lastTs = sessionTs[sessionTs.length - 1];

  const converted = chance(subj.convertProb);
  // Near-term / proxy funnel — converters always sign up + trial; some non-converters do too.
  const didSignup = converted || chance(0.4);
  const didTrial = converted || chance(0.15);

  const push = (event, ms, extra = {}) => outcomeEvents.push({ externalId: subj.externalId, event, occurred_at: iso(ms), ...extra });

  // signup slightly before first activity (they sign up, then start using).
  const signupTs = firstTs - randInt(0, 2) * DAY - 6 * 60 * 60 * 1000;
  if (didSignup) push('signup', signupTs);
  if (didTrial) push('trial_started', firstTs + randInt(0, 2) * DAY);

  let conversionTs = null;
  if (converted) {
    if (chance(0.5)) push('demo_request', lastTs + randInt(1, 5) * DAY);
    conversionTs = lastTs + randInt(3, 14) * DAY; // the delayed conversion Pete flagged
    push('upgraded', conversionTs, { plan: PLANS[subj.persona] ?? 'pro' });
  }

  labels.push({
    externalId: subj.externalId,
    persona: subj.persona,
    converted,
    conversion_ts: conversionTs ? iso(conversionTs) : null,
    signup: didSignup,
    trial: didTrial,
    n_sessions: subj.sessions.length,
    first_activity: iso(firstTs),
    last_activity: iso(lastTs),
  });
}

// ---- attribution: label each session, enforce leakage window ----
const labelByExt = new Map(labels.map((l) => [l.externalId, l]));
const sessions = [];
const seenSession = new Set();
for (const e of events) {
  const sid = e.session_id;
  if (!sid || seenSession.has(sid)) continue;
  seenSession.add(sid);
  const ext = e.identity?.externalId;
  const lab = labelByExt.get(ext);
  const sessionTs = Date.parse(e.metadata?.sim_ts);
  const convTs = lab?.conversion_ts ? Date.parse(lab.conversion_ts) : null;
  // within attribution window AND before conversion (leakage-safe)
  const withinWindow = convTs ? (convTs - sessionTs) <= ATTRIBUTION_WINDOW_DAYS * DAY && sessionTs < convTs : true;
  sessions.push({
    session_id: sid,
    externalId: ext,
    persona: lab?.persona,
    session_ts: e.metadata?.sim_ts,
    converted: !!lab?.converted,
    conversion_ts: lab?.conversion_ts ?? null,
    eligible: withinWindow, // usable as a training row (features must predate conversion)
  });
}

// ---- write ----
fs.writeFileSync(path.join(dataDir, 'phase3-outcomes.jsonl'), outcomeEvents.map((o) => JSON.stringify(o)).join('\n') + '\n');
fs.writeFileSync(path.join(dataDir, 'phase3-labels.json'), JSON.stringify({ attribution_window_days: ATTRIBUTION_WINDOW_DAYS, subjects: labels, sessions }, null, 2));

// ---- summary ----
const converters = labels.filter((l) => l.converted);
const posSessions = sessions.filter((s) => s.converted && s.eligible);
console.log('=== Phase 3 outcomes + attribution ===');
console.log('outcome events:', outcomeEvents.length, '| types:', [...new Set(outcomeEvents.map((o) => o.event))].join(', '));
console.log(`converters: ${converters.length}/${labels.length} subjects (${((converters.length / labels.length) * 100).toFixed(0)}%)`);
console.log('signup events:', outcomeEvents.filter((o) => o.event === 'signup').length, '| trials:', outcomeEvents.filter((o) => o.event === 'trial_started').length, '| upgrades:', outcomeEvents.filter((o) => o.event === 'upgraded').length);
console.log('\nconverters by persona:');
const byP = {};
for (const l of labels) { const b = (byP[l.persona] ??= { conv: 0, tot: 0 }); b.tot++; if (l.converted) b.conv++; }
for (const [p, v] of Object.entries(byP)) console.log(`  ${p.padEnd(22)} ${v.conv}/${v.tot}`);
console.log('\nsession-level labels:', sessions.length, 'total |', posSessions.length, 'positive & eligible |', sessions.filter((s) => !s.eligible).length, 'dropped (leakage/window)');
console.log('\nwrote: data/phase3-outcomes.jsonl');
console.log('wrote: data/phase3-labels.json');
