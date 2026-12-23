// Uji integrasi O12: jendela native O15 ↔ docking O3 ↔ monitor ↔ dua fase tutup.
// Seluruh data sintetis; tanpa GUI, tanpa IPC nyata (jembatan palsu mencatat perintah).
// Jalankan dari app/next: node tests/run-report-group.mjs tests/multiO/12-window-integrasi.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyProject } from "@/data/sample";
import { addNode, enableMulti, listSheets, switchSheet } from "@/domain/multiO";
import type { Project } from "@/domain/types";
import * as M from "@/docking/model";
import type { Layout } from "@/docking/model";
import {
  bootstrapO12, detachPanelO12, pickMonitorO12, reattachPanelO12,
  reconcileMonitorsO12, stepCloseO12, targetO12,
} from "@/adapters/windowO12";
import {
  createWindowO12, type WindowO12Ports,
} from "@/state/windowO12";
import type {
  WindowO15Bridge, WindowO15CloseProjectResult, WindowO15Closed, WindowO15DetachResult,
  WindowO15Monitor, WindowO15Monitors, WindowO15OpenRequest, WindowO15OpenResult,
  WindowO15Outcome, WindowO15Record, WindowO15Ticket,
} from "@/adapters/windowO15";

// ---------- fixture ----------

const MONITORS: WindowO15Monitor[] = [
  { id: "M1", name: "Layar Utama", x: 0, y: 0, width: 1920, height: 1080, workX: 0, workY: 0, workWidth: 1920, workHeight: 1040, scaleFactor: 1, primary: true },
  { id: "M2", name: "Layar Kedua", x: 1920, y: 0, width: 1366, height: 768, workX: 1920, workY: 0, workWidth: 1366, workHeight: 728, scaleFactor: 1.25, primary: false },
];

function multiProyek(): Project {
  let p = enableMulti(emptyProject("P-W12", "Integrasi Jendela", "Lampung", false), "RAB Utama");
  p = addNode(p, { id: "G1", parentId: null, kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "S2", parentId: "G1", kind: "rab", name: "RAB Kedua" });
  return p;
}

const layoutRAB = (): Layout => ({ ...M.emptyLayout(), root: M.mkGroup(["doc.rab", "tool.props"]) });

type Call = { m: string; args?: unknown };

/** Jembatan O15 palsu: perilaku dapat diatur, semua perintah dicatat, tanpa IPC. */
class FakeBridge implements WindowO15Bridge {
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

  async monitors(): Promise<WindowO15Outcome<WindowO15Monitors>> {
    this.cat("monitors");
    return { status: "ok", value: { monitors: this.monitorList.map((m) => ({ ...m })), primary: this.monitorList.find((m) => m.primary)?.id ?? null } };
  }
  async open(req: WindowO15OpenRequest): Promise<WindowO15Outcome<WindowO15OpenResult>> {
    this.cat("open", req);
    if (this.openError) return { status: "error", message: this.openError };
    const label = `o15-${req.kind}-${req.targetId}`;
    const monitorId = req.monitorId ?? this.monitorList.find((m) => m.primary)?.id ?? null;
    const rec: WindowO15Record = { label, projectId: req.projectId, kind: req.kind, targetId: req.targetId, monitorId, bounds: { x: 10, y: 10, width: 800, height: 600 }, phase: "open", token: null, reason: null };
    const reused = this.wins.has(label);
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
    return { status: "ok", value: [...this.wins.values()].filter((r) => r.projectId === projectId) };
  }
}

interface Env {
  bridge: FakeBridge;
  session: ReturnType<typeof createWindowO12>;
  project: Project;
  layout: Layout;
  applied: { project: Project; label: string }[];
  opened: string[];
  flushed: number;
  flushResult: { ok: boolean; message: string };
  info: string[];
  errors: string[];
}

