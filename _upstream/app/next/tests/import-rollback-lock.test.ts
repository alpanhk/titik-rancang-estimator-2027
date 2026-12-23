// P1-03 · penolakan kunci lintas-tab saat impor: impor gagal jujur (tidak melempar),
// seluruh keadaan sesi dipulihkan, dan tidak ada cadangan/draf yang tertinggal.
import assert from "node:assert/strict";
import test from "node:test";
import { simpleProject } from "./start-data/fixtures/projects";
import { makeStorage } from "./start-data/fixtures/storage";

const KEY = "tr.project.v1";

test("P1-03: galat kunci lintas-tab -> impor ditolak tanpa meninggalkan state impor", async () => {
  const shim = makeStorage();
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: shim.storage });
  // Kunci yang selalu menolak, dipasang SEBELUM store proyek dibuat.
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { locks: { request: () => Promise.reject(new Error("kunci uji ditolak")) } },
  });
  const originalInterval = globalThis.setInterval;
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  try {
    const s = await import("../src/state/project");
    s.projectStore.set({ projects: { P: simpleProject("P") }, order: ["P"], activeId: "P", dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
    s.addRow("item", null, { name: "A" });
    assert.ok(s.undo());
    assert.ok(s.saveProjectNow().ok);
    const st = s.projectStore.get();
    const before = JSON.stringify({ projects: st.projects, order: st.order, activeId: st.activeId, dirty: st.dirty, savedAt: st.savedAt, filePaths: st.filePaths, log: st.log, undo: st.undo, redo: st.redo });
    const storedBefore = shim.data.get(KEY);
    const backupsBefore = [...shim.data.keys()].filter((k) => k.startsWith("tr.backup.")).sort();
    const draftsBefore = [...shim.data.keys()].filter((k) => k.startsWith(`${KEY}.draft.`)).sort();

    const res = await s.importProjectText(s.serializeProjectPayload(simpleProject("P-IMPOR")));

    assert.equal(res.ok, false, "impor tidak boleh dilaporkan berhasil saat kunci menolak");
    assert.match(res.message, /kunci uji ditolak/);
    const st2 = s.projectStore.get();
    const after = JSON.stringify({ projects: st2.projects, order: st2.order, activeId: st2.activeId, dirty: st2.dirty, savedAt: st2.savedAt, filePaths: st2.filePaths, log: st2.log, undo: st2.undo, redo: st2.redo });
    assert.equal(after, before, "state sesi pulih tepat");
    assert.equal(shim.data.get(KEY), storedBefore);
    assert.deepEqual([...shim.data.keys()].filter((k) => k.startsWith("tr.backup.")).sort(), backupsBefore, "cadangan impor dibatalkan");
    assert.deepEqual([...shim.data.keys()].filter((k) => k.startsWith(`${KEY}.draft.`)).sort(), draftsBefore, "tidak ada draf darurat baru");
    assert.equal(s.projectStore.persistState().status, "ok");
    assert.equal(s.projectStore.persistState().conflict, null);
    assert.ok(s.redo());
    assert.ok(s.undo());
    // Batalkan timer autosave yang tertunda agar penolakan kunci tidak menjadi unhandled rejection.
    s.projectStore.flush();
  } finally {
    globalThis.setInterval = originalInterval;
    if (navDesc) Object.defineProperty(globalThis, "navigator", navDesc);
    else Reflect.deleteProperty(globalThis, "navigator");
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
