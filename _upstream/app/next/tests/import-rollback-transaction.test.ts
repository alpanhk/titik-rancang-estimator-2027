// P1-03 · transaksi impor proyek: kegagalan apa pun me-rollback SELURUH keadaan sesi
// (proyek, sheet aktif, undo/redo, dirty, savedAt, filePaths, log, status persist, draf
// darurat) tanpa menyentuh pilihan/draf UI; cadangan pra-impor hanya dibuang bila isi
// tersimpan terbukti utuh; dan percobaan berikutnya tetap dapat berhasil.
import assert from "node:assert/strict";
import test from "node:test";
import { switchSheet } from "../src/domain/multiO";
import { emptyProject } from "../src/data/sample";
import { multiProject, simpleProject } from "./start-data/fixtures/projects";
import { makeStorage } from "./start-data/fixtures/storage";

const KEY = "tr.project.v1";

test("transaksi impor P1-03: rollback penuh, status cadangan, draf, pilihan, dan retry", async (t) => {
  const shim = makeStorage();
  Object.defineProperty(globalThis, "window", { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: shim.storage });
  const originalInterval = globalThis.setInterval;
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  let baseline: string | undefined;
  try {
    const s = await import("../src/state/project");
    const ui = await import("../src/state/ui");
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
    const keysWith = (prefix: string) => [...shim.data.keys()].filter((k) => k.startsWith(prefix)).sort();
    const backupKeys = () => keysWith("tr.backup.");
    const draftKeys = () => keysWith(`${KEY}.draft.`);
    const resetStore = () => {
      shim.failAll = false;
      shim.failKey = null;
      if (baseline !== undefined) shim.data.set(KEY, baseline);
      s.projectStore.set({ projects: {}, order: [], activeId: "", dirty: {}, savedAt: {}, log: [], undo: [], redo: [], filePaths: {} });
      s.projectStore.flush();
      baseline = shim.data.get(KEY) ?? undefined;
      ui.uiStore.set({ v: {} });
      ui.uiStore.flush();
      for (const k of backupKeys()) shim.data.delete(k);
      for (const k of draftKeys()) shim.data.delete(k);
    };

    await t.test("A. gagal kuota: state, riwayat, draf, cadangan, dan pilihan UI pulih; retry berhasil", async () => {
      resetStore();
      const mp = multiProject("P-BASE-MULTI");
      s.projectStore.set({ projects: { [mp.id]: mp }, order: [mp.id], activeId: mp.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
      assert.ok(s.mutateMulti("Pindah RAB", (p) => switchSheet(p, "R1")));
      s.addRow("item", null, { name: "Baris Uji" });
      assert.ok(s.undo(), "riwayat undo terbentuk");
      assert.ok(s.saveProjectNow().ok);
      const sheetBefore = s.getProject()?.multiRab?.activeId;
      assert.equal(sheetBefore, "R1");
      // Pilihan + draf sel hidup di Document State (uiStore), bukan di proyek.
      ui.selectItem(s.getProject()?.items[0]?.id ?? null);
      ui.setUi(ui.pkey("draft:uji"), "isi draf sel");
      ui.uiStore.flush();
      shim.data.set(`${KEY}.draft.w-lama`, JSON.stringify({ v: 1, base: null, local: "{}", at: 1, writerId: "w-lama" }));
      shim.data.set("tr.backup.100", "cadangan-lama");
      const before = snapshot();
      const uiBefore = JSON.stringify(ui.uiStore.get());
      const storedBefore = shim.data.get(KEY);
      const backupsBefore = backupKeys();
      const draftsBefore = draftKeys();

      shim.failKey = KEY;
      const res = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMPOR-A")));
      shim.failKey = null;

      assert.equal(res.ok, false);
      assert.match(res.message, /dibatalkan/);
      assert.match(res.message, /cadangan impor dibatalkan/);
      assert.equal(snapshot(), before, "seluruh ProjState pulih tepat");
      assert.equal(s.getProject()?.multiRab?.activeId, sheetBefore, "sheet aktif multi-RAB tidak berpindah");
      assert.equal(shim.data.get(KEY), storedBefore, "isi tersimpan tidak berubah");
      assert.deepEqual(backupKeys(), backupsBefore, "cadangan baru dibatalkan; cadangan lama utuh");
      assert.deepEqual(draftKeys(), draftsBefore, "draf darurat lama tidak tersentuh");
      assert.equal(JSON.stringify(ui.uiStore.get()), uiBefore, "pilihan dan draf UI tidak tersentuh");
      assert.equal(s.projectStore.persistState().status, "ok", "status simpan dikembalikan ke potret");
      assert.equal(s.projectStore.persistState().conflict, null);
      // Undo/redo benar-benar berfungsi sesudah gagal impor.
      assert.ok(s.redo());
      assert.ok(s.undo());
      // Retry sesudah penyimpanan pulih harus berhasil.
      const retry = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMPOR-A")));
      assert.equal(retry.ok, true, retry.message);
      assert.ok(retry.projectId && s.projectStore.get().projects[retry.projectId]);
    });

    await t.test("B. konflik revisi tab lain: tulisan tab lain utuh, cadangan dipertahankan, draf lama selamat", async () => {
      resetStore();
      s.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
      s.addRow("item", null, { name: "A" });
      s.addRow("item", null, { name: "B" });
      assert.ok(s.undo());
      assert.ok(s.saveProjectNow().ok);
      shim.data.set(`${KEY}.draft.w-lama`, JSON.stringify({ v: 1, base: null, local: "{}", at: 1, writerId: "w-lama" }));
      const before = snapshot();
      const draftsBefore = draftKeys();
      const backupsBefore = backupKeys();
      const otherRaw = JSON.stringify({ projects: {}, order: [], activeId: null, dirty: {}, savedAt: {}, log: [] });
      shim.data.set(KEY, otherRaw);

      const res = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMPOR-B")));

      assert.equal(res.ok, false);
      assert.match(res.message, /tab lain/);
      assert.match(res.message, /dipertahankan/);
      assert.equal(shim.data.get(KEY), otherRaw, "revisi tab lain tidak ditimpa");
      assert.equal(snapshot(), before, "riwayat dan state sesi pulih");
      assert.deepEqual(draftKeys(), draftsBefore, "draf lama tidak diganti draf impor");
      assert.equal(backupKeys().length, backupsBefore.length + 1, "cadangan pra-impor dipertahankan");
      assert.equal(s.projectStore.persistState().status, "ok");
      assert.equal(s.projectStore.persistState().conflict, null);
      assert.ok(s.redo());
      assert.ok(s.undo());
    });

    await t.test("C. tulisan ditimpa di sela periksa-tulis: tidak ada klaim sukses, state & draf pulih", async () => {
      resetStore();
      s.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
      s.addRow("item", null, { name: "A" });
      assert.ok(s.undo());
      assert.ok(s.saveProjectNow().ok);
      shim.data.set(`${KEY}.draft.w-lama`, JSON.stringify({ v: 1, base: null, local: "{}", at: 1, writerId: "w-lama" }));
      const before = snapshot();
      const draftsBefore = draftKeys();
      const backupsBefore = backupKeys();
      const competitor = JSON.stringify({ projects: {}, order: [], activeId: null, dirty: {}, savedAt: {}, log: [] });
      const real = shim.storage;
      let armed = false;
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: {
          get length() {
            return real.length;
          },
          key: (i: number) => real.key(i),
          getItem: (k: string) => real.getItem(k),
          setItem: (k: string, v: string) => {
            real.setItem(k, v);
            if (armed && k === KEY) real.setItem(k, competitor);
          },
          removeItem: (k: string) => real.removeItem(k),
        },
      });
      armed = true;
      let res;
      try {
        res = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMPOR-C")));
      } finally {
        armed = false;
        Object.defineProperty(globalThis, "localStorage", { configurable: true, value: real });
      }
      assert.equal(res.ok, false);
      assert.match(res.message, /tab lain/);
      assert.equal(shim.data.get(KEY), competitor);
      assert.equal(snapshot(), before);
      assert.deepEqual(draftKeys(), draftsBefore, "draf impor yang gagal dibuang; draf lama utuh");
      assert.equal(backupKeys().length, backupsBefore.length + 1);
      assert.equal(s.projectStore.persistState().status, "ok");
      assert.equal(s.projectStore.persistState().conflict, null);
      assert.ok(s.redo());
      assert.ok(s.undo());
    });

    await t.test("D. masukan tidak sah: tidak ada state, cadangan, atau penyimpanan yang berubah", async () => {
      resetStore();
      s.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
      s.addRow("item", null, { name: "A" });
      assert.ok(s.saveProjectNow().ok);
      const before = snapshot();
      const storedBefore = shim.data.get(KEY);
      const keysBefore = [...shim.data.keys()].sort();
      for (const text of ["{bukan json", JSON.stringify({ schema: 999, project: {} })]) {
        const res = await s.importProjectText(text);
        assert.equal(res.ok, false);
      }
      assert.equal(snapshot(), before);
      assert.equal(shim.data.get(KEY), storedBefore);
      assert.deepEqual([...shim.data.keys()].sort(), keysBefore, "tidak ada cadangan/draf yang dibuat");
    });

    await t.test("E. pembatalan: dialog berkas batal dan berkas tak terbaca tidak mengubah apa pun", async () => {
      resetStore();
      s.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
      s.addRow("item", null, { name: "A" });
      assert.ok(s.saveProjectNow().ok);
      const before = snapshot();
      const keysBefore = [...shim.data.keys()].sort();
      const win = globalThis.window as unknown as { __TAURI_INTERNALS__?: unknown };
      win.__TAURI_INTERNALS__ = { invoke: async (cmd: string) => (cmd === "next_project_pick" ? { cancelled: true } : { path: null }) };
      try {
        const res = await s.openProjectDesktop();
        assert.equal(res.ok, false);
        assert.equal(res.cancelled, true);
      } finally {
        delete win.__TAURI_INTERNALS__;
      }
      const fakeFile = { size: 10, text: async () => { throw new Error("gagal baca uji"); } } as unknown as File;
      const r2 = await s.importProjectFile(fakeFile);
      assert.equal(r2.ok, false);
      assert.match(r2.message, /tidak dapat dibaca/);
      assert.equal(snapshot(), before);
      assert.deepEqual([...shim.data.keys()].sort(), keysBefore);
    });

    // Pastikan fixture dasar tetap dapat dipakai sebagai proyek kosong yang sah.
    assert.equal(emptyProject("P-CEK", "Cek", "", false).id, "P-CEK");
  } finally {
    globalThis.setInterval = originalInterval;
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
