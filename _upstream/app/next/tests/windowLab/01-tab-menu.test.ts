// WindowLab UX · menu jendela OS pada tab (panel & worksheet RAB/Multi-RAB).
// Model murni: tanpa DOM, tanpa IPC, tanpa jendela nyata.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WindowO12Record } from "@/state/windowO12";
import {
  monitorOptionsO12, windowRecordForTabO12, windowTabMenu,
  type WindowTabSession,
} from "@/shell/windowO12actions";

const MONITORS = [
  { id: "M1", primary: true, width: 1920, height: 1080, scaleFactor: 1 },
  { id: "M2", primary: false, width: 1366, height: 768, scaleFactor: 1.25 },
];

function rec(kind: "sheet" | "panel", targetId: string, phase: "open" | "close-requested" = "open"): WindowO12Record {
  return { label: `o15-${kind}-${targetId}`, projectId: "P-WL", kind, targetId, monitorId: "M1", phase, token: phase === "close-requested" ? 7 : null, reason: phase === "close-requested" ? "return" : null };
}

function fakeSession(records: WindowO12Record[] = []): { session: WindowTabSession; calls: string[] } {
  const calls: string[] = [];
  const session: WindowTabSession = {
    openSheet: async (id) => { calls.push(`openSheet:${id}`); return { ok: true, message: `Sheet ${id} dibuka` }; },
    openPanel: async (id) => { calls.push(`openPanel:${id}`); return { ok: true, message: `Panel ${id} dibuka` }; },
    focus: async (label) => { calls.push(`focus:${label}`); return { ok: true, message: "difokuskan" }; },
    reattach: async (label) => { calls.push(`reattach:${label}`); return { ok: true, message: "dikembalikan" }; },
    closeWindow: async (label) => { calls.push(`closeWindow:${label}`); return { ok: true, message: "ditutup" }; },
    moveToMonitor: async (label, monitorId) => { calls.push(`moveToMonitor:${label}:${monitorId}`); return { ok: true, message: "dipindah" }; },
    records: () => records,
    snapshot: () => ({ monitors: MONITORS }),
  };
  return { session, calls };
}

test("browser: tanpa shell jendela OS, menu tab kosong (fallback browser)", () => {
  const { session } = fakeSession();
  assert.deepEqual(windowTabMenu("sheet", "S2", session, { available: false }), []);
  assert.deepEqual(windowTabMenu("panel", "doc.rab", session, { available: false }), []);
});

test("tab sheet tanpa jendela: satu aksi Lepas yang memanggil openSheet", () => {
  const { session, calls } = fakeSession();
  const items = windowTabMenu("sheet", "S2", session);
  assert.equal(items.length, 1);
  assert.match(items[0].label ?? "", /Lepas ke jendela OS/);
  items[0].run?.();
  assert.deepEqual(calls, ["openSheet:S2"]);
});

test("tab panel tanpa jendela: aksi Lepas memanggil openPanel (bukan openSheet)", () => {
  const { session, calls } = fakeSession();
  const items = windowTabMenu("panel", "tool.props", session);
  assert.equal(items.length, 1);
  items[0].run?.();
  assert.deepEqual(calls, ["openPanel:tool.props"]);
});

test("tab dengan jendela OS: fokus / monitor / kembali / tutup memakai label yang sama", () => {
  const { session, calls } = fakeSession([rec("sheet", "S2")]);
  const items = windowTabMenu("sheet", "S2", session);
  assert.deepEqual(items.map((i) => i.label), [
    "Fokuskan jendela OS",
    "Pindahkan jendela ke monitor…",
    "Kembalikan ke jendela utama",
    "Tutup jendela OS",
  ]);
  for (const it of items) if (!/monitor/.test(it.label ?? "")) it.run?.();
  assert.deepEqual(calls, ["focus:o15-sheet-S2", "reattach:o15-sheet-S2", "closeWindow:o15-sheet-S2"]);
});

test("menunggu konfirmasi tutup: kembali/tutup/monitor dinonaktifkan, fokus tetap boleh", () => {
  const { session } = fakeSession([rec("panel", "tool.props", "close-requested")]);
  const items = windowTabMenu("panel", "tool.props", session);
  const by = (re: RegExp) => items.find((i) => re.test(i.label ?? ""))!;
  assert.equal(by(/Fokuskan/).disabled, undefined);
  assert.equal(by(/monitor/).disabled, true);
  assert.equal(by(/Kembalikan/).disabled, true);
  assert.equal(by(/Tutup jendela OS/).disabled, true);
});

test("kecocokan catatan memakai jenis + id target: panel bernama sama tidak mengganggu sheet", () => {
  const records = [rec("panel", "S2")];
  assert.equal(windowRecordForTabO12(records, "sheet", "S2"), null);
  assert.equal(windowRecordForTabO12(records, "panel", "S2")?.label, "o15-panel-S2");
});

test("pilihan monitor: id, penanda utama, ukuran dan skala DPI", () => {
  assert.deepEqual(monitorOptionsO12(MONITORS), [
    ["M1", "M1 (utama) · 1920×1080 @ 1×"],
    ["M2", "M2 · 1366×768 @ 1.25×"],
  ]);
});
