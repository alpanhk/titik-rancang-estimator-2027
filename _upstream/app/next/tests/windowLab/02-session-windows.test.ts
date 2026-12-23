// WindowLab UX · sesi O12: fokus tanpa duplikat, float internal, kembali tanpa
// kehilangan draf, rekonsiliasi catatan, dan tutup dua fase. Jembatan O15 palsu.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as M from "@/docking/model";
import { stepCloseO12 } from "@/adapters/windowO12";
import { createWindowO12, type WindowO12Ports } from "@/state/windowO12";
import { env, FakeBridge, layoutFloat, layoutRAB, multiProyek } from "./fixture";

test("openSheet dua kali: jendela kedua difokuskan, bukan dibuat (tanpa duplikat)", async () => {
  const e = env();
  const r1 = await e.session.openSheet("S2");
  assert.equal(r1.ok, true, r1.message);
  const r2 = await e.session.openSheet("S2");
  assert.equal(r2.ok, true, r2.message);
  assert.match(r2.message, /difokuskan/);
  assert.equal(e.bridge.of("open").length, 1);
  assert.equal(e.bridge.of("focus").length, 1);
  assert.equal(e.session.records().filter((r) => r.kind === "sheet" && r.targetId === "S2").length, 1);
});

test("openPanel saat jendela OS sudah ada: fokus, bukan gagal 'panel tidak terbuka'", async () => {
  const e = env();
  assert.equal((await e.session.openPanel("tool.props")).ok, true);
  assert.equal(M.isOpen(e.layout, "tool.props"), false);
  const r = await e.session.openPanel("tool.props");
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /difokuskan/);
  assert.equal(e.bridge.of("open").length, 1);
});

test("popup mengambang: sukses melepas float; gagal membuka mempertahankan float", async () => {
  const e = env({ layout: layoutFloat() });
  e.bridge.openError = "gagal membuat jendela";
  const gagal = await e.session.openPanel("tool.props");
  assert.equal(gagal.ok, false);
  assert.equal(e.layout.floats.length, 1);
  assert.deepEqual(e.layout.floats[0].group.tabs, ["tool.props"]);

  e.bridge.openError = null;
  const ok = await e.session.openPanel("tool.props");
  assert.equal(ok.ok, true, ok.message);
  assert.equal(e.layout.floats.length, 0);
  assert.equal(M.isOpen(e.layout, "doc.rab"), true);
});

test("host memakai ulang jendela: satu catatan dan pesan fokus ulang", async () => {
  const e = env();
  e.bridge.preopen("sheet", "S2", "P-WL");
  const r = await e.session.openSheet("S2");
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /difokuskan ulang/);
  assert.equal(e.session.records().filter((r2) => r2.kind === "sheet" && r2.targetId === "S2").length, 1);
});

test("kembali ke induk: request 'return', simpan dulu, lalu sheet induk diaktifkan", async () => {
  const e = env();
  await e.session.openSheet("S2");
  const label = e.session.records()[0].label;
  const r = await e.session.reattach(label);
  assert.equal(r.ok, true, r.message);
  assert.equal((e.bridge.of("requestClose")[0].args as { reason: string }).reason, "return");
  const token = e.session.records()[0].token;
  assert.ok(token);
  const done = await e.session.onCloseRequested({ label, token, reason: "return" });
  assert.equal(done.ok, true, done.message);
  assert.equal(e.flushed, 1);
  assert.equal(e.applied.length, 1);
  assert.equal(e.applied[0].project.multiRab?.activeId, "S2");
  assert.equal(e.session.records().length, 0);
});

test("kembali saat ada draf edit aktif: sheet tidak dipindah di bawah draf", async () => {
  const e = env({ hasDraft: true });
  await e.session.openSheet("S2");
  const label = e.session.records()[0].label;
  await e.session.reattach(label);
  const token = e.session.records()[0].token;
  assert.ok(token);
  const done = await e.session.onCloseRequested({ label, token, reason: "return" });
  assert.equal(done.ok, true, done.message);
  assert.equal(e.applied.length, 0, "sheet aktif tidak diganti saat draf edit aktif");
  assert.match(e.info.join(" "), /draf edit .*dipertahankan/i);
});