function env(opts: { layout?: Layout; project?: Project; dirty?: boolean; hasDraft?: boolean } = {}): Env {
  const bridge = new FakeBridge();
  const project = opts.project ?? multiProyek();
  const applied: { project: Project; label: string }[] = [];
  const opened: string[] = [];
  const info: string[] = [];
  const errors: string[] = [];
  const e: Env = {
    bridge, project, layout: opts.layout ?? layoutRAB(), applied, opened,
    flushed: 0, flushResult: { ok: true, message: "Tersimpan & terverifikasi" }, info, errors,
    session: null as unknown as ReturnType<typeof createWindowO12>,
  };
  const ports: WindowO12Ports = {
    bridge,
    getLayout: () => e.layout,
    setLayout: (next) => { e.layout = next; },
    lookupProject: (id) => (id === project.id ? project : null),
    getProject: () => (e.applied.length ? e.applied[e.applied.length - 1].project : project),
    openProject: (id) => { opened.push(id); },
    switchSheet,
    applyProject: (next, label) => { e.applied.push({ project: next, label }); return true; },
    openPanel: (id) => { opened.push(`panel:${id}`); },
    hasActiveDraft: () => opts.hasDraft ?? false,
    panelIds: () => ["doc.rab", "tool.props"],
    area: () => ({ w: 1200, h: 700 }),
    flush: () => { e.flushed++; return e.flushResult; },
    isDirty: () => opts.dirty ?? true,
    notify: (kind, text) => (kind === "error" ? errors : info).push(text),
  };
  e.session = createWindowO12(ports);
  return e;
}

// ---------- pemilihan monitor & fallback ----------

test("monitor: pilihan yang masih ada dipakai apa adanya", () => {
  const r = pickMonitorO12(MONITORS, "M2");
  assert.equal(r.id, "M2");
  assert.equal(r.fallback, false);
});

test("monitor: pilihan hilang jatuh ke monitor utama, bukan gagal", () => {
  const r = pickMonitorO12(MONITORS, "M9");
  assert.equal(r.id, "M1");
  assert.equal(r.fallback, true);
  assert.match(r.reason, /M9/);
  assert.match(r.reason, /M1/);
});

test("monitor: tanpa monitor tidak mengarang id", () => {
  const r = pickMonitorO12([], "M2");
  assert.equal(r.id, null);
  assert.equal(r.fallback, true);
});

// ---------- bootstrap jendela anak ----------

const resolveOf = (p: Project) => (id: string) =>
  id === p.id
    ? { multi: !!p.multiRab, activeSheetId: p.multiRab?.activeId ?? p.id, sheetIds: listSheets(p).map((s) => s.node.id), panelIds: ["doc.rab", "tool.props"] }
    : null;

test("bootstrap: tanpa query = jendela utama", () => {
  assert.deepEqual(bootstrapO12("", resolveOf(multiProyek())), { mode: "main" });
});

test("bootstrap: sheet milik proyek diterima beserta status aktif", () => {
  const p = multiProyek();
  const r = bootstrapO12("?o15=sheet&project=P-W12&target=S2", resolveOf(p));
  assert.equal(r.mode, "child");
  if (r.mode !== "child") return;
  assert.equal(r.target.kind, "sheet");
  assert.equal(r.target.projectId, "P-W12");
  assert.equal(r.target.targetId, "S2");
  assert.equal(r.isActiveSheet, false);
});

test("bootstrap: proyek tak dikenal ditolak, tidak menebak proyek aktif", () => {
  const r = bootstrapO12("?o15=sheet&project=P-LAIN&target=S2", resolveOf(multiProyek()));
  assert.equal(r.mode, "invalid");
});

test("bootstrap: sheet yang bukan milik proyek ditolak", () => {
  const r = bootstrapO12("?o15=sheet&project=P-W12&target=S9", resolveOf(multiProyek()));
  assert.equal(r.mode, "invalid");
});

test("bootstrap: panel tak terdaftar ditolak", () => {
  const r = bootstrapO12("?o15=panel&project=P-W12&target=tool.tidak-ada", resolveOf(multiProyek()));
  assert.equal(r.mode, "invalid");
});

