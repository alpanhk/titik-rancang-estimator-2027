// O15 · uji adapter jendela OS independen (TS murni, tanpa GUI/Tauri nyata).
// Membuktikan: validasi argumen sebelum IPC, pemetaan bentuk respons shell,
// isolasi proyek pada kontrak, query jendela anak, dan fallback jujur tanpa invoke.
import test from "node:test";
import assert from "node:assert/strict";
import {
  createWindowO15,
  isWindowO15CloseReason,
  isWindowO15Kind,
  listenWindowO15,
  parseWindowO15Query,
  validWindowO15Ident,
  windowO15Query,
  windowO15TargetForPanel,
  windowO15TargetForSheet,
  WINDOW_O15_EVENT_CLOSE_REQUESTED,
  WINDOW_O15_EVENT_CLOSED,
  WINDOW_O15_UNAVAILABLE,
  type InvokeFn,
  type WindowO15Monitor,
} from "@/adapters/windowO15";

type Call = { cmd: string; args?: Record<string, unknown> };

function fakeInvoke(impl: (cmd: string, args?: Record<string, unknown>) => unknown): { invoke: InvokeFn; calls: Call[] } {
  const calls: Call[] = [];
  const invoke: InvokeFn = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    calls.push({ cmd, args });
    return impl(cmd, args) as T;
  };
  return { invoke, calls };
}

const monitor = (over: Partial<WindowO15Monitor> = {}): WindowO15Monitor => ({
  id: "Layar Utama",
  name: "Layar Utama",
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  workX: 0,
  workY: 0,
  workWidth: 1920,
  workHeight: 1040,
  scaleFactor: 1.25,
  primary: true,
  ...over,
});

// ---------- validasi & kontrak query ----------

test("o15: validasi ident sama dengan aturan Rust (kosong, spasi tepi, kontrol, panjang)", () => {
  assert.equal(validWindowO15Ident("P-1"), true);
  assert.equal(validWindowO15Ident("ü-gedung"), true);
  assert.equal(validWindowO15Ident(""), false);
  assert.equal(validWindowO15Ident(" P-1"), false);
  assert.equal(validWindowO15Ident("P-1 "), false);
  assert.equal(validWindowO15Ident("P\n1"), false);
  assert.equal(validWindowO15Ident("x".repeat(160)), true);
  assert.equal(validWindowO15Ident("x".repeat(161)), false);
  assert.equal(validWindowO15Ident(42 as unknown), false);
  assert.equal(isWindowO15Kind("sheet"), true);
  assert.equal(isWindowO15Kind("Sheet"), false);
  assert.equal(isWindowO15CloseReason("return"), true);
  assert.equal(isWindowO15CloseReason("forced"), false);
});

test("o15: query jendela anak bolak-balik untuk id dengan karakter khusus", () => {
  const target = windowO15TargetForSheet("P-1 & khusus", "MN-R1 • ü/=?%");
  const q = windowO15Query(target);
  assert.match(q, /^o15=sheet&project=/);
  const parsed = parseWindowO15Query(q);
  assert.equal(parsed.status, "ok");
  if (parsed.status === "ok") assert.deepEqual(parsed.target, target);
  // Awalan '?' dan urutan parameter bebas.
  const reordered = `?target=${encodeURIComponent(target.targetId)}&x=1&project=${encodeURIComponent(target.projectId)}&o15=sheet`;
  const p2 = parseWindowO15Query(reordered);
  assert.equal(p2.status, "ok");
  if (p2.status === "ok") assert.deepEqual(p2.target, target);
  assert.deepEqual(windowO15TargetForPanel("P-1", "doc.rab"), { kind: "panel", projectId: "P-1", targetId: "doc.rab" });
});