test("kembali: simpan gagal membatalkan tutup dan jendela tetap terbuka (draf tidak hilang)", async () => {
  const e = env();
  await e.session.openSheet("S2");
  const label = e.session.records()[0].label;
  await e.session.reattach(label);
  const token = e.session.records()[0].token;
  assert.ok(token);
  e.flushResult = { ok: false, message: "disk penuh" };
  const done = await e.session.onCloseRequested({ label, token, reason: "return" });
  assert.equal(done.ok, false);
  assert.equal(e.bridge.of("confirmClose").length, 0);
  assert.equal(e.bridge.of("cancelClose").length, 1);
  assert.equal(e.session.records().length, 1, "catatan jendela dipertahankan");
  assert.match(e.errors.join(" "), /disk penuh/);
});

test("project-teardown: tidak melempar dan tidak memindah sheet ke proyek lain", async () => {
  const e = env({ projects: [multiProyek(), multiProyek("P-LAIN", "Proyek Lain")] });
  await e.session.openSheet("S2");
  const label = e.session.records()[0].label;
  e.active = e.projects["P-LAIN"];
  assert.doesNotThrow(() =>
    e.session.onClosed({ label, projectId: "P-WL", kind: "sheet", targetId: "S2", reason: "project-teardown" }),
  );
  assert.equal(e.applied.length, 0);
  assert.equal(e.session.records().length, 0);
  assert.match(e.info.join(" "), /proyeknya ditutup/);
});

test("panel kembali di proyek lain: layout proyek baru tidak diubah", async () => {
  const e = env({ projects: [multiProyek(), multiProyek("P-LAIN", "Proyek Lain")] });
  await e.session.openPanel("tool.props");
  const label = e.session.records()[0].label;
  const before = JSON.stringify(e.layout);
  e.active = e.projects["P-LAIN"];
  e.session.onClosed({ label, projectId: "P-WL", kind: "panel", targetId: "tool.props", reason: "return" });
  assert.equal(JSON.stringify(e.layout), before);
  assert.match(e.info.join(" "), /proyek aktif sudah berganti/);
});

test("rekonsiliasi: jendela yang sudah ada dipulihkan setelah reload, yang hilang dibuang", async () => {
  const e = env();
  const rec = e.bridge.preopen("sheet", "S2", "P-WL");
  await e.session.refreshMonitors();
  assert.deepEqual(e.session.records().map((r) => r.label), [rec.label]);
  // Fokus memakai catatan hasil rekonsiliasi, bukan membuka jendela baru.
  const r = await e.session.openSheet("S2");
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /difokuskan/);
  assert.equal(e.bridge.of("open").length, 0);
  e.bridge.remove(rec.label);
  await e.session.refreshMonitors();
  assert.equal(e.session.records().length, 0);
});

test("panel yang catatannya hilang setelah reload: daftar shell dipakai untuk fokus, bukan jendela kedua", async () => {
  const e = env({ layout: { ...M.emptyLayout(), root: M.mkGroup(["doc.rab"]) } });
  e.bridge.preopen("panel", "tool.props", "P-WL");
  const r = await e.session.openPanel("tool.props");
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /difokuskan/);
  assert.equal(e.bridge.of("open").length, 0);
  assert.equal(e.bridge.of("focus").length, 1);
});

test("jendela OS tidak tersedia (browser): gagal jujur, tanpa IPC, layout tetap", async () => {
  const e = env();
  e.bridge.availableValue = false;
  const r = await e.session.openSheet("S2");
  assert.equal(r.ok, false);
  assert.match(r.message, /desktop/);
  assert.equal(e.bridge.of("open").length, 0);
  const before = JSON.stringify(e.layout);
  const r2 = await e.session.openPanel("tool.props");
  assert.equal(r2.ok, false);
  assert.equal(JSON.stringify(e.layout), before);
});

test("tutup: flush yang melempar tetap dibatalkan dengan alasan, bukan menggantung", async () => {
  const ev: string[] = [];
  const r = await stepCloseO12({ label: "x", token: 3 }, {
    flush: () => { throw new Error("disk putus"); },
    confirm: () => { ev.push("confirm"); },
    cancel: (why) => { ev.push(`cancel:${why}`); },
  });
  assert.equal(r.kind, "cancel");
  assert.deepEqual(ev, ["cancel:Penyimpanan gagal: disk putus"]);
});

