import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { cloudProjects, cloudVersions } from "@/db/schema";
import { fail, guarded, inspectPayload, isUuid, json, KEEP_AUTO_VERSIONS, MAX_PAYLOAD_BYTES, sha256 } from "@/server/cloud";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return guarded(req, async (ws) => {
    const rows = await db.select().from(cloudProjects).where(eq(cloudProjects.workspaceHash, ws)).orderBy(desc(cloudProjects.updatedAt)).limit(200);
    return json({ projects: rows.map((r) => ({ id: r.id, projectId: r.projectId, name: r.name, location: r.location, owner: r.owner, revision: r.revision, total: r.total, itemCount: r.itemCount, updatedAt: r.updatedAt })) });
  });
}

export function POST(req: Request) {
  return guarded(req, async (ws) => {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_PAYLOAD_BYTES * 1.2) return fail(413, "Proyek terlalu besar untuk disimpan ke server");
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!b || typeof b.payload !== "string") return fail(400, "Permintaan tidak lengkap");
    const payload = b.payload, bytes = Buffer.byteLength(payload);
    if (bytes > MAX_PAYLOAD_BYTES) return fail(413, "Proyek terlalu besar untuk disimpan ke server");
    if (b.cloudId !== undefined && !isUuid(b.cloudId)) return fail(400, "ID proyek server tidak sah");
    const info = inspectPayload(payload);
    if (typeof info === "string") return fail(422, info);
    const kind = b.kind === "auto" ? "auto" as const : "manual" as const;
    const label = typeof b.label === "string" ? b.label.trim().slice(0, 120) : "";
    const hash = sha256(payload), force = b.force === true, baseRevision = typeof b.baseRevision === "number" ? b.baseRevision : null;

    return db.transaction(async (tx) => {
      const where = isUuid(b.cloudId) ? and(eq(cloudProjects.id, b.cloudId), eq(cloudProjects.workspaceHash, ws)) : and(eq(cloudProjects.workspaceHash, ws), eq(cloudProjects.projectId, info.projectId));
      let [row] = await tx.select().from(cloudProjects).where(where).for("update");
      if (!row && isUuid(b.cloudId)) return fail(404, "Proyek sudah dihapus dari server — simpan lagi untuk membuat salinan baru");
      if (!row) {
        [row] = await tx.insert(cloudProjects).values({ workspaceHash: ws, projectId: info.projectId, name: info.name }).onConflictDoNothing().returning();
        if (!row) return fail(409, "Proyek ini sedang disimpan dari perangkat lain — coba lagi");
      } else if (!force && baseRevision !== row.revision) {
        return fail(409, "Versi server lebih baru dari versi di peramban ini", { revision: row.revision, cloudId: row.id });
      }
      const [last] = await tx.select({ sha256: cloudVersions.sha256 }).from(cloudVersions).where(and(eq(cloudVersions.cloudId, row.id), eq(cloudVersions.revision, row.revision)));
      if (last?.sha256 === hash && !label) return json({ cloudId: row.id, revision: row.revision, unchanged: true });

      const revision = row.revision + 1;
      await tx.insert(cloudVersions).values({ cloudId: row.id, revision, kind, label, sha256: hash, bytes, total: info.total, itemCount: info.itemCount, payload });
      await tx.update(cloudProjects).set({ revision, name: info.name, location: info.location, owner: info.owner, total: info.total, itemCount: info.itemCount, updatedAt: new Date() }).where(eq(cloudProjects.id, row.id));
      const old = await tx.select({ id: cloudVersions.id }).from(cloudVersions).where(and(eq(cloudVersions.cloudId, row.id), eq(cloudVersions.kind, "auto"), eq(cloudVersions.label, ""))).orderBy(desc(cloudVersions.revision)).offset(KEEP_AUTO_VERSIONS);
      if (old.length) await tx.delete(cloudVersions).where(inArray(cloudVersions.id, old.map((x) => x.id)));
      return json({ cloudId: row.id, revision });
    });
  });
}
