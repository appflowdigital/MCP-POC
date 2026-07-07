// Deterministic mock dataset for a private-company / funding-data vendor
// (Crunchbase-style). No randomness — reproducible across runs.

const SECTORS = ['fintech', 'devtools', 'healthtech', 'ai-infra', 'ecommerce', 'cybersecurity', 'climate', 'logistics'];
const STAGES = ['seed', 'series-a', 'series-b', 'series-c', 'growth'];
const CITIES = ['San Francisco, US', 'New York, US', 'Austin, US', 'Boston, US', 'Seattle, US', 'London, UK', 'Berlin, DE', 'Toronto, CA'];
const INVESTORS = ['Sequoia', 'a16z', 'Accel', 'Benchmark', 'Index Ventures', 'Lightspeed', 'Founders Fund', 'Greylock', 'Bessemer', 'General Catalyst'];
const NAMES = [
  'DataForge', 'NimbusAI', 'LedgerLoop', 'VaultPay', 'HelixHealth', 'CargoPilot', 'SentryNet', 'BloomEnergy',
  'QuantLayer', 'PixelCraft', 'FlowState', 'AtlasDB', 'BeaconCRM', 'CircuitLabs', 'DriftAnalytics', 'EmberPay',
  'ForgeML', 'GridGuard', 'HarborStack', 'IonWorks', 'JetStream', 'KiteMetrics', 'LumenAI', 'MeshCloud',
  'NovaLedger', 'OrbitOps', 'PulseHealth', 'QuiverPay', 'RelayCore', 'StrataSec', 'TideLogistics', 'UmbraAI',
  'VertexData', 'WardenSec', 'XenonLabs', 'YieldPay', 'ZephyrCloud', 'AeroForge', 'BoltCRM', 'CedarHealth',
];

const pick = (arr, n) => arr[((n % arr.length) + arr.length) % arr.length];

function buildCompany(i) {
  const id = `co_${1000 + i}`;
  const name = NAMES[i % NAMES.length];
  const sector = pick(SECTORS, i);
  const stageIdx = i % STAGES.length;
  const stage = STAGES[stageIdx];
  const location = pick(CITIES, i * 3);
  const founded = 2012 + (i % 11);

  const roundsCount = 1 + (i % 4);
  const seriesNames = ['Seed', 'Series A', 'Series B', 'Series C', 'Series D'];
  const funding_rounds = Array.from({ length: roundsCount }, (_, r) => ({
    series: seriesNames[r] ?? `Round ${r + 1}`,
    amount_usd: (5 + r * 18 + (i % 5) * 4) * 1_000_000,
    date: `${founded + r + 1}-${String(1 + ((i + r) % 12)).padStart(2, '0')}-15`,
    lead_investor: pick(INVESTORS, i + r),
  }));

  const investors = Array.from(new Set([
    ...funding_rounds.map((r) => r.lead_investor),
    pick(INVESTORS, i + 3),
    pick(INVESTORS, i + 7),
  ]));

  const total_raised_usd = funding_rounds.reduce((s, r) => s + r.amount_usd, 0);
  const valuation_usd = total_raised_usd * (4 + (i % 6));
  const revenue_estimate_usd = Math.round(valuation_usd / (8 + (i % 7)));
  const growth_rate_pct = 15 + ((i * 7) % 120);

  const current_headcount = 15 + stageIdx * 55 + (i % 25);
  const headcount_history = Array.from({ length: 4 }, (_, q) => ({
    period: `${2024 + Math.floor(q / 4)}-Q${(q % 4) + 1}`,
    count: Math.round(current_headcount * (0.6 + q * 0.13)),
  }));

  return {
    id, name, sector, stage, location, founded,
    website: `https://${name.toLowerCase()}.example.com`,
    description: `${name} is a ${stage} ${sector} company based in ${location}.`,
    funding_rounds,
    investors,
    total_raised_usd,
    valuation: { valuation_usd, as_of: '2026-Q2', revenue_estimate_usd, growth_rate_pct },
    headcount: { current: current_headcount, growth_rate_pct, history: headcount_history },
  };
}

export const COMPANIES = Array.from({ length: 40 }, (_, i) => buildCompany(i));
const BY_ID = new Map(COMPANIES.map((c) => [c.id, c]));

export function getCompany(id) {
  return BY_ID.get(id) ?? null;
}

export function searchCompanies({ sector, stage, location, limit = 10 } = {}) {
  let out = COMPANIES;
  if (sector) out = out.filter((c) => c.sector === sector);
  if (stage) out = out.filter((c) => c.stage === stage);
  if (location) out = out.filter((c) => c.location.toLowerCase().includes(String(location).toLowerCase()));
  return out.slice(0, limit).map((c) => ({ id: c.id, name: c.name, sector: c.sector, stage: c.stage, location: c.location }));
}

// Which tools represent premium/gated data — used later as an intent signal.
export const PREMIUM_TOOLS = new Set(['get_valuation', 'get_headcount_trends']);