// ---------- sesi sebagai jendela anak itu sendiri ----------
// Berbeda dengan env() di atas (sesi induk yang membuka anak), di sini sesi
// adalah jendela anaknya: selfLabel sama dengan label tiket dan tidak ada
// record pembuka. Draf pada sesi ini adalah draf ANAK, bukan draf induk.

function sesiAnakSendiri() {
  const bridge = new FakeBridge();
  const project = multiProyek();
  const state = {
    hasDraft: false,
    flushed: 0,
    onFlush: null as null | (() => void),
    info: [] as string[],
    errors: [] as string[],
  };
  const ports: WindowO12Ports = {
    bridge,
    getLayout: () => layoutRAB(),
    setLayout: () => undefined,
    lookupProject: (id) => (id === project.id ? project : null),
    getProject: () => project,
    selfLabel: "o15-sheet-S2",
    hasActiveDraft: () => state.hasDraft,
    panelIds: () => ["doc.rab", "tool.props"],
    flush: () => {
      state.flushed++;
      state.onFlush?.();
      return { ok: true, message: "Tersimpan & terverifikasi" };
    },
    isDirty: () => true,
    notify: (kind, text) => (kind === "error" ? state.errors : state.info).push(text),
  };
  return { bridge, project, state, session: createWindowO12(ports) };
}

async function tiketAnak(e: ReturnType<typeof sesiAnakSendiri>) {
  const rec = e.bridge.preopen("sheet", "S2", "P-WL");
  const req = await e.bridge.requestClose("P-WL", rec.label, "return");
  assert.equal(req.status, "ok");
  if (req.status !== "ok") return null;
  return req.value;
}

test("anak sendiri berdraf: tutup kembali dibatalkan, anak tetap terbuka dan tidak dikonfirmasi", async () => {
  const e = sesiAnakSendiri();
  e.state.hasDraft = true;
  const ticket = await tiketAnak(e);
  assert.ok(ticket);
  if (!ticket) return;
  const done = await e.session.onCloseRequested(ticket);
  assert.equal(done.ok, false);
  assert.equal(e.state.flushed, 0, "tidak ada penyimpanan/konfirmasi di bawah draf anak");
  assert.equal(e.bridge.of("confirmClose").length, 0);
  assert.equal(e.bridge.of("cancelClose").length, 1);
  assert.match(e.state.errors.join(" "), /draf edit/i);
  const list = await e.bridge.list("P-WL");
  assert.equal(list.status, "ok");
  if (list.status === "ok") assert.equal(list.value.length, 1, "jendela anak tetap terbuka");
});

test("anak sendiri bersih: tutup kembali disimpan lalu dikonfirmasi", async () => {
  const e = sesiAnakSendiri();
  const ticket = await tiketAnak(e);
  assert.ok(ticket);
  if (!ticket) return;
  const done = await e.session.onCloseRequested(ticket);
  assert.equal(done.ok, true, done.message);
  assert.equal(e.state.flushed, 1);
  assert.equal(e.bridge.of("confirmClose").length, 1);
  const list = await e.bridge.list("P-WL");
  assert.equal(list.status, "ok");
  if (list.status === "ok") assert.equal(list.value.length, 0);
});

test("anak sendiri: draf yang muncul selama flush tetap membatalkan konfirmasi", async () => {
  const e = sesiAnakSendiri();
  e.state.onFlush = () => {
    e.state.hasDraft = true;
  };
  const ticket = await tiketAnak(e);
  assert.ok(ticket);
  if (!ticket) return;
  const done = await e.session.onCloseRequested(ticket);
  assert.equal(done.ok, false);
  assert.equal(e.state.flushed, 1);
  assert.equal(e.bridge.of("confirmClose").length, 0, "konfirmasi tidak terjadi di bawah draf baru");
  assert.equal(e.bridge.of("cancelClose").length, 1);
  assert.match(e.state.errors.join(" "), /draf edit/i);
});