test("o15: query bukan O15, tidak lengkap, ganda dan rusak ditolak jujur", () => {
  assert.deepEqual(parseWindowO15Query(""), { status: "none" });
  assert.deepEqual(parseWindowO15Query("?x=1&y=2"), { status: "none" });
  assert.equal(parseWindowO15Query("o15=sheet&project=p").status, "invalid");
  assert.equal(parseWindowO15Query("o15=bukan&project=p&target=t").status, "invalid");
  assert.equal(parseWindowO15Query("o15=sheet&project=p&project=q&target=t").status, "invalid");
  assert.equal(parseWindowO15Query("o15=sheet&project=p&target=t&o15=panel").status, "invalid");
  assert.equal(parseWindowO15Query("o15=sheet&project=%ZZ&target=t").status, "invalid");
  assert.equal(parseWindowO15Query("o15=sheet&project=%20p&target=t").status, "invalid");
  assert.equal(parseWindowO15Query("o15=sheet&project=p&target=t&rusak").status, "invalid");
  assert.throws(() => windowO15Query({ kind: "sheet", projectId: "", targetId: "t" }));
});

// ---------- fallback tanpa invoke ----------

test("o15: tanpa invoke semua operasi 'unavailable' dan tidak mengklaim sukses", async () => {
  const bridge = createWindowO15(() => null);
  assert.equal(bridge.available(), false);
  const m = await bridge.monitors();
  assert.equal(m.status, "unavailable");
  if (m.status === "unavailable") assert.equal(m.message, WINDOW_O15_UNAVAILABLE);
  assert.equal((await bridge.open({ projectId: "P-1", kind: "sheet", targetId: "S-1" })).status, "unavailable");
  assert.equal((await bridge.list("P-1")).status, "unavailable");
});

// ---------- monitor ----------

test("o15: daftar monitor dipetakan lengkap (DPI, area kerja, primary)", async () => {
  const { invoke, calls } = fakeInvoke(() => ({
    monitors: [monitor(), monitor({ id: "Layar 2", name: "Layar 2", x: 1920, scaleFactor: 1, primary: false })],
    primary: "Layar Utama",
  }));
  const bridge = createWindowO15(() => invoke);
  const out = await bridge.monitors();
  assert.equal(out.status, "ok");
  if (out.status === "ok") {
    assert.equal(out.value.monitors.length, 2);
    assert.equal(out.value.monitors[0].scaleFactor, 1.25);
    assert.equal(out.value.monitors[1].x, 1920);
    assert.equal(out.value.primary, "Layar Utama");
  }
  assert.deepEqual(calls, [{ cmd: "window_o15_monitors", args: {} }]);
});

test("o15: monitor rusak atau primary asing tidak diteruskan diam-diam", async () => {
  const bad1 = createWindowO15(() => fakeInvoke(() => ({ monitors: [{ ...monitor(), scaleFactor: 0 }], primary: null })).invoke);
  assert.equal((await bad1.monitors()).status, "error");
  const bad2 = createWindowO15(() => fakeInvoke(() => ({ monitors: [monitor()], primary: "Tidak Ada" })).invoke);
  assert.equal((await bad2.monitors()).status, "error");
  const bad3 = createWindowO15(() => fakeInvoke(() => ({ monitors: "bukan array", primary: null })).invoke);
  assert.equal((await bad3.monitors()).status, "error");
});

// ---------- buka / fokus / lepas ----------

test("o15: open mengirim argumen camelCase persis dan memetakan hasil", async () => {
  const { invoke, calls } = fakeInvoke(() => ({
    label: "o15-sheet-abc",
    reused: false,
    monitorId: "Layar 2",
    bounds: { x: 1920, y: 100, width: 960, height: 720 },
  }));
  const bridge = createWindowO15(() => invoke);
  const out = await bridge.open({ projectId: "P-1", kind: "panel", targetId: "doc.rab", title: "Panel Harga", monitorId: "Layar 2" });
  assert.equal(out.status, "ok");
  if (out.status === "ok") {
    assert.equal(out.value.label, "o15-sheet-abc");
    assert.equal(out.value.reused, false);
    assert.deepEqual(out.value.bounds, { x: 1920, y: 100, width: 960, height: 720 });
  }
  assert.deepEqual(calls[0], {
    cmd: "window_o15_open",
    args: { projectId: "P-1", kind: "panel", targetId: "doc.rab", title: "Panel Harga", monitorId: "Layar 2" },
  });
  // Tanpa judul/monitor -> null eksplisit, bukan undefined.
  await bridge.open({ projectId: "P-1", kind: "sheet", targetId: "S-1" });
  assert.deepEqual(calls[1].args, { projectId: "P-1", kind: "sheet", targetId: "S-1", title: null, monitorId: null });
});

