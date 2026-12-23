// P0-04 · jalur proyek nyata: Ctrl+S ber-kunci tidak menimpa revisi tab lain,
// konflik dapat ditinjau, dimuat ulang, dan pekerjaan lokal tidak hilang.
import assert from "node:assert/strict";
import test from "node:test";

const KEY = "tr.project.v1";

test("P0-04·P1 Ctrl+S (locked) berkonflik dengan revisi tab lain, draf selamat, muat ulang aman", async () => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener() {
        /* event storage tidak dipancarkan pada uji ini; jalur banding-lalu-tulis yang diuji */
      },
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    },
  });
  const originalInterval = globalThis.setInterval;
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  try {
    const s = await import("../src/state/project");
    s.createProject("Uji Tab", "", false);
    s.addRow("item", null, { name: "A" });
    const r1 = await s.saveProjectNowLocked();
    assert.equal(r1.ok, true, r1.message);

    // Tab lain menulis revisi lebih baru (menambah pekerjaan B) langsung ke penyimpanan.
    const st = JSON.parse(data.get(KEY)!) as { activeId: string; projects: Record<string, { items: { id: string; level: number; type: string; name: string; unit?: string; qty?: number }[] }> };
    st.projects[st.activeId].items.push({ id: "TAB-LAIN-B", level: 0, type: "item", name: "B", unit: "m3", qty: 1 });
    data.set(KEY, JSON.stringify(st));

    // Tab ini menambah C di atas basis lama lalu Ctrl+S.
    s.addRow("item", null, { name: "C" });
    const r2 = await s.saveProjectNowLocked();
    assert.equal(r2.ok, false);
    assert.match(r2.message, /Konflik|tab lain/);
    const tersimpan = JSON.parse(data.get(KEY)!) as { projects: Record<string, { items: { name: string }[] }> };
    const nama = tersimpan.projects[st.activeId].items.map((i) => i.name);
    assert.ok(nama.includes("B"), "revisi tab lain tidak ditimpa");
    assert.ok(!nama.includes("C"), "perubahan tab konflik tidak ditulis diam-diam");

    const konflik = s.projectPersistConflict();
    assert.ok(konflik);
    assert.ok(konflik.draftKey, "draf darurat tersimpan");
    assert.ok(data.get(konflik.draftKey!)!.includes('"local"'));
    const tinjau = s.reviewProjectConflict();
    assert.ok(tinjau);

    // Biarkan autosave terpending mencoba lagi: tetap tidak boleh menimpa.
    await new Promise((r) => setTimeout(r, 260));
    assert.equal(JSON.parse(data.get(KEY)!).projects[st.activeId].items.some((i: { name: string }) => i.name === "C"), false);

    const muat = s.reloadProjectLatest();
    assert.equal(muat.ok, true, muat.message);
    assert.equal(s.projectPersistConflict(), null);
    const aktif = s.getProject();
    assert.ok(aktif?.items.some((i) => i.name === "B"), "revisi terbaru dimuat");
    assert.ok(!aktif?.items.some((i) => i.name === "C"), "perubahan lokal yang dibuang eksplisit tidak pura-pura ada");

    s.addRow("item", null, { name: "D" });
    const r3 = await s.saveProjectNowLocked();
    assert.equal(r3.ok, true, r3.message);
    const akhir = JSON.parse(data.get(KEY)!) as { projects: Record<string, { items: { name: string }[] }> };
    const namaAkhir = akhir.projects[st.activeId].items.map((i) => i.name);
    assert.ok(namaAkhir.includes("B") && namaAkhir.includes("D"));
  } finally {
    globalThis.setInterval = originalInterval;
    Reflect.deleteProperty(globalThis, "window");
    Reflect.deleteProperty(globalThis, "localStorage");
  }
});