test("bootstrap: query rusak ditolak dengan alasan", () => {
  const r = bootstrapO12("?o15=sheet&project=P-W12", resolveOf(multiProyek()));
  assert.equal(r.mode, "invalid");
});

test("target: id tidak sah dilempar sebelum membentuk query", () => {
  assert.throws(() => targetO12("sheet", " P-W12", "S2"));
  assert.throws(() => targetO12("sheet", "P-W12", "S2\nX"));
  assert.throws(() => targetO12("sheet", "P-W12", ""));
  const t = targetO12("panel", "P-W12", "tool.props");
  assert.match(t.query, /o15=panel/);
});

// ---------- operasi layout murni ----------

test("layout: detach panel memindahkannya keluar dan menyimpan memori posisi", () => {
  const l = layoutRAB();
  const r = detachPanelO12(l, "tool.props", { w: 1200, h: 700 });
  assert.equal(r.changed, true);
  assert.equal(M.isOpen(r.layout, "tool.props"), false);
  assert.equal(M.isOpen(r.layout, "doc.rab"), true);
});

test("layout: detach panel yang tidak terbuka ditolak tanpa perubahan", () => {
  const l = layoutRAB();
  const r = detachPanelO12(l, "tool.valid");
  assert.equal(r.changed, false);
  assert.match(r.reason ?? "", /tidak terbuka/);
  assert.deepEqual(r.layout, l);
});

test("layout: reattach mengembalikan panel ke grup dokumen dan tidak menggandakan", () => {
  const detached = detachPanelO12(layoutRAB(), "tool.props").layout;
  const r = reattachPanelO12(detached, "tool.props", { w: 1200, h: 700 });
  assert.equal(r.changed, true);
  assert.equal(M.isOpen(r.layout, "tool.props"), true);
  const lagi = reattachPanelO12(r.layout, "tool.props");
  assert.equal(lagi.changed, false);
  assert.match(lagi.reason ?? "", /sudah terbuka/);
});

test("layout: monitor hilang mencabut tag layar float yang sudah tidak ada", () => {
  const l: Layout = {
    ...M.emptyLayout(),
    root: M.mkGroup(["doc.rab"]),
    floats: [{ id: "f1", x: 10, y: 10, w: 300, h: 200, z: 1, screen: "M2", group: M.mkGroup(["tool.props"]) }],
  };
  const r = reconcileMonitorsO12(l, { w: 1200, h: 700 }, ["M1"], 1);
  assert.equal(r.layout.floats[0].screen, undefined);
  assert.ok(r.fixes.some((f) => /layar M2/.test(f)));
});

// ---------- dua fase tutup ----------

test("tutup: simpan gagal = batal dengan alasan, bukan konfirmasi palsu", async () => {
  const ev: string[] = [];
  const r = await stepCloseO12({ label: "o15-panel-x", token: 5 }, {
    flush: () => ({ ok: false, message: "disk penuh" }),
    confirm: () => { ev.push("confirm"); },
    cancel: (why) => { ev.push(`cancel:${why}`); },
  });
  assert.equal(r.kind, "cancel");
  assert.deepEqual(ev, ["cancel:Penyimpanan gagal: disk penuh"]);
});

test("tutup: token tidak sah ditolak sebelum menyimpan", async () => {
  const ev: string[] = [];
  const r = await stepCloseO12({ label: "x", token: 0 }, {
    flush: () => { ev.push("flush"); return { ok: true, message: "" }; },
    confirm: () => { ev.push("confirm"); },
    cancel: (why) => { ev.push(`cancel:${why}`); },
  });
  assert.equal(r.kind, "cancel");
  assert.deepEqual(ev, ["cancel:Token tutup tidak sah"]);
});

