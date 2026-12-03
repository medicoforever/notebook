/**
 * SourceNotebook Shared Archive Proxy — Cloudflare Worker
 *
 * Holds your private Gemini API keys securely in Cloudflare Secrets
 * (`ARCHIVE_KEYS_JSON` + `ACCESS_PASSCODE`) so colleagues can query your
 * archive.db File Search stores (using either your Worker keys or their
 * own Gemini API key for final reasoning) without ever seeing your keys.
 */

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

const RETRIEVER_MODELS = [
  'gemini-2.5-flash',
  'gemini-robotics-er-2-preview',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
];

const DEEP_RETRIEVER_MODELS = [
  'gemini-robotics-er-2-preview',
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
];

function isOriginAllowed(origin, env) {
  if (!origin) return false;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  const allowed = env.ALLOWED_ORIGIN || '';
  if (!allowed) return true;
  const allowedList = allowed.split(',').map((s) => s.trim()).filter(Boolean);
  return allowedList.includes(origin);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = env.ALLOWED_ORIGIN || '';
  let allowOrigin = '*';
  if (origin && isOriginAllowed(origin, env)) {
    allowOrigin = origin;
  } else if (allowed) {
    const allowedList = allowed.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = allowedList[0] || '*';
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Archive-Passcode, X-Archive-Client',
    'Access-Control-Max-Age': '86400',
  };
}

