import { getStore } from "@netlify/blobs";

/**
 * Public read-only feed for the Netlify Cloud Dashboard.
 *   GET /.netlify/functions/feed            -> latest live snapshot + 24h helicorder + event list + EMSC
 *   GET /.netlify/functions/feed?event=ID   -> detailed waveform + FFT + spectrogram for a specific event
 */
export default async (req, _context) => {
  if (req.method !== "GET") {
    return Response.json({ error: "Method Not Allowed" }, { status: 405 });
  }

  const url = new URL(req.url);
  const eventId = url.searchParams.get("event");
  const store = getStore("prot-seismograph");

  if (eventId) {
    const detail = await store.get(`event/${eventId}`, { type: "json" });
    if (!detail) {
      return Response.json({ error: "Event not found" }, { status: 404 });
    }
    return Response.json(detail, {
      headers: { "Cache-Control": "public, max-age=60" },
    });
  }

  const feed = await store.get("latest-feed", { type: "json" });
  if (!feed) {
    return Response.json(
      { error: "Ο σταθμός PROT δεν έχει στείλει ακόμα δεδομένα στο Cloud." },
      { status: 404 }
    );
  }

  return Response.json(feed, {
    headers: { "Cache-Control": "public, max-age=10" },
  });
};