test("tutup: simpan terverifikasi = konfirmasi", async () => {
  const ev: string[] = [];
  const r = await stepCloseO12({ label: "x", token: 3 }, {
    flush: () => { ev.push("flush"); return { ok: true, message: "ok" }; },
    confirm: () => { ev.push("confirm"); },
    cancel: (why) => { ev.push(`cancel:${why}`); },
  });
  assert.equal(r.kind, "confirm");
  assert.deepEqual(ev, ["flush", "confirm"]);
});

// ---------- sesi: split dua sheet ----------

test("split dua sheet: A tetap di utama, B dibuka di jendela kedua pada monitor pilihan", async () => {
  const e = env();
  // Sheet aktif masih MN-1; minta split A=S2? maka utama harus pindah ke S2 dan B=MN-1.
  const r = await e.session.splitSheets("S2", "MN-1", { monitorId: "M2" });
  assert.equal(r.ok, true, r.message);
  assert.equal(e.applied.length, 1);
  assert.equal(e.applied[0].project.multiRab?.activeId, "S2");
  const opens = e.bridge.of("open");
  assert.equal(opens.length, 1);
  const req = opens[0].args as WindowO15OpenRequest;
  assert.equal(req.kind, "sheet");
  assert.equal(req.targetId, "MN-1");
  assert.equal(req.monitorId, "M2");
  // Split dua sheet tidak mencabut RAB dari layout utama.
  assert.equal(M.isOpen(e.layout, "doc.rab"), true);
});

test("split dua sheet: satu monitor tetap membuka jendela di monitor utama", async () => {
  const e = env();
  e.bridge.monitorList = [MONITORS[0]];
  const r = await e.session.splitSheets("MN-1", "S2", { monitorId: "M2" });
  assert.equal(r.ok, true, r.message);
  const req = e.bridge.of("open")[0].args as WindowO15OpenRequest;
  assert.equal(req.monitorId, "M1");
});

test("split dua sheet: jendela OS tidak tersedia = fallback bandingkan tanpa perubahan", async () => {
  const e = env();
  e.bridge.availableValue = false;
  const r = await e.session.splitSheets("S2", "MN-1");
  assert.equal(r.ok, false);
  assert.equal(r.fallback, "compare");
  assert.equal(e.applied.length, 0);
  assert.equal(e.bridge.calls.length, 0);
});

test("split dua sheet: sheet sama atau asing ditolak sebelum IPC", async () => {
  const e = env();
  assert.equal((await e.session.splitSheets("S2", "S2")).ok, false);
  assert.equal((await e.session.splitSheets("S2", "S9")).ok, false);
  assert.equal(e.bridge.of("open").length, 0);
});

// ---------- sesi: detach / reattach panel ----------

test("panel: lepas membuka jendela lalu mencabut panel dari layout", async () => {
  const e = env();
  const r = await e.session.openPanel("tool.props", { monitorId: "M2" });
  assert.equal(r.ok, true, r.message);
  assert.equal(e.bridge.of("open").length, 1);
  assert.equal(M.isOpen(e.layout, "tool.props"), false);
  assert.equal(e.session.records().length, 1);
});

test("panel: gagal buka jendela tidak mengubah layout", async () => {
  const e = env();
  e.bridge.openError = "gagal membuat jendela";
  const r = await e.session.openPanel("tool.props");
  assert.equal(r.ok, false);
  assert.match(r.message, /gagal membuat jendela/);
  assert.equal(M.isOpen(e.layout, "tool.props"), true);
  assert.equal(e.session.records().length, 0);
});

test("panel: panel tertutup ditolak sebelum IPC", async () => {
  const e = env();
  const r = await e.session.openPanel("tool.valid");
  assert.equal(r.ok, false);
  assert.equal(e.bridge.of("open").length, 0);
});

