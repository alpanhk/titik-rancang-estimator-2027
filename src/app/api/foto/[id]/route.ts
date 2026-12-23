import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { photos } from "@/db/schema";
import { fail, guarded, isUuid, json } from "@/server/cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return guarded(req, async (ws) => {
    if (!isUuid(id)) return fail(400, "ID foto tidak sah");
    const gone = await db.delete(photos).where(and(eq(photos.id, id), eq(photos.workspaceHash, ws))).returning({ id: photos.id });
    return gone.length ? json({ deleted: true }) : fail(404, "Foto tidak ditemukan di ruang kerja ini");
  });
}
