import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { cloudProjects, cloudVersions } from "@/db/schema";
import { fail, guarded, isUuid, json } from "@/server/cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guarded(req, async (ws) => {
    if (!isUuid(id)) return fail(400, "ID proyek server tidak sah");
    const [own] = await db.select({ id: cloudProjects.id }).from(cloudProjects).where(and(eq(cloudProjects.id, id), eq(cloudProjects.workspaceHash, ws)));
    if (!own) return fail(404, "Proyek tidak ditemukan di ruang kerja ini");
    const versions = await db
      .select({ id: cloudVersions.id, revision: cloudVersions.revision, kind: cloudVersions.kind, label: cloudVersions.label, bytes: cloudVersions.bytes, total: cloudVersions.total, itemCount: cloudVersions.itemCount, createdAt: cloudVersions.createdAt })
      .from(cloudVersions).where(eq(cloudVersions.cloudId, id)).orderBy(desc(cloudVersions.revision)).limit(300);
    return json({ versions });
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return guarded(req, async (ws) => {
    if (!isUuid(id)) return fail(400, "ID proyek server tidak sah");
    const gone = await db.delete(cloudProjects).where(and(eq(cloudProjects.id, id), eq(cloudProjects.workspaceHash, ws))).returning({ id: cloudProjects.id });
    return gone.length ? json({ deleted: true }) : fail(404, "Proyek tidak ditemukan di ruang kerja ini");
  });
}
