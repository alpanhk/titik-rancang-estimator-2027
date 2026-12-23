"use client";
// Klien penyimpanan server: kunci ruang kerja, tautan proyek lokal ↔ server, simpan otomatis, dan penanganan konflik.
import { createStore, useStore } from "@/core/store";
import { switchSheet } from "@/domain/multiO";
import { carryProjectWide } from "@/domain/projectExtras";
import type { Project } from "@/domain/types";
import { getProject, importProjectText, multiBlockStore, mutate, mutateMulti, openProject, projectStore, revisionBlockStore, serializeProjectPayload, validateImported } from "./project";

export interface CloudLink { cloudId: string; revision: number; at: number }
export interface CloudProject { id: string; projectId: string; name: string; location: string; owner: string; revision: number; total: number; itemCount: number; updatedAt: string }
export interface CloudVersion { id: string; revision: number; kind: "manual" | "auto"; label: string; bytes: number; total: number; itemCount: number; createdAt: string }
export type CloudStatus = "idle" | "saving" | "ok" | "conflict" | "error";
interface CloudState { key: string; auto: boolean; links: Record<string, CloudLink>; status: Record<string, { s: CloudStatus; msg?: string; serverRevision?: number }>; tick: number }

const newKey = () => {
  const b = crypto.getRandomValues(new Uint8Array(20)), abc = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
  // 30 huruf bukan pembagi 256: buang nilai ≥ 240 agar sebaran tetap rata.
  let s = "";
  while (s.length < 30) for (const x of s.length ? crypto.getRandomValues(new Uint8Array(20)) : b) if (x < 240 && s.length < 30) s += abc[x % 30];
  return s.match(/.{5}/g)!.join("-");
};
export const validKey = (k: string) => /^[A-Za-z0-9-]{24,100}$/.test(k);

export const cloudStore = createStore<CloudState>({ key: "", auto: true, links: {}, status: {}, tick: 0 }, "tr.cloud.v1", (s) => ({ key: s.key, auto: s.auto, links: s.links }));
export const useCloud = <R,>(sel: (s: CloudState) => R) => useStore(cloudStore, sel);

export function workspaceKey(): string {
  let k = cloudStore.get().key;
  if (!k) { k = newKey(); cloudStore.set({ key: k }); cloudStore.flush(); }
  return k;
}
/** Pindah ke ruang kerja lain; tautan lama dilepas karena milik ruang kerja sebelumnya. */
export function switchWorkspaceKey(k: string): boolean {
  const v = k.trim().toUpperCase();
  if (!validKey(v)) return false;
  if (v !== cloudStore.get().key) { cloudStore.set((s) => ({ key: v, links: {}, status: {}, tick: s.tick + 1 })); cloudStore.flush(); }
  return true;
}

type Reply<T> = ({ ok: true } & T) | { ok: false; status: number; error: string; revision?: number; cloudId?: string };
async function call<T>(path: string, init: RequestInit = {}): Promise<Reply<T>> {
  try {
    const r = await fetch(`/api/cloud/${path}`, { ...init, headers: { "content-type": "application/json", "x-workspace-key": workspaceKey() }, cache: "no-store" });
    const b = (await r.json().catch(() => null)) as (T & { error?: string; revision?: number; cloudId?: string }) | null;
    if (r.ok && b) return { ...b, ok: true };
    return { ok: false, status: r.status, error: b?.error ?? `Server menjawab ${r.status}`, revision: b?.revision, cloudId: b?.cloudId };
  } catch { return { ok: false, status: 0, error: "Server tidak terjangkau — data tetap aman di peramban ini" }; }
}

const setStatus = (id: string, s: CloudStatus, msg?: string, serverRevision?: number) => cloudStore.set((c) => ({ status: { ...c.status, [id]: { s, msg, serverRevision } } }));
const inFlight = new Set<string>();
const sent = new Map<string, Project>();

