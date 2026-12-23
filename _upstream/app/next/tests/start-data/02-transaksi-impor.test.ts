// Transaksi impor proyek: kegagalan tulis, perubahan dari tab lain, impor sukses,
// dan tabrakan kunci cadangan. Memakai shim localStorage terisolasi + store asli.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { emptyProject } from "../../src/data/sample";
import { simpleProject } from "./fixtures/projects";
import { makeStorage } from "./fixtures/storage";

const KEY = "tr.project.v1";
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

test("transaksi impor: gagal tulis, tab lain, sukses, dan cadangan", async (t) => {
  const shim = makeStorage();
  Object.defineProperty(globalThis, "window", { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: shim.storage });
  const originalInterval = globalThis.setInterval;
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  let baseline: string | undefined;
  try {
    const s = await import("../../src/state/project");
    const snapshot = () => {
      const st = s.projectStore.get();
      return JSON.stringify({
        projects: st.projects,
        order: st.order,
        activeId: st.activeId,
        dirty: st.dirty,
        savedAt: st.savedAt,
        filePaths: st.filePaths,
        log: st.log,
        undo: st.undo,
        redo: st.redo,
      });
    };
    const resetStore = () => {
      shim.failAll = false;
      shim.failKey = null;
      if (baseline !== undefined) shim.data.set(KEY, baseline);
      s.projectStore.set({ projects: {}, order: [], activeId: "", dirty: {}, savedAt: {}, log: [], undo: [], redo: [], filePaths: {} });
      s.projectStore.flush();
      baseline = shim.data.get(KEY) ?? undefined;
    };

    await t.test("A. gagal tulis (kuota): state, undo/redo, dan isi tersimpan tidak berubah", async () => {
      resetStore();
      const base = emptyProject("P-BASE", "Basis", "", false);
      s.projectStore.set({ projects: { "P-BASE": base }, order: ["P-BASE"], activeId: "P-BASE", undo: [], redo: [] });
      s.addRow("item", null, { name: "Baris 1" });
      s.addRow("item", null, { name: "Baris 2" });
      assert.ok(s.undo(), "undo menyiapkan riwayat redo");
      assert.ok(s.saveProjectNow().ok);
      baseline = shim.data.get(KEY) ?? undefined;
      const storedBefore = shim.data.get(KEY);
      const before = snapshot();
      shim.failKey = KEY;
      const res = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMP-A")));
      assert.equal(res.ok, false);
      assert.match(res.message, /dibatalkan|tidak ada yang berubah/);
      assert.equal(shim.data.get(KEY), storedBefore);
      assert.equal(sha256(shim.data.get(KEY) ?? ""), sha256(storedBefore ?? ""));
      assert.equal(snapshot(), before, "state, undo/redo, dan log harus pulih tepat");
      shim.failKey = null;
    });

    await t.test("B. tulisan tab lain di antara baca dan tulis: impor ditolak, tulisan tab lain utuh", async () => {
      resetStore();
      const before = snapshot();
      const other = JSON.stringify({
        projects: { "P-TAB-LAIN": simpleProject("P-TAB-LAIN") },
        order: ["P-TAB-LAIN"],
        activeId: "P-TAB-LAIN",
        dirty: {},
        savedAt: {},
        log: [],
      });
      shim.data.set(KEY, other);
      const res = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMP-B")));
      assert.equal(res.ok, false);
      assert.match(res.message, /tab lain|berubah di tab lain/i);
      assert.equal(shim.data.get(KEY), other, "tulisan tab lain tidak boleh ditimpa");
      assert.equal(snapshot(), before);
      shim.data.set(KEY, baseline as string);
    });

    await t.test("C. impor sukses: satu transaksi, cadangan terverifikasi, hash baca-balik", async () => {
      resetStore();
      s.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", undo: [], redo: [] });
      assert.ok(s.saveProjectNow().ok);
      const res = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMPOR")));
      assert.equal(res.ok, true, res.message);
      // Impor selalu menjadi PROYEK BARU dengan ID baru (tidak menimpa proyek lain).
      const newId = res.projectId as string;
      assert.match(newId, /^P-/);
      assert.notEqual(newId, "P-IMPOR");
      const storedRaw = shim.data.get(KEY) as string;
      const parsed = JSON.parse(storedRaw) as { activeId: string; projects: Record<string, unknown>; order: string[] };
      assert.equal(parsed.activeId, newId);
      assert.ok(parsed.projects[newId]);
      assert.ok(parsed.projects["P-AKTIF"]);
      assert.deepEqual(parsed.order.slice(0, 1), [newId]);
      // Isi tersimpan adalah JSON rapat; hash baca-balik = hash isi kanonis.
      assert.equal(storedRaw, JSON.stringify(parsed));
      assert.equal(sha256(storedRaw), sha256(JSON.stringify(JSON.parse(storedRaw))));
      const backups = [...shim.data.keys()].filter((k) => k.startsWith("tr.backup.")).sort();
      assert.ok(backups.length >= 1, "cadangan sebelum impor harus ada");
      const backup = JSON.parse(shim.data.get(backups[backups.length - 1]) as string) as { projects: Record<string, unknown> };
      assert.ok(backup.projects["P-AKTIF"]);
      assert.equal(backup.projects[newId], undefined);
      const st = s.projectStore.get();
      assert.deepEqual(st.undo, []);
      assert.deepEqual(st.redo, []);
      baseline = storedRaw;
    });

    await t.test("D. dua impor pada milidetik sama: kunci cadangan tidak bertabrakan", async () => {
      resetStore();
      for (const k of [...shim.data.keys()]) if (k.startsWith("tr.backup.")) shim.data.delete(k);
      const realNow = Date.now;
      Date.now = () => 1700000000000;
      try {
        const r1 = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-D1")));
        assert.equal(r1.ok, true, r1.message);
        const r2 = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-D2")));
        assert.equal(r2.ok, true, r2.message);
      } finally {
        Date.now = realNow;
      }
      assert.ok(shim.data.has("tr.backup.1700000000000"), "cadangan impor pertama");
      assert.ok(shim.data.has("tr.backup.1700000000001"), "cadangan impor kedua tidak menimpa yang pertama");
    });
  } finally {
    globalThis.setInterval = originalInterval;
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
