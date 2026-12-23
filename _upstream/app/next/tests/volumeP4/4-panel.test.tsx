// Uji A4 (P4) — tampilan murni panel: pemilih referensi, daftar masalah, rantai, pratinjau.
// Tanpa store/DOM: dirender dengan react-dom/server.
// Jalankan dari app/next: node tests/volumeP4/run.mjs tests/volumeP4/4-panel.test.tsx
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { VolumeIssue } from "@/domain/volumeP1";
import type { RefCandidate } from "@/domain/volumeP4";
import { RefChainView, RefIssueList, RefPickerView, RefPreviewView, filterRefCandidates } from "@/panels/volumeP4";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

const candidates: RefCandidate[] = [
  { key: "S", id: "SHT-1", kind: "sheet", sheetId: "SHT-1", sheetName: "Gedung A", name: "Gedung A" },
  { key: "I", id: "WI-1", kind: "item", sheetId: "SHT-1", sheetName: "Gedung A", itemId: "WI-1", itemName: "Dinding", name: "Dinding", unit: "m²" },
  { key: "R", id: "VR-1", kind: "row", sheetId: "SHT-1", sheetName: "Gedung A", itemId: "WI-1", itemName: "Dinding", name: "Dinding bersih", unit: "m²" },
  { key: "F", id: "VR-2", kind: "row", sheetId: "SHT-2", sheetName: "Gedung B", itemId: "WI-9", itemName: "Plesteran", name: "Plesteran 2 sisi", unit: "m²" },
];

test("filter kandidat: pencarian nama/ID/sheet/pekerjaan dan batas render", () => {
  assert.equal(filterRefCandidates(candidates, "").length, 4);
  assert.deepEqual(filterRefCandidates(candidates, "dinding").map((c) => c.id), ["WI-1", "VR-1"]);
  assert.deepEqual(filterRefCandidates(candidates, "sht-2").map((c) => c.id), ["VR-2"]);
  assert.deepEqual(filterRefCandidates(candidates, "gedung a").map((c) => c.id), ["SHT-1", "WI-1", "VR-1"]);
  assert.equal(filterRefCandidates(candidates, "", 2).length, 2);
  assert.equal(filterRefCandidates(candidates, "tidak-ada").length, 0);
});

test("picker: input pencarian, kandidat, penanda dipakai, keadaan kosong", () => {
  const h = html(<RefPickerView candidates={candidates} query="" onQuery={() => {}} onPick={() => {}} current={["VR-1"]} />);
  assert.match(h, /data-testid="vol-ref-picker"/);
  assert.match(h, /data-testid="vol-ref-search"/);
  assert.equal((h.match(/data-testid="vol-ref-candidate"/g) ?? []).length, 4);
  assert.match(h, /data-ref-id="VR-1" data-current="true" aria-pressed="true"/);
  assert.match(h, /data-ref-id="WI-1" data-current="false" aria-pressed="false"/);
  assert.match(h, /dipakai/);
  const kosong = html(<RefPickerView candidates={candidates} query="zzz" onQuery={() => {}} onPick={() => {}} current={[]} />);
  assert.match(kosong, /data-testid="vol-ref-empty"/);
  assert.doesNotMatch(kosong, /data-testid="vol-ref-candidate"/);
  const batas = html(<RefPickerView candidates={candidates} query="" onQuery={() => {}} onPick={() => {}} current={[]} limit={2} />);
  assert.equal((batas.match(/data-testid="vol-ref-candidate"/g) ?? []).length, 2);
});

const issues: VolumeIssue[] = [
  { code: "VOL-REF-TARGET", sev: "warn", msg: "Target hilang", sheetId: "SHT-1", rowId: "VR-1" },
  { code: "VOL-REF-CYCLE", sev: "warn", msg: "Siklus", sheetId: "SHT-1", rowId: "VR-2" },
];

test("daftar masalah: kode dan tingkat tampil; bersih tanpa masalah", () => {
  const h = html(<RefIssueList issues={issues} />);
  assert.match(h, /data-testid="vol-ref-issues"/);
  assert.match(h, /data-code="VOL-REF-TARGET" data-sev="warn"|data-sev="warn" data-code="VOL-REF-TARGET"/);
  assert.match(h, /Siklus/);
  const bersih = html(<RefIssueList issues={[]} />);
  assert.match(bersih, /data-testid="vol-ref-issues-clean"/);
});

test("rantai: urutan node, label, nilai; NaN ditandai", () => {
  const h = html(
    <RefChainView chain={["k1", "k2", "k3"]} labels={{ k1: "Acian", k2: "Plesteran", k3: "Dinding" }} value={51.64} />,
  );
  assert.match(h, /data-testid="vol-ref-chain"/);
  const order = [...h.matchAll(/data-ref-key="(k\d)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["k1", "k2", "k3"]);
  assert.match(h, /Acian/);
  assert.match(h, /51,64/);
  const nan = html(<RefChainView chain={[]} labels={() => "x"} value={Number.NaN} />);
  assert.match(nan, /data-testid="vol-ref-value">—</);
  assert.match(nan, /Tidak ada referensi/);
});

test("pratinjau: tabel sebelum/sesudah/selisih dan keadaan kosong", () => {
  const h = html(<RefPreviewView rows={[{ rowId: "VR-USE", before: 70, after: 3, delta: -67 }]} />);
  assert.match(h, /data-testid="vol-ref-preview"/);
  assert.match(h, /VR-USE/);
  assert.match(h, /70,0000/);
  assert.match(h, /3,0000/);
  assert.match(h, /data-delta="-67"/);
  assert.match(h, /-67,0000/);
  const kosong = html(<RefPreviewView rows={[]} />);
  assert.match(kosong, /data-testid="vol-ref-preview-empty"/);
});
