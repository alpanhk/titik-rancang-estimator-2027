import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MultiCompare, MultiEnable, MultiFoot, MultiHeader, MultiIssues, MultiLockButton, MultiSearch, MultiSheetChip, MultiTabs, MultiTools, MultiTree,
} from "@/panels/multiO2views";
import { buildTreeRows, compareSheets, searchSheets, visibleTreeRows, type MultiNodeLike, type SheetLike } from "@/panels/multiO2model";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

const nodes: MultiNodeLike[] = [
  { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" },
  { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Simulasi A" },
  { id: "R1", parentId: "G1", kind: "rab", name: "Struktur", locked: true },
  { id: "R2", parentId: "G1", kind: "rab", name: "Arsitektur" },
];
const rows = buildTreeRows(nodes);

test("header: biaya aktif, wilayah, kunci, kontrol", () => {
  const h = html(
    <MultiHeader activeName="Struktur" path={["Lampung Selatan", "Gedung Simulasi A", "Struktur"]} area="1801" locked cost={1234567} nItems={12} issues={2} onMenu={() => {}} onValidate={() => {}} onClose={() => {}} />,
  );
  assert.match(h, /data-testid="multi-cost-active"/);
  assert.match(h, /Rp 1\.234\.567/);
  assert.match(h, /Wilayah 1801/);
  assert.match(h, /Terkunci/);
  assert.match(h, /data-testid="multi-validate"/);
  assert.match(h, /data-testid="multi-menu"/);
  assert.match(h, /data-testid="multi-close"/);
  const kosong = html(<MultiHeader activeName="A" path={["A"]} area="" locked={false} cost={null} nItems={0} issues={0} />);
  assert.match(kosong, /Nilai aktif<\/span><b>—<\/b>/);
});

test("pohon: peran ARIA, level, lipat, kunci warisan, tabIndex roving", () => {
  const vis = visibleTreeRows(rows, { G1: true });
  const tree = (focused: string | null) => html(
    <MultiTree
      visible={vis}
      selectedId="R1"
      focusedId={focused}
      collapsed={{ G1: true }}
      draggingId={null}
      dropHint={null}
      onFocusRow={() => {}}
      onSelectRow={() => {}}
      onToggleRow={() => {}}
      onKeyDown={() => {}}
      onDragStart={() => {}}
      onDragEnd={() => {}}
      onDragOverRow={() => {}}
      onDropRow={() => {}}
    />,
  );
  const h = tree("G1");
  assert.match(h, /role="tree"/);
  assert.match(h, /aria-level="1"/);
  assert.match(h, /aria-level="2"/);
  assert.doesNotMatch(h, /aria-level="3"/);
  assert.match(h, /aria-expanded="false"/);
  assert.match(h, /aria-selected="false"/);
  assert.match(h, /tabindex="0"/);
  assert.equal((h.match(/role="treeitem"[^>]*tabindex="-1"/g) ?? []).length, vis.length - 1);
  const penuh = html(
    <MultiTree visible={rows} selectedId="R1" focusedId={null} collapsed={{}} draggingId={null} dropHint={null}
      onFocusRow={() => {}} onSelectRow={() => {}} onToggleRow={() => {}} onKeyDown={() => {}} onDragStart={() => {}} onDragEnd={() => {}} onDragOverRow={() => {}} onDropRow={() => {}} />,
  );
  assert.match(penuh, /aria-level="3"/);
  assert.match(penuh, /aria-selected="true"/);
  assert.match(penuh, /Terkunci oleh Struktur/);
});

test("tab: peran, aktif, tombol tutup berlabel", () => {
  const h = html(
    <MultiTabs
      tabs={[
        { id: "R1", name: "Struktur", kind: "rab", active: true },
        { id: "R2", name: "Arsitektur", kind: "rab", locked: true, active: false },
      ]}
      onPick={() => {}}
      onClose={() => {}}
      onNext={() => {}}
    />,
  );
  assert.match(h, /role="tablist"/);
  assert.match(h, /role="tab" aria-selected="true"/);
  assert.match(h, /aria-label="Tutup tab Arsitektur"/);
  assert.match(h, /Terkunci/);
});

test("pencarian: ringkasan, chip per RAB, hasil, batas", () => {
  const sheets: SheetLike[] = [
    { node: nodes[0], project: { id: "p", items: [{ id: "g", name: "Bekisting", type: "group", level: 0 }, { id: "i", name: "Beton kolom", level: 1, ahsp: "A.01", unit: "m3" }] } },
    { node: nodes[3], project: { id: "p", items: [{ id: "j", name: "Beton pelat", code: "BK-1" }] } },
  ];
  const result = searchSheets(sheets, "beton");
  const h = html(<MultiSearch query="beton" result={result} onQuery={() => {}} onPick={() => {}} />);
  assert.match(h, /data-testid="multi-search-input"/);
  assert.match(h, /2<\/b> kecocokan di 2 RAB/);
  assert.match(h, /Lampung Selatan · 1/);
  assert.match(h, /Bekisting/);
  assert.match(h, /data-testid="multi-search-hit"/);
  const kosong = html(<MultiSearch query="zzz" result={searchSheets(sheets, "zzz")} onQuery={() => {}} onPick={() => {}} />);
  assert.match(kosong, /Tidak ada kecocokan/);
});

test("banding: dua sisi, status tekstual, harga tidak tercampur", () => {
  const result = compareSheets(
    { id: "R1", name: "Struktur", rows: [{ id: "a1", name: "Beton", type: "item", unit: "m3", ahsp: "", volume: 2, price: 100, total: 200 }] },
    { id: "R2", name: "Arsitektur", rows: [{ id: "b1", name: "Beton", type: "item", unit: "m3", ahsp: "", volume: 3, price: 100, total: 300 }] },
  );
  const h = html(
    <MultiCompare sheets={[{ id: "R1", name: "Struktur" }, { id: "R2", name: "Arsitektur" }]} a="R1" b="R2" onA={() => {}} onB={() => {}} onSwap={() => {}} result={result} />,
  );
  assert.match(h, /data-testid="multi-compare-sum-a"/);
  assert.match(h, /data-testid="multi-compare-sum-b"/);
  assert.match(h, /Berbeda/);
  assert.match(h, /jumlah baris/);
  assert.match(h, /Selisih: Rp 100/);
  const belum = html(<MultiCompare sheets={[]} a="" b="" onA={() => {}} onB={() => {}} onSwap={() => {}} result={null} />);
  assert.match(belum, /Pilih dua RAB/);
});

test("kontrol komponen: hanya isi yang dibuka dipasang", () => {
  const tools = [
    { id: "harga", label: "Harga", hint: "Harga bersama", testId: "multi-tool-harga" },
    { id: "rekap", label: "Rekap", hint: "Rekap", testId: "multi-tool-rekap" },
  ];
  const tertutup = html(<MultiTools tools={tools} openId={null} onOpen={() => {}} />);
  assert.doesNotMatch(tertutup, /multi-tool-body/);
  const terbuka = html(
    <MultiTools tools={tools} openId="harga" onOpen={() => {}}>
      <div>isi harga</div>
    </MultiTools>,
  );
  assert.match(terbuka, /data-testid="multi-tool-body-harga"/);
  assert.match(terbuka, /isi harga/);
  assert.match(terbuka, /aria-pressed="true"/);
});

test("aktivasi, masalah, kaki, chip, kunci", () => {
  const en = html(<MultiEnable name="RAB Induk" onName={() => {}} onEnable={() => {}} error="Nama wajib" busy={false} />);
  assert.match(en, /data-testid="multi-enable"/);
  assert.match(en, /role="alert"/);
  assert.match(en, /Nama wajib/);
  assert.match(en, /data-testid="multi-enable-go"/);
  assert.equal(html(<MultiIssues messages={[]} />), "");
  const iss = html(<MultiIssues messages={Array.from({ length: 25 }, (_, i) => `Masalah ${i + 1}`)} onClose={() => {}} />);
  assert.match(iss, /Masalah 1</);
  assert.doesNotMatch(iss, /Masalah 21</);
  assert.match(iss, /\+5 lagi/);
  const foot = html(<MultiFoot nSheets={3} nNodes={9} />);
  assert.match(foot, /9 node · 3 RAB/);
  const chip = html(<MultiSheetChip kind="gedung" name="Asrama" area="1801" nItems={7} locked />);
  assert.match(chip, /Asrama/);
  assert.match(chip, /1801/);
  const lock = html(<MultiLockButton locked inherited={false} onToggle={() => {}} />);
  assert.match(lock, /Buka kunci/);
  const unlock = html(<MultiLockButton locked={false} inherited={false} onToggle={() => {}} />);
  assert.match(unlock, / Kunci<\/button>/);
});