function jsonResponse(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function parseKeysMap(env) {
  try {
    const parsed = JSON.parse(env.ARCHIVE_KEYS_JSON || '{}');
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // Ignore malformed JSON
  }
  return {};
}

function authorize(request, env, headers) {
  const expected = env.ACCESS_PASSCODE || '';
  if (!expected) {
    return jsonResponse(
      { error: { message: 'Worker ACCESS_PASSCODE secret is not configured.' } },
      500,
      headers
    );
  }
  const provided = request.headers.get('X-Archive-Passcode') || '';
  if (!constantTimeEquals(provided, expected)) {
    return jsonResponse(
      { error: { message: 'Invalid Archive Proxy passcode.' } },
      401,
      headers
    );
  }
  return null;
}

function authorizeArchiveRetrieve(request, env, headers) {
  const expected = env.ACCESS_PASSCODE || '';
  const provided = request.headers.get('X-Archive-Passcode') || '';
  if (expected && provided && constantTimeEquals(provided, expected)) {
    return null;
  }
  if (env.ALLOW_KEY_ONLY_ARCHIVE_RETRIEVE === 'true') {
    const origin = request.headers.get('Origin') || '';
    if (origin && isOriginAllowed(origin, env)) {
      return null;
    }
    if (!origin && request.headers.get('X-Archive-Client') === 'sourcenotebook-key-only') {
      return null;
    }
  }
  return authorize(request, env, headers);
}

async function handleVerify(request, env, headers) {
  let bodyPasscode = '';
  try {
    const body = await request.json();
    bodyPasscode = body?.passcode || '';
  } catch {
    // Allow header-only check
  }
  const provided = request.headers.get('X-Archive-Passcode') || bodyPasscode;
  const expected = env.ACCESS_PASSCODE || '';
  if (!expected) {
    return jsonResponse(
      { ok: false, error: 'ACCESS_PASSCODE secret is missing on this Worker.' },
      500,
      headers
    );
  }
  if (!constantTimeEquals(provided, expected)) {
    return jsonResponse({ ok: false, error: 'Incorrect passcode.' }, 401, headers);
  }
  const keysMap = parseKeysMap(env);
  return jsonResponse(
    {
      ok: true,
      keyMasksLoaded: Object.keys(keysMap).length,
      fullProxyEnabled: env.ALLOW_FULL_PROXY !== 'false',
    },
    200,
    headers
  );
}

async function handleArchiveRetrieve(request, env, headers) {
  const authErr = authorizeArchiveRetrieve(request, env, headers);
  if (authErr) return authErr;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON body.' } }, 400, headers);
  }

  const requests = Array.isArray(body?.requests) ? body.requests.slice(0, 12) : [];
  if (requests.length === 0) {
    return jsonResponse({ error: { message: 'requests array is required.' } }, 400, headers);
  }

  const keysMap = parseKeysMap(env);
  const allKeys = Object.values(keysMap).filter((v) => typeof v === 'string' && v.length > 10);

  const results = await Promise.all(
    requests.map(async (item) => {
      const apiKey = keysMap[item.keyMask];
      if (!apiKey) {
        return {
          storeId: item.storeId,
          storeName: item.storeName,
          chunks: [],
          summaryText: '',
          error: `Owner key for mask ${item.keyMask} not found in Worker secrets.`,
        };
      }

      const topK = Math.max(4, Math.min(50, Number(item.topK) || 40));
      const preferDeepRetriever = item.preferDeepRetriever === true;
      const candidateModels = preferDeepRetriever ? DEEP_RETRIEVER_MODELS : RETRIEVER_MODELS;
      const fsTool = {
        fileSearchStoreNames: [item.storeName],
        topK,
      };
      if (item.metadataFilter && typeof item.metadataFilter === 'string') {
        fsTool.metadataFilter = item.metadataFilter;
      }
      const basePayload = {
        contents: [{ role: 'user', parts: [{ text: String(item.query || '') }] }],
        tools: [{ fileSearch: fsTool }],
      };

      let fallbackSummaryResult = null;

      for (const rModel of candidateModels) {
        try {
          const thinkingConfig = rModel.startsWith('gemini-2.5')
            ? { thinkingBudget: 0, includeThoughts: false }
            : preferDeepRetriever && rModel === 'gemini-robotics-er-2-preview'
              ? { thinkingLevel: 'LOW', includeThoughts: false }
              : { thinkingLevel: 'MINIMAL', includeThoughts: false };
          const modelCfg = {
            ...basePayload,
            generationConfig: { thinkingConfig },
          };

          const res = await fetch(`${GEMINI_BASE}/models/${rModel}:generateContent?key=${apiKey}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(modelCfg),
          });
          if (!res.ok) continue;
          const json = await res.json();
          const gm = json?.candidates?.[0]?.groundingMetadata;
          const chunks = Array.isArray(gm?.groundingChunks)
            ? gm.groundingChunks
                .map((c) => (c?.retrievedContext?.text || '').trim())
                .filter(Boolean)
            : [];
          const parts = json?.candidates?.[0]?.content?.parts;
          const summaryText = Array.isArray(parts)
            ? parts
                .filter((p) => !p?.thought && typeof p?.text === 'string')
                .map((p) => p.text)
                .join('\n')
                .trim()
            : '';

          if (chunks.length > 0) {
            return {
              storeId: item.storeId,
              storeName: item.storeName,
              chunks,
              summaryText,
              modelUsed: rModel,
            };
          }
          if (!fallbackSummaryResult && summaryText) {
            fallbackSummaryResult = {
              storeId: item.storeId,
              storeName: item.storeName,
              chunks: [],
              summaryText,
              modelUsed: rModel,
            };
          }
        } catch {
          // Try next fallback retriever model
        }
      }

      if (fallbackSummaryResult) {
        return fallbackSummaryResult;
      }

      return {
        storeId: item.storeId,
        storeName: item.storeName,
        chunks: [],
        summaryText: '',
        error: 'Retriever failed across candidate models.',
      };
    })
  );

  if (allKeys.length === 0) {
    return jsonResponse(
      { error: { message: 'ARCHIVE_KEYS_JSON has no valid keys on Worker.' } },
      500,
      headers
    );
  }

  return jsonResponse({ results }, 200, headers);
}

async function handleGenerateProxy(request, env, headers) {
  const authErr = authorize(request, env, headers);
  if (authErr) return authErr;

  if (env.ALLOW_FULL_PROXY === 'false') {
    return jsonResponse(
      {
        error: {
          message:
            'This proxy is configured for archive.db retrieval only. Add your own Gemini API key in "Add Gemini Key" for answer synthesis.',
        },
      },
      403,
      headers
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: { message: 'Invalid JSON body.' } }, 400, headers);
  }

  const model = String(body?.model || 'gemini-4-hydrogen').replace(/[^a-zA-Z0-9._-]/g, '');
  const stream = Boolean(body?.stream);
  const payload = body?.payload;
  if (!payload || typeof payload !== 'object') {
    return jsonResponse({ error: { message: 'Missing Gemini payload object.' } }, 400, headers);
  }

  const keysMap = parseKeysMap(env);
  const pool = Object.values(keysMap).filter((v) => typeof v === 'string' && v.length > 10);
  if (pool.length === 0) {
    return jsonResponse(
      { error: { message: 'ARCHIVE_KEYS_JSON is empty on Worker.' } },
      500,
      headers
    );
  }

  // Shuffle keys for even load distribution + failover
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  if (body?.preferredKeyMask && keysMap[body.preferredKeyMask]) {
    const pref = keysMap[body.preferredKeyMask];
    const idx = shuffled.indexOf(pref);
    if (idx > 0) {
      shuffled.splice(idx, 1);
      shuffled.unshift(pref);
    }
  }

  const endpoint = stream
    ? `${GEMINI_BASE}/models/${model}:streamGenerateContent?alt=sse`
    : `${GEMINI_BASE}/models/${model}:generateContent`;

  let lastStatus = 500;
  let lastText = '{"error":{"message":"Upstream Gemini error"}}';

  for (const apiKey of shuffled) {
    const fullUrl = `${endpoint}${endpoint.includes('?') ? '&' : '?'}key=${encodeURIComponent(apiKey)}`;
    const upstream = await fetch(fullUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (upstream.ok) {
      return new Response(upstream.body, {
        status: 200,
        headers: {
          'Content-Type': stream ? 'text/event-stream; charset=utf-8' : 'application/json',
          'Cache-Control': 'no-cache',
          ...headers,
        },
      });
    }

    lastStatus = upstream.status;
    lastText = await upstream.text();
    // Retry next key on rate limit / transient overload
    if (upstream.status !== 429 && upstream.status !== 503 && upstream.status !== 500) {
      break;
    }
  }

  return new Response(lastText, {
    status: lastStatus,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export default {
  async fetch(request, env) {
    const headers = corsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && path === '/') {
      const keysMap = parseKeysMap(env);
      return jsonResponse(
        {
          service: 'SourceNotebook Shared Archive Proxy',
          endpoints: ['/verify', '/archive-retrieve', '/generate'],
          storesLoaded: Object.keys(keysMap).length,
          keyOnlyArchiveEnabled: env.ALLOW_KEY_ONLY_ARCHIVE_RETRIEVE === 'true',
        },
        200,
        headers
      );
    }

    if (request.method === 'POST' && path === '/verify') {
      return handleVerify(request, env, headers);
    }
    if (request.method === 'POST' && path === '/archive-retrieve') {
      return handleArchiveRetrieve(request, env, headers);
    }
    if (request.method === 'POST' && path === '/generate') {
      return handleGenerateProxy(request, env, headers);
    }

    return jsonResponse({ error: { message: 'Not found' } }, 404, headers);
  },
};
