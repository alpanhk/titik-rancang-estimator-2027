import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { cloudProjects, cloudVersions } from "@/db/schema";
import { fail, guarded, isUuid, json } from "@/server/cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return guarded(req, async (ws) => {
    if (!isUuid(id)) return fail(400, "ID versi tidak sah");
    const [v] = await db
      .select({ payload: cloudVersions.payload, revision: cloudVersions.revision, cloudId: cloudVersions.cloudId })
      .from(cloudVersions).innerJoin(cloudProjects, eq(cloudProjects.id, cloudVersions.cloudId))
      .where(and(eq(cloudVersions.id, id), eq(cloudProjects.workspaceHash, ws)));
    return v ? json(v) : fail(404, "Versi tidak ditemukan di ruang kerja ini");
  });
}