test("o15: open menolak input tidak valid sebelum IPC", async () => {
  const { invoke, calls } = fakeInvoke(() => ({}));
  const bridge = createWindowO15(() => invoke);
  assert.equal((await bridge.open({ projectId: "", kind: "sheet", targetId: "S-1" })).status, "error");
  assert.equal((await bridge.open({ projectId: "P-1", kind: "sheet", targetId: " x" })).status, "error");
  assert.equal((await bridge.open({ projectId: "P-1", kind: "kertas" as never, targetId: "S-1" })).status, "error");
  assert.equal((await bridge.open({ projectId: "P-1", kind: "sheet", targetId: "S-1", title: "" })).status, "error");
  assert.equal(calls.length, 0);
});

test("o15: open dengan respons shell cacat menjadi error, bukan nilai tebakan", async () => {
  const bridge = createWindowO15(() => fakeInvoke(() => ({ label: "", reused: false })).invoke);
  assert.equal((await bridge.open({ projectId: "P-1", kind: "sheet", targetId: "S-1" })).status, "error");
  const bridge2 = createWindowO15(() => fakeInvoke(() => ({ label: "o15-x", reused: "ya", monitorId: null, bounds: null })).invoke);
  assert.equal((await bridge2.open({ projectId: "P-1", kind: "sheet", targetId: "S-1" })).status, "error");
});

test("o15: focus memverifikasi label hasil dan projectId", async () => {
  const { invoke, calls } = fakeInvoke(() => ({ label: "o15-panel-1" }));
  const bridge = createWindowO15(() => invoke);
  const out = await bridge.focus("P-1", "o15-panel-1");
  assert.deepEqual(out, { status: "ok", value: { label: "o15-panel-1" } });
  assert.deepEqual(calls[0], { cmd: "window_o15_focus", args: { projectId: "P-1", label: "o15-panel-1" } });
  const mismatch = createWindowO15(() => fakeInvoke(() => ({ label: "o15-lain" })).invoke);
  assert.equal((await mismatch.focus("P-1", "o15-panel-1")).status, "error");
  assert.equal((await bridge.focus("", "o15-panel-1")).status, "error");
});

test("o15: detach mengirim monitorId dan memetakan batas baru", async () => {
  const { invoke, calls } = fakeInvoke(() => ({ label: "o15-sheet-1", monitorId: "Layar 2", bounds: { x: 1920, y: 0, width: 1280, height: 1024 } }));
  const bridge = createWindowO15(() => invoke);
  const out = await bridge.detach("P-1", "o15-sheet-1", "Layar 2");
  assert.equal(out.status, "ok");
  assert.deepEqual(calls[0], { cmd: "window_o15_detach", args: { projectId: "P-1", label: "o15-sheet-1", monitorId: "Layar 2" } });
  assert.equal((await bridge.detach("P-1", "o15-sheet-1", "")).status, "error");
});

// ---------- tutup aman dua fase ----------

test("o15: requestClose default 'close', mendukung 'return', menolak teardown", async () => {
  const { invoke, calls } = fakeInvoke((_cmd, args) => ({ label: args?.label, token: 3, reason: args?.reason }));
  const bridge = createWindowO15(() => invoke);
  const a = await bridge.requestClose("P-1", "o15-sheet-1");
  assert.equal(a.status, "ok");
  if (a.status === "ok") assert.deepEqual(a.value, { label: "o15-sheet-1", token: 3, reason: "close" });
  const b = await bridge.requestClose("P-1", "o15-sheet-1", "return");
  assert.equal(b.status, "ok");
  if (b.status === "ok") assert.equal(b.value.reason, "return");
  assert.deepEqual(calls.map((c) => c.args?.reason), ["close", "return"]);
  assert.equal((await bridge.requestClose("P-1", "o15-sheet-1", "project-teardown" as never)).status, "error");
  assert.equal(calls.length, 2);
});

