// Fixture uji WindowLab UX: proyek Multi RAB, jembatan O15 palsu (tanpa IPC/GUI),
// dan sesi O12 dengan port yang dapat diperiksa. Semua data sintetis.
import type { Project } from "@/domain/types";
import { emptyProject } from "@/data/sample";
import { addNode, enableMulti, switchSheet } from "@/domain/multiO";
import * as M from "@/docking/model";
import type { Layout } from "@/docking/model";
import { createWindowO12, type WindowO12Ports } from "@/state/windowO12";
import type {
  WindowO15Bridge, WindowO15CloseProjectResult, WindowO15Closed, WindowO15DetachResult,
  WindowO15Monitor, WindowO15Monitors, WindowO15OpenRequest, WindowO15OpenResult,
  WindowO15Outcome, WindowO15Record, WindowO15Ticket,
} from "@/adapters/windowO15";

// Satu monitor logis: bukti di sini adalah SIMULASI, bukan monitor fisik.
export const MONITORS: WindowO15Monitor[] = [
  { id: "M1", name: "Layar Utama", x: 0, y: 0, width: 1920, height: 1080, workX: 0, workY: 0, workWidth: 1920, workHeight: 1040, scaleFactor: 1, primary: true },
  { id: "M2", name: "Layar Kedua", x: 1920, y: 0, width: 1366, height: 768, workX: 1920, workY: 0, workWidth: 1366, workHeight: 728, scaleFactor: 1.25, primary: false },
];

export function multiProyek(id = "P-WL", nama = "Proyek WindowLab"): Project {
  let p = enableMulti(emptyProject(id, nama, "Lampung", false), "RAB Utama");
  p = addNode(p, { id: "G1", parentId: null, kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "S2", parentId: "G1", kind: "rab", name: "RAB Kedua" });
  return p;
}

/** Layout dengan dua panel docked (dokumen RAB + Properties). */
export const layoutRAB = (): Layout => ({ ...M.emptyLayout(), root: M.mkGroup(["doc.rab", "tool.props"]) });

/** Layout dengan Properties sebagai popup mengambang. */
export const layoutFloat = (): Layout => ({
  ...M.emptyLayout(),
  root: M.mkGroup(["doc.rab"]),
  floats: [{ id: "f1", x: 10, y: 10, w: 300, h: 200, z: 1, group: M.mkGroup(["tool.props"]) }],
});

type Call = { m: string; args?: unknown };

/** Jembatan O15 palsu: perilaku dapat diatur, semua perintah dicatat, tanpa IPC. */
export class FakeBridge implements WindowO15Bridge {
  calls: Call[] = [];
  availableValue = true;
  monitorList: WindowO15Monitor[] = MONITORS.map((m) => ({ ...m }));
  openError: string | null = null;
  detachError: string | null = null;
  private wins = new Map<string, WindowO15Record>();
  private seq = 10;

  available(): boolean { return this.availableValue; }
  private cat(m: string, args?: unknown) { this.calls.push({ m, args }); }
  of(m: string): Call[] { return this.calls.filter((c) => c.m === m); }

  /** Jendela yang sudah ada sebelum sesi ini (mis. dari sesi sebelumnya setelah reload). */
  preopen(kind: "sheet" | "panel", targetId: string, projectId: string, monitorId: string | null = "M1"): WindowO15Record {
    const label = `o15-${kind}-${targetId}`;
    const rec: WindowO15Record = { label, projectId, kind, targetId, monitorId, bounds: { x: 10, y: 10, width: 800, height: 600 }, phase: "open", token: null, reason: null };
    this.wins.set(label, rec);
    return { ...rec };
  }
  remove(label: string): void { this.wins.delete(label); }

