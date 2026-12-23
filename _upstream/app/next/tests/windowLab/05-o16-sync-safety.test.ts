// WindowLab UX · keamanan sinkronisasi O12/O15/O16: kunci terpisah dari O11,
// cermin proyek tidak menyentuh undo/dirty, transport jujur, dan autosave tidak
// pernah melaporkan sukses sebelum penyimpanan O11 benar-benar selesai.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project } from "@/domain/types";
import type { O16Message } from "@/domain/windowO16";
import { emptyProject } from "@/data/sample";
import {
  createBroadcastTransportO12, createO11AutosavePort, mirrorProjectO12, windowO12SyncKeys,
} from "@/state/windowO12sync";

test("kunci O16 milik O12 berada di namespace sendiri, bukan kunci O11/O3", () => {
  const k = windowO12SyncKeys("P-WL", "w-1");
  for (const v of [k.channel, k.shared, k.journal, k.outbox]) {
    assert.match(v, /^tr\.o12\.o16\.P-WL/);
    assert.notEqual(v, "tr.project.v1");
    assert.notEqual(v, "tr.layout.v1");
    assert.notEqual(v, "tr.docstate.v1");
  }
  assert.match(k.outbox, /w-1$/);
  assert.notEqual(windowO12SyncKeys("P-WL", "w-1").outbox, windowO12SyncKeys("P-WL", "w-2").outbox);
});

test("cermin proyek hanya mengganti projects: undo, dirty, dan log O11 tetap", () => {
  const undo = [{ label: "langkah" }];
  const dirty = { "P-WL": 3 };
  const log = ["jejak"];
  const state: { projects: Record<string, Project>; undo: unknown; dirty: unknown; log: unknown } = { projects: {}, undo, dirty, log };
  const store = {
    get: () => state,
    set: (u: { projects: Record<string, Project> }) => Object.assign(state, u),
  };
  const p = emptyProject("P-WL", "Cermin", "Lampung", false);
  assert.equal(mirrorProjectO12(store, p), true);
  assert.equal(state.projects["P-WL"], p);
  assert.equal(state.undo, undo);
  assert.equal(state.dirty, dirty);
  assert.equal(state.log, log);
  // Proyek yang sama tidak ditulis ulang (tidak memicu dirty/undo baru).
  assert.equal(mirrorProjectO12(store, p), false);
});

test("transport O16: tanpa BroadcastChannel = kosong yang jujur, bukan sukses palsu", () => {
  const kosong = createBroadcastTransportO12("uji", () => null);
  assert.equal(kosong.available, false);
  kosong.transport.send({ apa: "saja" } as unknown as O16Message); // no-op, tidak melempar
  const stop = kosong.transport.onMessage(() => {});
  stop();
  kosong.close();
});

test("transport O16: pesan dikirim/diterima lewat kanal dan ditutup bersih", () => {
  const sent: unknown[] = [];
  let closed = 0;
  const channel = { postMessage: (d: unknown) => sent.push(d), close: () => { closed++; }, onmessage: null as ((e: { data: unknown }) => void) | null };
  const t = createBroadcastTransportO12("uji", () => channel);
  assert.equal(t.available, true);
  t.transport.send({ n: 1 } as unknown as O16Message);
  assert.deepEqual(sent, [{ n: 1 }]);
  const got: unknown[] = [];
  const stop = t.transport.onMessage((m) => got.push(m));
  channel.onmessage?.({ data: { n: 2 } });
  assert.deepEqual(got, [{ n: 2 }]);
  stop();
  assert.equal(channel.onmessage, null);
  t.close();
  assert.equal(closed, 1);
});

test("autosave O11: simpan asinkron tidak diklaim sukses sebelum selesai", async () => {
  let resolveSave!: (v: { ok: boolean; message: string; sha256?: string }) => void;
  const port = createO11AutosavePort(() => new Promise((r) => { resolveSave = r; }));
  const input = { projectId: "P-WL", windowId: "w-1", revision: 4, epoch: 1, project: emptyProject("P-WL", "Autosave", "Lampung", false) };
  const awal = port.save(input);
  assert.equal(awal.ok, false);
  assert.match(awal.ok === false ? awal.error : "", /masih berjalan/);
  resolveSave({ ok: true, message: "ok", sha256: "abc" });
  await port.whenIdle();
  const akhir = port.save(input);
  assert.equal(akhir.ok, true);
  assert.equal(akhir.ok === true ? akhir.sha256 : "", "abc");
});

test("autosave O11: kegagalan simpan diteruskan sebagai galat, bukan sukses", () => {
  const port = createO11AutosavePort(() => ({ ok: false, message: "disk penuh" }));
  const out = port.save({ projectId: "P-WL", windowId: "w-1", revision: 1, epoch: 1, project: emptyProject("P-WL", "Autosave", "Lampung", false) });
  assert.equal(out.ok, false);
  assert.equal(out.ok === false ? out.error : "", "disk penuh");
});