export async function saveCloud(opts: { kind?: "manual" | "auto"; label?: string; force?: boolean; project?: Project } = {}): Promise<{ ok: boolean; message: string }> {
  const p = opts.project ?? getProject();
  if (!p) return { ok: false, message: "Tidak ada proyek aktif" };
  if (inFlight.has(p.id)) return { ok: false, message: "Penyimpanan sebelumnya masih berjalan" };
  inFlight.add(p.id);
  const link = cloudStore.get().links[p.id], keyAtStart = workspaceKey();
  setStatus(p.id, "saving");
  try {
    const r = await call<{ cloudId: string; revision: number; unchanged?: boolean }>("projects", { method: "POST", body: JSON.stringify({ payload: serializeProjectPayload(p), cloudId: link?.cloudId, baseRevision: link?.revision, kind: opts.kind ?? "manual", label: opts.label ?? "", force: !!opts.force }) });
    if (cloudStore.get().key !== keyAtStart) return { ok: false, message: "Ruang kerja berganti saat menyimpan" };
    if (r.ok) {
      sent.set(p.id, p);
      cloudStore.set((s) => ({ links: { ...s.links, [p.id]: { cloudId: r.cloudId, revision: r.revision, at: Date.now() } }, tick: s.tick + (r.unchanged ? 0 : 1) }));
      cloudStore.flush();
      setStatus(p.id, "ok");
      return { ok: true, message: r.unchanged ? `Tidak ada perubahan sejak revisi ${r.revision}` : `Tersimpan di server sebagai revisi ${r.revision}` };
    }
    if (r.status === 409) {
      if (!link && r.cloudId) cloudStore.set((s) => ({ links: { ...s.links, [p.id]: { cloudId: r.cloudId!, revision: 0, at: 0 } } }));
      setStatus(p.id, "conflict", r.error, r.revision);
    } else {
      // Dihapus dari server: lepas tautan agar penyimpanan berikutnya membuat salinan baru secara sadar.
      if (r.status === 404 && link) cloudStore.set((s) => { const links = { ...s.links }; delete links[p.id]; return { links }; });
      setStatus(p.id, "error", r.error);
    }
    return { ok: false, message: r.error };
  } finally { inFlight.delete(p.id); }
}

export const listCloud = () => call<{ projects: CloudProject[] }>("projects");
export const listVersionsOf = (id: string) => call<{ versions: CloudVersion[] }>(`projects/${id}`);
export async function deleteCloud(id: string) {
  const r = await call<object>(`projects/${id}`, { method: "DELETE" });
  if (r.ok) cloudStore.set((s) => ({ links: Object.fromEntries(Object.entries(s.links).filter(([, l]) => l.cloudId !== id)), tick: s.tick + 1 }));
  return r;
}
/** Isi satu versi, sudah lewat validasi impor yang sama dengan berkas proyek. */
export async function fetchVersion(id: string): Promise<{ ok: true; project: Project; text: string; revision: number; cloudId: string } | { ok: false; error: string }> {
  const r = await call<{ payload: string; revision: number; cloudId: string }>(`versions/${id}`);
  if (!r.ok) return r;
  try {
    const v = validateImported(JSON.parse(r.payload));
    return typeof v === "string" ? { ok: false, error: v } : { ok: true, project: v.project, text: r.payload, revision: r.revision, cloudId: r.cloudId };
  } catch { return { ok: false, error: "Isi versi rusak" }; }
}