test("o15: requestClose menolak tiket dengan label/alasan tidak cocok", async () => {
  const bridge = createWindowO15(() => fakeInvoke(() => ({ label: "o15-lain", token: 1, reason: "close" })).invoke);
  assert.equal((await bridge.requestClose("P-1", "o15-sheet-1")).status, "error");
  const bridge2 = createWindowO15(() => fakeInvoke(() => ({ label: "o15-sheet-1", token: 0, reason: "close" })).invoke);
  assert.equal((await bridge2.requestClose("P-1", "o15-sheet-1")).status, "error");
});

test("o15: confirmClose wajib token positif dan memetakan jendela tertutup", async () => {
  const { invoke, calls } = fakeInvoke(() => ({ label: "o15-sheet-1", projectId: "P-1", kind: "sheet", targetId: "S-1", reason: "return" }));
  const bridge = createWindowO15(() => invoke);
  const out = await bridge.confirmClose("P-1", "o15-sheet-1", 4);
  assert.equal(out.status, "ok");
  if (out.status === "ok") assert.deepEqual(out.value, { label: "o15-sheet-1", projectId: "P-1", kind: "sheet", targetId: "S-1", reason: "return" });
  assert.deepEqual(calls[0], { cmd: "window_o15_confirm_close", args: { projectId: "P-1", label: "o15-sheet-1", token: 4 } });
  for (const token of [0, -1, 1.5, Number.NaN]) {
    assert.equal((await bridge.confirmClose("P-1", "o15-sheet-1", token)).status, "error");
  }
  assert.equal(calls.length, 1);
  // Jendela proyek lain tidak boleh diterima.
  const mismatch = createWindowO15(() => fakeInvoke(() => ({ label: "o15-sheet-1", projectId: "P-2", kind: "sheet", targetId: "S-1", reason: "close" })).invoke);
  assert.equal((await mismatch.confirmClose("P-1", "o15-sheet-1", 1)).status, "error");
});

test("o15: cancelClose dan forceClose memetakan hasil", async () => {
  const cancel = createWindowO15(() => fakeInvoke(() => ({ label: "o15-sheet-1" })).invoke);
  assert.deepEqual(await cancel.cancelClose("P-1", "o15-sheet-1", 2), { status: "ok", value: { label: "o15-sheet-1" } });
  const force = createWindowO15(() => fakeInvoke(() => ({ label: "o15-sheet-1", projectId: "P-1", kind: "sheet", targetId: "S-1", reason: "forced" })).invoke);
  const out = await force.forceClose("P-1", "o15-sheet-1");
  assert.equal(out.status, "ok");
  if (out.status === "ok") assert.equal(out.value.reason, "forced");
  assert.equal((await force.forceClose("P-1", "o15-sheet-1")).status, "ok"); // fake tetap menjawab
});

test("o15: closeProject memeriksa jumlah dan kepemilikan tiap entri", async () => {
  const closed = { label: "o15-sheet-1", projectId: "P-1", kind: "sheet", targetId: "S-1", reason: "project-teardown" };
  const ok = createWindowO15(() => fakeInvoke(() => ({ closed: 1, windows: [closed] })).invoke);
  const out = await ok.closeProject("P-1");
  assert.equal(out.status, "ok");
  if (out.status === "ok") assert.equal(out.value.closed, 1);
  const mismatch = createWindowO15(() => fakeInvoke(() => ({ closed: 2, windows: [closed] })).invoke);
  assert.equal((await mismatch.closeProject("P-1")).status, "error");
  const foreign = createWindowO15(() => fakeInvoke(() => ({ closed: 1, windows: [{ ...closed, projectId: "P-2" }] })).invoke);
  assert.equal((await foreign.closeProject("P-1")).status, "error");
});

test("o15: list hanya menerima catatan milik proyek yang diminta", async () => {
  const rec = {
    label: "o15-panel-1",
    projectId: "P-1",
    kind: "panel",
    targetId: "doc.rab",
    monitorId: null,
    bounds: null,
    phase: "open",
    token: null,
    reason: null,
  };
  const ok = createWindowO15(() => fakeInvoke(() => [rec]).invoke);
  const out = await ok.list("P-1");
  assert.equal(out.status, "ok");
  if (out.status === "ok") assert.deepEqual(out.value, [rec]);
  const foreign = createWindowO15(() => fakeInvoke(() => [{ ...rec, projectId: "P-2" }]).invoke);
  assert.equal((await foreign.list("P-1")).status, "error");
  const malformed = createWindowO15(() => fakeInvoke(() => [{ ...rec, phase: "tertutup" }]).invoke);
  assert.equal((await malformed.list("P-1")).status, "error");
  const notArray = createWindowO15(() => fakeInvoke(() => ({ windows: [] })).invoke);
  assert.equal((await notArray.list("P-1")).status, "error");
});

