import { getStore } from "@netlify/blobs";

/**
 * Receives live snapshots POSTed every 15-30s by the school PC (station/publishers.py)
 * and persists them into Netlify Blobs for the public school seismograph dashboard.
 */
export default async (req, _context) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }
  if (req.method !== "POST") {
    return Response.json({ error: "Method Not Allowed" }, { status: 405 });
  }

  const expectedKey = (Netlify.env.get("STATION_API_KEY") || "").trim();
  if (!expectedKey) {
    return Response.json(
      { error: "Server misconfigured: STATION_API_KEY environment variable is required" },
      { status: 500 }
    );
  }
  const providedKey = (req.headers.get("x-station-key") || "").trim();
  if (!providedKey || providedKey !== expectedKey) {
    return Response.json({ error: "Unauthorized station key" }, { status: 401 });
  }

  // Guard against oversized payloads (max 2.5 MB)
  const contentLen = parseInt(req.headers.get("content-length") || "0", 10);
  if (contentLen > 2_500_000) {
    return Response.json({ error: "Payload too large (max 2.5 MB)" }, { status: 413 });
  }

  let payload;
  try {
    const rawText = await req.text();
    if (rawText.length > 2_500_000) {
      return Response.json({ error: "Payload too large (max 2.5 MB)" }, { status: 413 });
    }
    payload = JSON.parse(rawText);
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const store = getStore("prot-seismograph");

  // Store individual event details separately so the main feed stays lightweight
  const eventDetails = payload.event_details || {};
  const detailKeys = Object.keys(eventDetails);
  for (const evId of detailKeys) {
    await store.setJSON(`event/${evId}`, eventDetails[evId]);
  }

  const slimFeed = { ...payload };
  delete slimFeed.event_details;

  await store.setJSON("latest-feed", slimFeed);

  return Response.json({
    ok: true,
    stored_utc: new Date().toISOString(),
    events_saved: detailKeys.length,
  });
};
