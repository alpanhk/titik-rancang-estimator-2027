import assert from "node:assert/strict";
import test from "node:test";

test("impor gagal menyimpan tidak menghapus proyek maupun riwayat undo/redo", async () => {
  const data = new Map<string, string>();
  let quota = false;
  const key = "tr.project.v1";
  Object.defineProperty(globalThis, "window", { configurable: true, value: { addEventListener() {} } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, v: string) {
      if (quota && k === key) throw new DOMException("quota", "QuotaExceededError");
      data.set(k, v);
    },
    removeItem: (k: string) => data.delete(k),
  } });
  const originalInterval = globalThis.setInterval;
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  try {
    const s = await import("../src/state/project");
    globalThis.setInterval = originalInterval;
    s.createProject("Audit sintetis", "", false);
    s.addRow("item", null, { name: "A" });
    s.addRow("item", null, { name: "B" });
    assert.ok(s.undo());
    assert.ok(s.saveProjectNow().ok);
    const before = s.projectStore.get();
    const snapshot = data.get(key);
    assert.ok(snapshot && before.undo.length && before.redo.length);
    const payload = s.serializeProjectPayload(s.getProject()!);
    quota = true;
    const result = await s.importProjectText(payload);
    quota = false;
    assert.equal(result.ok, false);
    assert.equal(data.get(key), snapshot);
    const after = s.projectStore.get();
    assert.equal(after.projects, before.projects);
    assert.equal(after.activeId, before.activeId);
    assert.equal(after.filePaths, before.filePaths);
    assert.equal(after.undo, before.undo);
    assert.equal(after.redo, before.redo);
    assert.ok(s.redo());
    assert.equal(s.getProject()?.items.length, 2);
    assert.ok(s.undo());
    assert.equal(s.getProject()?.items.length, 1);
    s.projectStore.flush();
  } finally {
    globalThis.setInterval = originalInterval;
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
