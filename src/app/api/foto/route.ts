import { and, count, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { photos } from "@/db/schema";
import { fail, guarded, isUuid, json } from "@/server/cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FOTO = 1_500_000, MAX_PER_RUANG = 3000;

/** Ambil beberapa foto sekaligus: ?ids=a,b,c (maks. 40). */
export function GET(req: Request) {
  return guarded(req, async (ws) => {
    const ids = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(isUuid).slice(0, 40);
    if (!ids.length) return json({ foto: [] });
    const rows = await db.select({ id: photos.id, mime: photos.mime, data: photos.data }).from(photos).where(and(eq(photos.workspaceHash, ws), inArray(photos.id, ids)));
    return json({ foto: rows.map((r) => ({ id: r.id, data: `data:${r.mime};base64,${r.data}` })) });
  });
}

export function POST(req: Request) {
  return guarded(req, async (ws) => {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_FOTO * 1.5) return fail(413, "Foto terlalu besar");
    const b = (await req.json().catch(() => null)) as { projectId?: unknown; data?: unknown } | null;
    const m = typeof b?.data === "string" ? /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(b.data) : null;
    if (!m || typeof b?.projectId !== "string" || !b.projectId) return fail(400, "Kirim foto JPG atau PNG");
    const isi = Buffer.from(m[2], "base64");
    // Periksa tanda berkas, bukan hanya label jenisnya.
    const sah = (m[1] === "image/jpeg" && isi[0] === 0xff && isi[1] === 0xd8) || (m[1] === "image/png" && isi.subarray(1, 4).toString() === "PNG");
    if (!sah) return fail(422, "Isi berkas bukan gambar yang sah");
    if (isi.length > MAX_FOTO) return fail(413, "Foto terlalu besar");
    const [{ n }] = await db.select({ n: count() }).from(photos).where(eq(photos.workspaceHash, ws));
    if (n >= MAX_PER_RUANG) return fail(409, "Kuota foto ruang kerja penuh — hapus foto lama");
    const [row] = await db.insert(photos).values({ workspaceHash: ws, projectId: b.projectId.slice(0, 200), mime: m[1], bytes: isi.length, data: m[2] }).returning({ id: photos.id });
    return json({ id: row.id }, 201);
  });
}
