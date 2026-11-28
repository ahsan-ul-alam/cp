import { connection } from "next/server";

export async function GET() {
  await connection();
  return Response.json(
    { ok: true, service: "chor-police-web", db: !!process.env.DATABASE_URL },
    { headers: { "cache-control": "no-store" } },
  );
}
