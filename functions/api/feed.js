// Cloudflare Pages Function: Public read-only seismograph feed from Cloudflare D1
// Routes:
//   GET /api/feed            -> latest live snapshot + 24h helicorder + event list + EMSC
//   GET /api/feed?event=ID   -> detailed waveform + FFT + spectrogram for a specific event

function jsonError(body, status = 404) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Feed-Backend": "cloudflare-d1",
    },
  });
}

export async function onRequestOptions() {
  return new Response(null, { status: 204 });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  if (!env.DB) {
    return jsonError({ error: "Server misconfigured: D1 binding DB is required" }, 500);
  }

  const url = new URL(request.url);
  const eventId = url.searchParams.get("event");
  const key = eventId ? `event/${eventId}` : "latest-feed";

  let row;
  try {
    row = await env.DB.prepare("SELECT v FROM kv WHERE k = ?").bind(key).first();
  } catch (err) {
    const msg = String(err?.message || err);
    if (msg.includes("no such table")) {
      return jsonError(
        eventId
          ? { error: "Event not found" }
          : { error: "Ο σταθμός PROT δεν έχει στείλει ακόμα δεδομένα στο Cloud." },
        404
      );
    }
    return jsonError({ error: "D1 read failed", detail: msg }, 500);
  }

  if (!row || !row.v) {
    return jsonError(
      eventId
        ? { error: "Event not found" }
        : { error: "Ο σταθμός PROT δεν έχει στείλει ακόμα δεδομένα στο Cloud." },
      404
    );
  }

  const cacheHeader = eventId
    ? "public, max-age=60, s-maxage=60"
    : "public, max-age=10, s-maxage=10";

  return new Response(row.v, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheHeader,
      "X-Feed-Backend": "cloudflare-d1",
    },
  });
}

export async function onRequest() {
  return jsonError({ error: "Method Not Allowed" }, 405);
}
