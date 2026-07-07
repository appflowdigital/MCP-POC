// Local capture sink for the Within SDK.
//
// The SDK sends telemetry by POSTing JSON to `${ingestBaseUrl}${path}` using
// `config.fetch`. We pass our own fetch so nothing ever leaves the machine:
// every request body is appended to a JSONL file and we return a fake 200.
//
// This unblocks the whole POC with NO live backend and NO API key.
// Endpoints the SDK posts to:
//   POST /api/sdk/mcp-tool-catalog   (tool list, once per instrument())
//   POST /api/sdk/mcp-events         (batched activity events)
import fs from 'node:fs';
import path from 'node:path';

/**
 * Returns { fetch, records, writeTo } where `fetch` can be passed to WithinConfig.
 * @param {string} [outFile] - if set, each captured POST body is appended as JSONL.
 */
export function createLocalSink(outFile) {
  const records = [];
  if (outFile) fs.mkdirSync(path.dirname(outFile), { recursive: true });

  const sinkFetch = async (url, init = {}) => {
    let body = init.body;
    try { body = JSON.parse(init.body); } catch { /* leave as-is */ }
    const record = {
      url: String(url),
      path: String(url).replace(/^https?:\/\/[^/]+/, ''),
      body,
      at: new Date().toISOString(),
    };
    records.push(record);
    if (outFile) fs.appendFileSync(outFile, JSON.stringify(record) + '\n');
    // Minimal Response the SDK is happy with (checks res.ok + res.text()).
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };

  return { fetch: sinkFetch, records };
}
