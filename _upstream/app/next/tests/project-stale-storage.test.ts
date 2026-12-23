import assert from "node:assert/strict";
import test from "node:test";

test("snapshot tab lama tidak menimpa proyek yang sudah tersimpan", async () => {
  const key = "tr.project.v1";
  const records = new Map<string, string>();
  const events: Record<string, (() => void)[]> = {};
  const originalInterval = globalThis.setInterval;
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    addEventListener(name: string, action: () => void) { (events[name] ??= []).push(action); },
  } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (k: string) => records.get(k) ?? null,
    setItem: (k: string, v: string) => records.set(k, v),
  } });
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  try {
    const { createStore } = await import("../src/core/store");
    const active = createStore({ items: 0 }, key);
    const stale = createStore({ items: 0 }, key);
    active.set({ items: 2 });
    active.flush();
    stale.set({ items: 1 });
    stale.flush();
    assert.equal(stale.persistState().status, "failed");
    assert.match(stale.persistState().error ?? "", /tab lain/);
    assert.equal(stale.get().items, 1);
    for (const notify of events.beforeunload ?? []) notify();
    assert.equal(records.get(key), '{"items":2}');
    assert.equal(createStore({ items: 0 }, key).get().items, 2);
  } finally {
    globalThis.setInterval = originalInterval;
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
