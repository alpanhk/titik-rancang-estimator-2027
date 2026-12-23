// O19 / O2b · Uji komponen & keputusan murni lembar RAB:
// keyboard, fokus, pindah tab (Ctrl+PageUp/Down milik perintah panel), zoom,
// panel bawah dapat dilipat, formula bar, presisi angka, dan sebaran lebar grid.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "@/domain/types";
import { emptyProject } from "@/data/sample";
import { fitColumnWidths, pageKeyScope, precisionTitle, RabDocument, shouldCollapseOnEsc, zoomStep } from "@/panels/RabDocument";
import { projectStore } from "@/state/project";
import { pkey, setUi, uiStore } from "@/state/ui";

function base(): Project {
  return {
    ...emptyProject("P-2B", "Proyek Uji O2b", "Lampung Selatan", false),
    items: [
      { id: "WI-1", level: 0, type: "group", name: "Pekerjaan Persiapan" },
      { id: "WI-2", level: 1, type: "item", name: "Bongkar dinding", unit: "m2", qty: 2, price: 5000 },
    ],
  };
}

function activate(p: Project): Project {
  projectStore.set({ projects: { ...projectStore.get().projects, [p.id]: p }, activeId: p.id, undo: [], redo: [], dirty: {}, log: [] });
  return p;
}

function resetUi(): void {
  const prefix = `${projectStore.get().activeId}:`;
  const v = Object.fromEntries(Object.entries(uiStore.get().v).filter(([k]) => !k.startsWith(prefix)));
  uiStore.set({ v });
}

function nextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

const render = () => renderToStaticMarkup(<RabDocument panelId="doc.rab" />);

// ---------- keputusan murni ----------

test("zoom: langkah persepuluh, dijepit 75–150%, tanpa galat pecahan", () => {
  assert.equal(zoomStep(1, 1), 1.1);
  assert.equal(zoomStep(1.04, 1), 1.1);
  assert.equal(zoomStep(1.5, 1), 1.5, "tidak melewati 150%");
  assert.equal(zoomStep(0.75, -1), 0.75, "tidak turun di bawah 75%");
  assert.equal(zoomStep(1, -1), 0.9);
  assert.equal(zoomStep(Number.NaN, 1), 1, "nilai tak sah kembali 100%");
  assert.equal(zoomStep(zoomStep(1.3, 1), -1), 1.3, "naik lalu turun kembali tepat");
});

test("pindah tab: PageUp/PageDown dengan Ctrl diteruskan ke perintah panel, tanpa Ctrl milik grid", () => {
  assert.equal(pageKeyScope({ key: "PageDown" }), "grid");
  assert.equal(pageKeyScope({ key: "PageUp" }), "grid");
  assert.equal(pageKeyScope({ key: "PageDown", ctrlKey: true }), "pass");
  assert.equal(pageKeyScope({ key: "PageUp", metaKey: true }), "pass");
  assert.equal(pageKeyScope({ key: "ArrowDown" }), null);
});

test("Esc: hanya seleksi rentang yang diciutkan, satu sel dibiarkan mengalir ke penangan global", () => {
  const sel = (id: string, col: string) => ({ a: { id, col }, b: { id, col } });
  assert.equal(shouldCollapseOnEsc(null), false);
  assert.equal(shouldCollapseOnEsc([]), false);
  assert.equal(shouldCollapseOnEsc([sel("WI-1", "name")]), false);
  assert.equal(shouldCollapseOnEsc([{ a: { id: "WI-1", col: "name" }, b: { id: "WI-3", col: "vol" } }]), true);
  assert.equal(shouldCollapseOnEsc([sel("WI-1", "name"), sel("WI-2", "name")]), true);
});

test("presisi: judul penuh hanya saat tampilan dua desimal membulatkan nilai", () => {
  assert.equal(precisionTitle(1234.5), undefined);
  assert.equal(precisionTitle(Number.NaN), undefined);
  assert.match(precisionTitle(1234.5678) ?? "", /1\.234,5678/);
  assert.match(precisionTitle(0.000000123) ?? "", /0,000000123/);
});

