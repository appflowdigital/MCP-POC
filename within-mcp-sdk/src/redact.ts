const DEFAULT_SECRET_KEY_PATTERNS = [
  'auth',
  'authorization',
  'cookie',
  'token',
  'secret',
  'password',
  'api_key',
  'apikey',
  'access_token',
  'refresh_token',
  'ssn',
  'card',
  'cvv',
];

export interface RedactionOptions {
  maxFieldBytes: number;
  maxEventBytes: number;
  redactKeys?: string[];
}

export function redactValue(value: unknown, options: RedactionOptions): unknown {
  const seen = new WeakSet<object>();
  const redacted = redactAny(value, options, seen, '');
  return enforceEventLimit(redacted, options.maxEventBytes);
}

function redactAny(
  value: unknown,
  options: RedactionOptions,
  seen: WeakSet<object>,
  key: string,
): unknown {
  if (isSecretKey(key, options.redactKeys)) return '[redacted]';
  if (value == null) return value;
  if (typeof value === 'string') return truncateString(value, options.maxFieldBytes);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return '[binary omitted]';
  if (value instanceof Error) {
    return {
      name: value.name,
      message: truncateString(value.message, options.maxFieldBytes),
    };
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    return value.slice(0, 100).map((item) => redactAny(item, options, seen, key));
  }
  if (typeof value === 'object') {
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
      const redacted = redactAny(childValue, options, seen, childKey);
      if (redacted !== undefined) out[childKey] = redacted;
    }
    return out;
  }
  return String(value);
}

function isSecretKey(key: string, extra: string[] | undefined): boolean {
  const normalized = key.toLowerCase().replace(/[-\s]/g, '_');
  const patterns = extra && extra.length > 0
    ? [...DEFAULT_SECRET_KEY_PATTERNS, ...extra.map((v) => v.toLowerCase())]
    : DEFAULT_SECRET_KEY_PATTERNS;
  return patterns.some((pattern) => normalized.includes(pattern));
}

function truncateString(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  return `${value.slice(0, maxBytes)}[truncated ${Buffer.byteLength(value, 'utf8')} bytes]`;
}

function enforceEventLimit(value: unknown, maxBytes: number): unknown {
  try {
    const json = JSON.stringify(value);
    if (!json || Buffer.byteLength(json, 'utf8') <= maxBytes) return value;
    return { omitted: true, reason: `payload exceeded ${maxBytes} bytes` };
  } catch {
    return { omitted: true, reason: 'payload was not serializable' };
  }
}