// ---------- galat invoke ----------

test("o15: galat invoke diteruskan sebagai status error dengan pesan asli", async () => {
  const bridge = createWindowO15(() => async () => {
    throw new Error("Jendela tidak dikenal.");
  });
  const out = await bridge.list("P-1");
  assert.deepEqual(out, { status: "error", message: "Jendela tidak dikenal." });
  const bridge2 = createWindowO15(() => async () => {
    throw "Monitor 'X' tidak ditemukan.";
  });
  const out2 = await bridge2.monitors();
  assert.deepEqual(out2, { status: "error", message: "Monitor 'X' tidak ditemukan." });
});

// ---------- event ----------

test("o15: listener tanpa runtime Tauri adalah noop jujur di Node", async () => {
  const l = await listenWindowO15({ closeRequested: () => {} });
  assert.deepEqual(l.errors, []);
  l.unsubscribe(); // tidak melempar
});

test("o15: listener memakai target label jendela dan meneruskan payload tervalidasi", async () => {
  const registered: Array<{ event: string; handler: (e: unknown) => void; options?: { target?: unknown } }> = [];
  const unlistened: string[] = [];
  const fakeWindow = {
    __TAURI__: {
      event: {
        listen: async (event: string, handler: (e: unknown) => void, options?: { target?: unknown }) => {
          registered.push({ event, handler, options });
          return () => unlistened.push(event);
        },
      },
      window: { getCurrentWindow: () => ({ label: "main" }) },
    },
  };
  Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });
  try {
    const tickets: unknown[] = [];
    const closed: unknown[] = [];
    const l = await listenWindowO15({ closeRequested: (t) => tickets.push(t), windowClosed: (c) => closed.push(c) });
    assert.deepEqual(l.errors, []);
    assert.equal(registered.length, 2);
    assert.deepEqual(registered[0].options, { target: { kind: "AnyLabel", label: "main" } });
    assert.equal(registered[0].event, WINDOW_O15_EVENT_CLOSE_REQUESTED);
    assert.equal(registered[1].event, WINDOW_O15_EVENT_CLOSED);
    registered[0].handler({ event: WINDOW_O15_EVENT_CLOSE_REQUESTED, id: 1, payload: { label: "o15-sheet-1", token: 2, reason: "close" } });
    registered[0].handler({ event: WINDOW_O15_EVENT_CLOSE_REQUESTED, id: 2, payload: { label: "", token: 0, reason: "x" } }); // rusak -> diabaikan
    registered[1].handler({ event: WINDOW_O15_EVENT_CLOSED, id: 3, payload: { label: "o15-sheet-1", projectId: "P-1", kind: "sheet", targetId: "S-1", reason: "return" } });
    assert.deepEqual(tickets, [{ label: "o15-sheet-1", token: 2, reason: "close" }]);
    assert.equal(closed.length, 1);
    l.unsubscribe();
    assert.deepEqual(unlistened, [WINDOW_O15_EVENT_CLOSE_REQUESTED, WINDOW_O15_EVENT_CLOSED]);
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});

test("o15: kegagalan mendaftar event dilaporkan di errors, bukan disembunyikan", async () => {
  const fakeWindow = {
    __TAURI__: {
      event: {
        listen: async (event: string) => {
          if (event === WINDOW_O15_EVENT_CLOSED) throw new Error("izin ditolak");
          return () => {};
        },
      },
      window: { getCurrentWindow: () => ({ label: "o15-panel-1" }) },
    },
  };
  Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });
  try {
    const l = await listenWindowO15({ closeRequested: () => {}, windowClosed: () => {} });
    assert.equal(l.errors.length, 1);
    assert.match(l.errors[0], /izin ditolak/);
    l.unsubscribe();
  } finally {
    delete (globalThis as { window?: unknown }).window;
  }
});
