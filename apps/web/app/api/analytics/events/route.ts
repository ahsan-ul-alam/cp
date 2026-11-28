import { connection, type NextRequest } from "next/server";
import { getPrisma, ingestTelemetry, recordSystemError } from "@chor-police/database";
import { telemetryBatchSchema } from "@chor-police/shared";
import { clientAddress, isSameOrigin } from "@/lib/admin/http";
import { recordFailure } from "@/lib/admin/metrics";
import { telemetryLimiter } from "@/lib/admin/rate-limit";

const MAX_BYTES = 32 * 1024;
const headers = { "cache-control": "no-store" };

/**
 * Telemetry for browser-only modes (bots, local pass-and-play). Anonymous and idempotent:
 * see packages/shared/src/analytics.ts for exactly what is (and is not) accepted.
 * Responds 200 with `settledIds` so the client can drop delivered, duplicate or permanently
 * invalid events from its offline buffer; 429/503 mean "keep them and retry later".
 */
export async function POST(req: NextRequest) {
  await connection();
  if (!isSameOrigin(req)) return Response.json({ error: "cross_origin" }, { status: 403, headers });
  if (!telemetryLimiter().take(clientAddress(req)))
    return Response.json({ error: "rate_limited" }, { status: 429, headers });
  const db = getPrisma();
  if (!db) return Response.json({ error: "unavailable" }, { status: 503, headers });

  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES) return Response.json({ error: "too_large" }, { status: 413, headers });
  let raw: unknown;
  try {
    const text = await req.text();
    if (text.length > MAX_BYTES) return Response.json({ error: "too_large" }, { status: 413, headers });
    raw = JSON.parse(text);
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400, headers });
  }
  const batch = telemetryBatchSchema.safeParse(raw);
  if (!batch.success) return Response.json({ error: "invalid_payload" }, { status: 400, headers });

  try {
    const result = await ingestTelemetry(db, batch.data.browserId, batch.data.events);
    return Response.json(result, { headers });
  } catch (err) {
    recordFailure("/api/analytics/events", err);
    void recordSystemError(db, {
      source: "web",
      code: "telemetry_ingest_failed",
      message: err instanceof Error ? err.message : String(err),
    }).catch(() => {});
    return Response.json({ error: "unavailable" }, { status: 503, headers });
  }
}