test("panel: kembali dari jendela OS men-dock ulang panel", async () => {
  const e = env();
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  const r = await e.session.reattach(label);
  assert.equal(r.ok, true, r.message);
  const reqs = e.bridge.of("requestClose");
  assert.equal((reqs[0].args as { reason: string }).reason, "return");
  const rec = e.session.records()[0];
  e.session.onClosed({ label, projectId: e.project.id, kind: "panel", targetId: "tool.props", reason: "return" });
  assert.equal(e.session.records().length, 0);
  assert.equal(M.isOpen(e.layout, "tool.props"), true);
  assert.ok(rec);
});

test("panel: tutup permanen tidak membuka panel lagi", async () => {
  const e = env();
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  await e.session.closeWindow(label);
  e.session.onClosed({ label, projectId: e.project.id, kind: "panel", targetId: "tool.props", reason: "close" });
  assert.equal(M.isOpen(e.layout, "tool.props"), false);
});

test("panel: jendela hancur paksa tetap dikembalikan agar tidak hilang", async () => {
  const e = env();
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  e.session.onClosed({ label, projectId: e.project.id, kind: "panel", targetId: "tool.props", reason: "forced" });
  assert.equal(M.isOpen(e.layout, "tool.props"), true);
});

// ---------- sesi: monitor lepas ----------

test("monitor lepas: jendela dipindah ke fallback dan layout direkonsiliasi", async () => {
  const e = env({
    layout: {
      ...M.emptyLayout(),
      root: M.mkGroup(["doc.rab", "tool.props"]),
      floats: [{ id: "f1", x: 10, y: 10, w: 300, h: 200, z: 1, screen: "M2", group: M.mkGroup(["tool.valid"]) }],
    },
  });
  await e.session.openPanel("tool.props", { monitorId: "M2" });
  e.bridge.monitorList = [MONITORS[0]];
  const r = await e.session.refreshMonitors();
  assert.equal(r.ok, true, r.message);
  const det = e.bridge.of("detach");
  assert.equal(det.length, 1);
  assert.equal((det[0].args as { monitorId: string }).monitorId, "M1");
  assert.equal(e.layout.floats[0].screen, undefined);
});

test("monitor pilihan hilang saat perintah: dipakai fallback dan dilaporkan jujur", async () => {
  const e = env();
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  const r = await e.session.moveToMonitor(label, "M9");
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /M9/);
  assert.match(r.message, /M1/);
  const det = e.bridge.of("detach");
  assert.equal((det[0].args as { monitorId: string }).monitorId, "M1");
});

// ---------- sesi: tutup dua fase lewat jembatan ----------

test("tutup sesi: simpan gagal membatalkan tutup, tidak memanggil konfirmasi", async () => {
  const e = env();
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  await e.session.closeWindow(label);
  const ticket = { label, token: e.session.records()[0].token!, reason: "close" as const };
  e.flushResult = { ok: false, message: "berkas terkunci" };
  const r = await e.session.onCloseRequested(ticket);
  assert.equal(r.ok, false);
  assert.equal(e.bridge.of("confirmClose").length, 0);
  assert.equal(e.bridge.of("cancelClose").length, 1);
  assert.match(e.errors.join(" "), /berkas terkunci/);
});

test("tutup sesi: simpan berhasil mengonfirmasi dengan token yang sama", async () => {
  const e = env();
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  await e.session.closeWindow(label);
  const ticket = { label, token: e.session.records()[0].token!, reason: "close" as const };
  const r = await e.session.onCloseRequested(ticket);
  assert.equal(r.ok, true, r.message);
  const conf = e.bridge.of("confirmClose");
  assert.equal(conf.length, 1);
  assert.equal((conf[0].args as { token: number }).token, ticket.token);
});

test("tutup sesi: tiket jendela asing dibatalkan, bukan dikonfirmasi", async () => {
  const e = env();
  const r = await e.session.onCloseRequested({ label: "o15-asing", token: 99, reason: "close" });
  assert.equal(r.ok, false);
  assert.equal(e.bridge.of("confirmClose").length, 0);
});

