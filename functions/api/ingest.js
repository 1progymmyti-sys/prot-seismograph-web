// Cloudflare Pages Function: Live seismograph snapshot ingest into Cloudflare D1
// Route: POST /api/ingest (auth via x-station-key matching env.STATION_API_KEY)

const MAX_PAYLOAD_BYTES = 2_500_000;
const MAX_D1_ROW_BYTES = 1_900_000;

const CREATE_KV_SQL = `
CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

function jsonResp(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Feed-Backend": "cloudflare-d1",
      ...extraHeaders,
    },
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204 });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const expectedKey = String(env.STATION_API_KEY || "").trim();
  if (!expectedKey) {
    return jsonResp(
      { error: "Server misconfigured: STATION_API_KEY environment variable is required" },
      500
    );
  }

  const providedKey = String(request.headers.get("x-station-key") || "").trim();
  if (!providedKey || providedKey !== expectedKey) {
    return jsonResp({ error: "Unauthorized station key" }, 401);
  }

  if (!env.DB) {
    return jsonResp(
      { error: "Server misconfigured: D1 binding DB is required" },
      500
    );
  }

  const contentLen = parseInt(request.headers.get("content-length") || "0", 10);
  if (contentLen > MAX_PAYLOAD_BYTES) {
    return jsonResp({ error: "Payload too large (max 2.5 MB)" }, 413);
  }

  let payload;
  try {
    const rawText = await request.text();
    if (rawText.length > MAX_PAYLOAD_BYTES) {
      return jsonResp({ error: "Payload too large (max 2.5 MB)" }, 413);
    }
    payload = JSON.parse(rawText);
  } catch {
    return jsonResp({ error: "Invalid JSON body" }, 400);
  }

  const now = Date.now();
  const eventDetails = payload.event_details || {};
  const detailKeys = Object.keys(eventDetails);

  const slimFeed = { ...payload };
  delete slimFeed.event_details;
  const slimFeedJson = JSON.stringify(slimFeed);

  if (slimFeedJson.length > MAX_D1_ROW_BYTES) {
    return jsonResp({ error: "Feed snapshot exceeds D1 row size limit (1.9 MB)" }, 413);
  }

  const upsertSql = "INSERT OR REPLACE INTO kv (k, v, updated_at) VALUES (?, ?, ?)";
  const statements = [];
  let savedEvents = 0;

  for (const evId of detailKeys) {
    const evJson = JSON.stringify(eventDetails[evId]);
    if (evJson.length <= MAX_D1_ROW_BYTES) {
      statements.push(env.DB.prepare(upsertSql).bind(`event/${evId}`, evJson, now));
      savedEvents++;
    }
  }
  statements.push(env.DB.prepare(upsertSql).bind("latest-feed", slimFeedJson, now));

  try {
    await env.DB.batch(statements);
  } catch (err) {
    const msg = String(err?.message || err);
    if (msg.includes("no such table")) {
      await env.DB.prepare(CREATE_KV_SQL).run();
      await env.DB.batch(statements);
    } else {
      return jsonResp({ error: "D1 write failed", detail: msg }, 500);
    }
  }

  return jsonResp({
    ok: true,
    backend: "cloudflare-d1",
    stored_utc: new Date(now).toISOString(),
    events_saved: savedEvents,
  });
}

export async function onRequest() {
  return jsonResp({ error: "Method Not Allowed" }, 405);
}