test("lebar: seluruh ruang viewport terpakai; kolom manual tetap; tanpa name sisa ke kolom terakhir", () => {
  const keys = ["no", "name", "ahsp", "unit", "vol", "price", "total", "bobot"];
  const ws = [58, 320, 84, 48, 104, 138, 146, 62];
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  assert.equal(sum(fitColumnWidths(ws, 1400, {}, keys)), 1400, "sisa dibagikan sampai penuh");
  const noName = keys.filter((k) => k !== "name");
  const wsNoName = noName.map((k) => ws[keys.indexOf(k)]);
  assert.equal(sum(fitColumnWidths(wsNoName, 900, {}, noName)), 900, "tanpa kolom name tidak ada ruang terbuang");
  const manual = fitColumnWidths(ws.map((w, i) => (i === 1 ? 500 : w)), 2000, { name: 500 }, keys);
  assert.equal(manual[1], 500, "lebar name manual tidak ditimpa");
  const narrow = fitColumnWidths(ws, 400, {}, keys);
  assert.ok(sum(narrow) < sum(ws), "panel sempit menyusutkan kolom");
  assert.ok(narrow.every((w) => w > 0), "tidak ada kolom hilang/negatif");
});

// ---------- uji komponen (render statis) ----------

test("komponen: toolbar, formula bar, dan grid berlabel aksesibel", () => {
  activate(base());
  resetUi();
  const h = render();
  assert.match(h, /class="rab"/);
  assert.match(h, /data-testid="rab-zoom"[^>]*>100%/);
  assert.match(h, /data-fbar/);
  assert.match(h, /aria-label="Formula bar[^"]*"/);
  assert.match(h, /role="treegrid"[^>]*aria-rowcount="\d+"/);
  assert.match(h, /role="treegrid"[^>]*aria-colcount="\d+"/);
  assert.match(h, /role="row"[^>]*aria-rowindex="1"/, "baris header nomor 1");
  assert.match(h, /aria-rowindex="3"[^>]*data-row="WI-2"/, "baris kedua nomor 3");
  assert.match(h, /role="gridcell"[^>]*aria-colindex="1"/);
});

test("komponen: sel aktif ditandai aria-selected dan dapat dirujuk fokus", () => {
  activate(base());
  resetUi();
  setUi(pkey("sel"), "WI-2");
  setUi(pkey("col"), "name");
  setUi(pkey("gsel"), { boxes: [{ a: { id: "WI-2", col: "name" }, b: { id: "WI-2", col: "name" } }], active: { id: "WI-2", col: "name" } });
  const h = render();
  assert.match(h, /aria-selected="true" id="rab-ac"/);
});

test("komponen: panel bawah dapat dilipat dan ringkasan total tetap tampil", () => {
  activate(base());
  resetUi();
  setUi("rab.foot", true);
  let h = render();
  assert.match(h, /data-testid="rab-foot-toggle"[^>]*aria-expanded="true"/);
  assert.match(h, /id="rab-foot-detail"/);
  setUi("rab.foot", false);
  h = render();
  assert.match(h, /class="rab-foot collapsed"/);
  assert.match(h, /data-testid="rab-foot-toggle"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(h, /id="rab-foot-detail"/);
  assert.match(h, /data-testid="rab-foot-mini"/);
  setUi("rab.foot", true);
});

test("komponen: formula bar dapat disembunyikan lewat preferensi tampilan", () => {
  activate(base());
  resetUi();
  setUi("rab.formulabar", false);
  const h = render();
  assert.doesNotMatch(h, /class="fbar"/);
  setUi("rab.formulabar", true);
});

test("komponen: angka membulat tetap menyimpan nilai presisi di judul sel", () => {
  const p: Project = {
    ...base(),
    items: [{ id: "WI-1", level: 0, type: "item", name: "Item presisi", unit: "m3", qty: 2.345678 }],
  };
  activate(p);
  resetUi();
  const h = render();
  assert.match(h, />2,35</);
  assert.match(h, /title="Nilai presisi: 2,345678"/);
});

test("wiring: keputusan pindah tab dipakai onKey (bukan ditelan cabang PageDown lama)", () => {
  const src = readFileSync(join(nextRoot(), "src", "panels", "RabDocument.tsx"), "utf8");
  assert.match(src, /pageKeyScope\(e\)/);
  assert.match(src, /page === "pass"/);
  assert.doesNotMatch(src, /if \(k === "PageDown" \|\| k === "PageUp"\) \{\n      e\.preventDefault\(\);/);
});
