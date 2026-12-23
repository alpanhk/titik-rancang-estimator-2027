// Pembantu sisi server untuk penyimpanan proyek: identitas ruang kerja, validasi isi, dan jawaban galat seragam.
import { createHash } from "node:crypto";
import type { Project } from "@/domain/types";
import { totalsFor } from "@/domain/projectModel";
import { ensureSchema } from "./ensureSchema";

export const MAX_PAYLOAD_BYTES = 24 * 1024 * 1024;
export const KEEP_AUTO_VERSIONS = 25;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
export const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ error, ...extra }, status);
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Hash kunci ruang kerja, atau null bila kunci tidak sah. */
export function workspaceHash(req: Request): string | null {
  const k = (req.headers.get("x-workspace-key") ?? "").trim().toUpperCase();
  return /^[A-Z0-9-]{24,100}$/.test(k) ? sha256(`tr-workspace:${k}`) : null;
}

export interface PayloadInfo { projectId: string; name: string; location: string; owner: string; total: number; itemCount: number }
type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");

/** Ringkasan dihitung server dari isi proyek, bukan dipercaya dari klien. */
export function inspectPayload(payload: string): PayloadInfo | string {
  let raw: unknown;
  try { raw = JSON.parse(payload); } catch { return "Isi proyek bukan JSON yang sah"; }
  const p = rec(raw) && rec(raw.project) ? raw.project : raw;
  if (!rec(p) || typeof p.id !== "string" || !p.id || !rec(p.info) || !Array.isArray(p.items)) return "Isi bukan berkas proyek Titik Rancang";
  let total = 0, itemCount = p.items.filter((x) => rec(x) && x.type === "item").length;
  try {
    const t = totalsFor(p as unknown as Project);
    if (Number.isFinite(t.total)) total = t.total;
    const multi = rec(p.multiRab) && rec(p.multiRab.sheets) ? Object.values(p.multiRab.sheets) : null;
    if (multi) itemCount = multi.reduce<number>((n, s) => n + (rec(s) && Array.isArray(s.items) ? s.items.filter((x) => rec(x) && x.type === "item").length : 0), 0);
  } catch { /* ringkasan tidak boleh menghalangi penyimpanan */ }
  return { projectId: p.id.slice(0, 200), name: text(p.info.name) || "Proyek tanpa nama", location: text(p.info.lokasi), owner: text(p.info.pemilik), total, itemCount };
}

/** Jalankan handler dengan pemeriksaan kunci dan galat server yang tidak membocorkan detail. */
export async function guarded(req: Request, fn: (ws: string) => Promise<Response>): Promise<Response> {
  const ws = workspaceHash(req);
  if (!ws) return fail(401, "Kunci ruang kerja tidak sah");
  try { await ensureSchema(); return await fn(ws); } catch (e) {
    console.error("[cloud]", e);
    return fail(500, "Server gagal memproses permintaan — data tetap aman di peramban ini");
  }
}