  async monitors(): Promise<WindowO15Outcome<WindowO15Monitors>> {
    this.cat("monitors");
    return { status: "ok", value: { monitors: this.monitorList.map((m) => ({ ...m })), primary: this.monitorList.find((m) => m.primary)?.id ?? null } };
  }
  async open(req: WindowO15OpenRequest): Promise<WindowO15Outcome<WindowO15OpenResult>> {
    this.cat("open", req);
    if (this.openError) return { status: "error", message: this.openError };
    const label = `o15-${req.kind}-${req.targetId}`;
    const monitorId = req.monitorId ?? this.monitorList.find((m) => m.primary)?.id ?? null;
    const reused = this.wins.has(label);
    const rec: WindowO15Record = { label, projectId: req.projectId, kind: req.kind, targetId: req.targetId, monitorId, bounds: { x: 10, y: 10, width: 800, height: 600 }, phase: "open", token: null, reason: null };
    this.wins.set(label, rec);
    return { status: "ok", value: { label, reused, monitorId, bounds: rec.bounds } };
  }
  async focus(projectId: string, label: string): Promise<WindowO15Outcome<{ label: string }>> {
    this.cat("focus", { projectId, label });
    return this.wins.has(label) ? { status: "ok", value: { label } } : { status: "error", message: "Jendela tidak ditemukan" };
  }
  async detach(projectId: string, label: string, monitorId: string): Promise<WindowO15Outcome<WindowO15DetachResult>> {
    this.cat("detach", { projectId, label, monitorId });
    if (this.detachError) return { status: "error", message: this.detachError };
    const rec = this.wins.get(label);
    if (!rec) return { status: "error", message: "Jendela tidak ditemukan" };
    if (!this.monitorList.some((m) => m.id === monitorId)) return { status: "error", message: `Monitor '${monitorId}' tidak ditemukan` };
    rec.monitorId = monitorId;
    return { status: "ok", value: { label, monitorId, bounds: rec.bounds } };
  }
  async requestClose(projectId: string, label: string, reason: "close" | "return" = "close"): Promise<WindowO15Outcome<WindowO15Ticket>> {
    this.cat("requestClose", { projectId, label, reason });
    const rec = this.wins.get(label);
    if (!rec) return { status: "error", message: "Jendela tidak ditemukan" };
    const token = ++this.seq;
    rec.token = token;
    rec.phase = "close-requested";
    rec.reason = reason;
    return { status: "ok", value: { label, token, reason } };
  }
  async confirmClose(projectId: string, label: string, token: number): Promise<WindowO15Outcome<WindowO15Closed>> {
    this.cat("confirmClose", { projectId, label, token });
    const rec = this.wins.get(label);
    if (!rec || rec.token !== token) return { status: "error", message: "Token tidak cocok" };
    const closed: WindowO15Closed = { label, projectId, kind: rec.kind, targetId: rec.targetId, reason: rec.reason === "return" ? "return" : "close" };
    this.wins.delete(label);
    return { status: "ok", value: closed };
  }
  async cancelClose(projectId: string, label: string, token: number): Promise<WindowO15Outcome<{ label: string }>> {
    this.cat("cancelClose", { projectId, label, token });
    const rec = this.wins.get(label);
    if (rec) { rec.token = null; rec.phase = "open"; }
    return { status: "ok", value: { label } };
  }
  async forceClose(projectId: string, label: string): Promise<WindowO15Outcome<WindowO15Closed>> {
    this.cat("forceClose", { projectId, label });
    const rec = this.wins.get(label);
    if (!rec) return { status: "error", message: "Jendela tidak ditemukan" };
    this.wins.delete(label);
    return { status: "ok", value: { label, projectId, kind: rec.kind, targetId: rec.targetId, reason: "forced" } };
  }
  async closeProject(projectId: string): Promise<WindowO15Outcome<WindowO15CloseProjectResult>> {
    this.cat("closeProject", { projectId });
    const windows: WindowO15Closed[] = [];
    for (const [label, rec] of this.wins) {
      if (rec.projectId !== projectId) continue;
      windows.push({ label, projectId, kind: rec.kind, targetId: rec.targetId, reason: "project-teardown" });
      this.wins.delete(label);
    }
    return { status: "ok", value: { closed: windows.length, windows } };
  }
  async list(projectId: string): Promise<WindowO15Outcome<WindowO15Record[]>> {
    this.cat("list", { projectId });
    return { status: "ok", value: [...this.wins.values()].filter((r) => r.projectId === projectId).map((r) => ({ ...r })) };
  }
}

export interface Env {
  bridge: FakeBridge;
  session: ReturnType<typeof createWindowO12>;
  projects: Record<string, Project>;
  active: Project;
  layout: Layout;
  applied: { project: Project; label: string }[];
  opened: string[];
  shownTargets: { kind: string; projectId: string; targetId: string }[];
  flushed: number;
  flushResult: { ok: boolean; message: string };
  hasDraft: boolean;
  info: string[];
  errors: string[];
}

export function env(opts: {
  layout?: Layout;
  projects?: Project[];
  activeId?: string;
  dirty?: boolean;
  hasDraft?: boolean;
} = {}): Env {
  const bridge = new FakeBridge();
  const projects = Object.fromEntries((opts.projects ?? [multiProyek()]).map((p) => [p.id, p]));
  const active = projects[opts.activeId ?? Object.keys(projects)[0]];
  const e: Env = {
    bridge, projects, active, layout: opts.layout ?? layoutRAB(), applied: [], opened: [], shownTargets: [],
    flushed: 0, flushResult: { ok: true, message: "Tersimpan & terverifikasi" }, hasDraft: opts.hasDraft ?? false,
    info: [], errors: [],
    session: null as unknown as ReturnType<typeof createWindowO12>,
  };
  const ports: WindowO12Ports = {
    bridge,
    getLayout: () => e.layout,
    setLayout: (next) => { e.layout = next; },
    lookupProject: (id) => e.projects[id] ?? null,
    getProject: () => e.active,
    openProject: (id) => {
      e.opened.push(id);
      if (e.projects[id]) e.active = e.projects[id];
    },
    switchSheet,
    applyProject: (next, label) => { e.applied.push({ project: next, label }); e.active = next; return true; },
    openPanel: (id) => { e.opened.push(`panel:${id}`); },
    showTarget: (t) => { e.shownTargets.push({ kind: t.kind, projectId: t.projectId, targetId: t.targetId }); },
    hasActiveDraft: () => e.hasDraft,
    panelIds: () => ["doc.rab", "tool.props"],
    area: () => ({ w: 1200, h: 700 }),
    flush: () => { e.flushed++; return e.flushResult; },
    isDirty: () => opts.dirty ?? true,
    notify: (kind, text) => (kind === "error" ? e.errors : e.info).push(text),
  };
  e.session = createWindowO12(ports);
  return e;
}