/** Buka proyek server. Bila sudah terbuka di peramban ini, pindah ke proyek itu; perubahan lokal tidak ditimpa. */
export async function openCloud(cp: CloudProject): Promise<{ ok: boolean; message: string }> {
  const s = cloudStore.get(), local = Object.entries(s.links).find(([pid, l]) => l.cloudId === cp.id && projectStore.get().projects[pid]);
  if (local && local[1].revision === cp.revision) { openProject(local[0]); return { ok: true, message: "Proyek sudah terbuka di peramban ini" }; }
  const vs = await listVersionsOf(cp.id);
  if (!vs.ok) return { ok: false, message: vs.error };
  if (!vs.versions.length) return { ok: false, message: "Proyek belum memiliki versi" };
  const v = await fetchVersion(vs.versions[0].id);
  if (!v.ok) return { ok: false, message: v.error };
  const r = await importProjectText(v.text), id = projectStore.get().activeId;
  if (!r.ok || !id) return { ok: false, message: r.message };
  sent.set(id, projectStore.get().projects[id]);
  // Salinan lama (bila ada) dilepas dari server supaya dua salinan lokal tidak saling menimpa revisi.
  cloudStore.set((c) => ({ links: { ...Object.fromEntries(Object.entries(c.links).filter(([, l]) => l.cloudId !== cp.id)), [id]: { cloudId: cp.id, revision: v.revision, at: Date.now() } } }));
  cloudStore.flush(); setStatus(id, "ok");
  return { ok: true, message: `"${cp.name}" revisi ${v.revision} dibuka${local ? " sebagai salinan baru; salinan lokal lama tetap ada" : ""}` };
}

/** Pulihkan isi versi ke proyek yang sedang terbuka — satu langkah, dapat dibatalkan dengan Ctrl+Z. */
export function restoreInto(v: Project, label: string): { ok: boolean; message: string } {
  const cur = getProject();
  if (!cur) return { ok: false, message: "Tidak ada proyek aktif" };
  if (!!cur.multiRab !== !!v.multiRab) return { ok: false, message: "Susunan versi ini berbeda (tunggal/Multi-RAB) — buka sebagai salinan" };
  let ok: boolean;
  if (cur.multiRab && v.multiRab) {
    // Tetap di lembar yang sedang dibuka agar data tingkat proyek yang dipakai adalah milik versi, bukan milik proyek sekarang.
    const at = cur.multiRab.activeId, same = v.multiRab.activeId === at || !v.multiRab.nodes.some((n) => n.id === at && n.kind === "rab");
    const next = same ? v : carryProjectWide(v, switchSheet(v, at));
    // Setiap lembar menyimpan ID proyek induknya; samakan semuanya dengan proyek yang sedang terbuka.
    const sheets = Object.fromEntries(Object.entries(next.multiRab!.sheets).map(([k, x]) => [k, { ...x, id: cur.id }]));
    ok = mutateMulti(`Pulihkan ${label}`, () => ({ ...next, id: cur.id, multiRab: { ...next.multiRab!, sheets } }));
  } else ok = mutate(`Pulihkan ${label}`, (p) => ({ ...v, id: p.id }));
  return ok ? { ok, message: `${label} dipulihkan — Ctrl+Z untuk membatalkan` } : { ok, message: multiBlockStore.get().reason ?? revisionBlockStore.get().reason ?? "Versi tidak dapat dipulihkan" };
}

let started = false;
/** Simpan otomatis 8 detik setelah perubahan terakhir, hanya untuk proyek yang sudah pernah disimpan ke server. */
export function startCloudAutosave() {
  if (started || typeof window === "undefined") return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | null = null, retry = 0;
  const pending = () => {
    const p = getProject(), c = cloudStore.get();
    return p && c.auto && c.links[p.id] && c.status[p.id]?.s !== "conflict" && sent.get(p.id) !== p ? p : null;
  };
  const plan = (ms: number) => { if (timer) clearTimeout(timer); timer = setTimeout(run, ms); };
  const run = async () => {
    timer = null;
    const p = pending();
    if (!p) return;
    const r = await saveCloud({ kind: "auto", project: p });
    retry = r.ok ? 0 : Math.min(retry + 1, 5);
    if (pending()) plan(r.ok ? 8000 : 8000 * 2 ** retry);
  };
  projectStore.subscribe(() => { if (pending()) plan(8000); });
  // Perubahan yang belum sempat terkirim sebelum halaman ditutup dikirim sekarang; server mengabaikan isi yang sama.
  if (pending()) plan(3000);
  window.addEventListener("online", () => { retry = 0; if (pending()) plan(500); });
}