test("proyek ditutup: semua jendela proyek ditutup dan catatan dibersihkan", async () => {
  const e = env();
  await e.session.openPanel("tool.props");
  await e.session.openSheet("S2");
  assert.equal(e.session.records().length, 2);
  const r = await e.session.closeProject();
  assert.equal(r.ok, true, r.message);
  assert.equal(e.bridge.of("closeProject").length, 1);
  assert.equal(e.session.records().length, 0);
});

// ---------- sesi: bootstrap jendela anak ----------

test("bootstrap sesi: sheet target mengaktifkan proyek dan sheet yang diminta", async () => {
  const e = env();
  const r = await e.session.bootstrap("?o15=sheet&project=P-W12&target=S2");
  assert.equal(r.mode, "child");
  assert.equal(r.applied, true);
  assert.deepEqual(e.opened, ["P-W12"]);
  assert.equal(e.applied.length, 1);
  assert.equal(e.applied[0].project.multiRab?.activeId, "S2");
});

test("bootstrap sesi: panel target membuka panel di layout", async () => {
  const e = env();
  const r = await e.session.bootstrap("?o15=panel&project=P-W12&target=tool.props");
  assert.equal(r.mode, "child");
  assert.equal(r.applied, true);
  assert.deepEqual(e.opened, ["P-W12", "panel:tool.props"]);
});

test("bootstrap sesi: query rusak tidak menyentuh proyek atau panel", async () => {
  const e = env();
  const r = await e.session.bootstrap("?o15=sheet&project=P-LAIN&target=S2");
  assert.equal(r.mode, "invalid");
  assert.deepEqual(e.opened, []);
  assert.equal(e.applied.length, 0);
});

test("bootstrap sesi: jendela OS tidak tersedia = target dilaporkan tanpa menerapkan", async () => {
  const e = env();
  e.bridge.availableValue = false;
  const r = await e.session.bootstrap("?o15=sheet&project=P-W12&target=S2");
  assert.equal(r.mode, "child");
  assert.equal(r.applied, false);
  assert.deepEqual(e.opened, []);
});

test("tutup sesi: proyek bersih langsung dikonfirmasi tanpa memanggil simpan", async () => {
  const e = env({ dirty: false });
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  await e.session.closeWindow(label);
  const ticket = { label, token: e.session.records()[0].token!, reason: "close" as const };
  const r = await e.session.onCloseRequested(ticket);
  assert.equal(r.ok, true, r.message);
  assert.equal(e.flushed, 0, "proyek bersih tidak menulis ulang penyimpanan");
  assert.equal(e.bridge.of("confirmClose").length, 1);
});

test("monitor: kegagalan daftar monitor tidak mengubah layout", async () => {
  const e = env();
  const before = JSON.stringify(e.layout);
  const orig = e.bridge.monitors.bind(e.bridge);
  e.bridge.monitors = async () => ({ status: "error", message: "shell tanpa monitor" });
  const r = await e.session.refreshMonitors();
  assert.equal(r.ok, false);
  assert.match(r.message, /shell tanpa monitor/);
  assert.equal(JSON.stringify(e.layout), before);
  e.bridge.monitors = orig;
});

test("kembali: draf induk tidak menghalangi tutup anak, sheet induk tidak diganti", async () => {
  const e = env({ hasDraft: true });
  await e.session.openSheet("S2");
  const label = e.session.records()[0].label;
  await e.session.reattach(label);
  const token = e.session.records()[0].token;
  assert.ok(token);
  const done = await e.session.onCloseRequested({ label, token: token!, reason: "return" });
  assert.equal(done.ok, true, done.message);
  assert.equal(e.flushed, 1, "anak tetap disimpan sebelum kembali");
  assert.equal(e.bridge.of("confirmClose").length, 1);
  assert.equal(e.applied.length, 0, "pilihan sheet induk tidak diganti saat induk berdraf");
  assert.equal(e.session.records().length, 0);
  assert.match(e.info.join(" "), /draf edit .*dipertahankan/i);
});
