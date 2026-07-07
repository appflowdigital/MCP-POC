// Diagnose whether the configured base URL actually serves the ingest API.
// A real ingest endpoint should return JSON (and reject a bad/no token with 401),
// NOT an HTML page.
const base = process.env.WITHIN_SDK_INGEST_BASE_URL;
const key = process.env.WITHIN_SDK_API_KEY;

async function probe(method, path, headers = {}) {
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: method === 'POST' ? JSON.stringify({ vendor_slug: 'william-test', events: [] }) : undefined,
    });
    const ct = res.headers.get('content-type') || '';
    const powered = res.headers.get('x-powered-by') || '';
    const text = await res.text();
    console.log(`${method} ${path}`);
    console.log(`  status: ${res.status} ${res.statusText} | content-type: ${ct} | x-powered-by: ${powered}`);
    console.log(`  body[0..90]: ${text.slice(0, 90).replace(/\n/g, ' ')}`);
  } catch (e) {
    console.log(`${method} ${path} -> ERROR ${e.message}`);
  }
}

console.log('BASE:', base, '\n');
await probe('POST', '/api/sdk/mcp-events', { authorization: `Bearer ${key}` });
await probe('POST', '/api/sdk/mcp-events', { authorization: 'Bearer WRONG_KEY' }); // does it 401?
await probe('GET', '/api/sdk/mcp-events');
await probe('GET', '/api/health');
await probe('GET', '/');
