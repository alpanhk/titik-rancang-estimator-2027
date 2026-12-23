// Uji A9 (P9) — tampilan murni panel: ringkasan final, kelompok masalah, riwayat audit,
// jejak relasi, rekonsiliasi detail/RAB, rekap satuan dan kompatibilitas.
// Tanpa store/DOM: dirender dengan react-dom/server.
// Jalankan dari app/next: node tests/volumeP9/run.mjs tests/volumeP9/4-panel.test.tsx
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AuditHistoryView,
  CompatReportView,
  DetailVsRabView,
  IssueGroupList,
  RekapUnitView,
  TraceChainView,
  ValidationSummaryView,
} from "@/panels/volumeP9";
import { groupIssues, type FinalValidation, type VolumeAuditEntry } from "@/domain/volumeP9";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

const validation = (extra: Partial<FinalValidation> = {}): FinalValidation => ({
  errors: [],
  warnings: [],
  blocked: false,
  reasons: [],
  ...extra,
});

test("ringkasan: aman vs ditahan + alasan eksplisit", () => {
  const aman = html(<ValidationSummaryView validation={validation()} />);
  assert.match(aman, /data-blocked="false"/);
  assert.match(aman, /Final aman/);
  assert.doesNotMatch(aman, /vol-p9-reasons/);

  const ditahan = html(
    <ValidationSummaryView
      validation={validation({
        blocked: true,
        warnings: [{ sev: "warn", code: "VOL-REF-TARGET", msg: "target hilang" }],
        reasons: ["1 referensi putus/target hilang"],
      })}
    />,
  );
  assert.match(ditahan, /data-blocked="true"/);
  assert.match(ditahan, /Final ditahan/);
  assert.match(ditahan, /1 referensi putus\/target hilang/);
  assert.match(ditahan, /draf tetap boleh disimpan/);
});

test("kelompok masalah: kategori, kode, lokasi, drilldown, batas render; bersih saat kosong", () => {
  const groups = groupIssues([
    { sev: "warn", code: "VOL-REF-TARGET", msg: "Target hilang", sheetId: "SHT-1", itemId: "WI-1", rowId: "VR-1" },
    { sev: "warn", code: "VOL-CELL", msg: "Nilai kedaluwarsa pada sel X", itemId: "WI-2" },
  ]);
  const opened: string[] = [];
  const h = html(<IssueGroupList groups={groups} onOpenItem={(id) => opened.push(id)} />);
  assert.match(h, /data-testid="vol-p9-issues"/);
  assert.match(h, /data-category="referensi"/);
  assert.match(h, /data-category="kedaluwarsa"/);
  assert.match(h, /VOL-REF-TARGET/);
  assert.match(h, /SHT-1 \/ WI-1 \/ VR-1/);
  assert.equal((h.match(/data-testid="vol-p9-open-item"/g) ?? []).length, 2);
  assert.deepEqual(opened, [], "callback hanya saat diklik, bukan saat render");

  const batas = html(<IssueGroupList groups={groups} limit={1} />);
  assert.equal((batas.match(/data-testid="vol-p9-group"/g) ?? []).length, 2);

  const bersih = html(<IssueGroupList groups={[]} />);
  assert.match(bersih, /data-testid="vol-p9-issues-clean"/);
});

test("riwayat audit: sebelum/sesudah/selisih; tidak diketahui ditampilkan — bukan 0", () => {
  const entries: VolumeAuditEntry[] = [
    { id: "a", at: 1000, label: "Ubah volume", itemId: "WI-1", rowIds: ["VR-1"], before: 10, after: 25.82, delta: 15.82, impact: ["WI-2"] },
    { id: "b", at: 2000, label: "Tanpa angka", rowIds: [], before: Number.NaN, after: Number.NaN, delta: Number.NaN, impact: [] },
  ];
  const h = html(<AuditHistoryView entries={entries} />);
  assert.match(h, /data-testid="vol-p9-audit"/);
  assert.match(h, /data-known="true"/);
  assert.match(h, /25,8200/);
  assert.match(h, /15,8200/);
  assert.match(h, /WI-2/);
  assert.match(h, /data-known="false"/);
  assert.match(h, /Tanpa angka/);
  assert.equal((h.match(/—/g) ?? []).length >= 3, true);
  const kosong = html(<AuditHistoryView entries={[]} />);
  assert.match(kosong, /data-testid="vol-p9-audit-empty"/);
});

test("jejak relasi: urutan rantai dipertahankan; kosong saat tidak ada", () => {
  const labels = { k1: "Dinding", k2: "Plesteran", k3: "Acian" };
  const h = html(<TraceChainView trace={{ sheetId: "SHT-1", itemId: "WI-1", chain: ["k1", "k2", "k3"] }} labels={labels} />);
  assert.match(h, /data-testid="vol-p9-trace"/);
  assert.match(h, /data-sheet-id="SHT-1"/);
  const order = [...h.matchAll(/data-ref-key="(k\d)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["k1", "k2", "k3"]);
  assert.match(h, /Dinding/);
  const kosong = html(<TraceChainView trace={null} labels={{}} />);
  assert.match(kosong, /data-testid="vol-p9-trace-empty"/);
});

test("rekonsiliasi: NaN → —, nol tetap 0; legenda dan baris tidak lengkap ditandai", () => {
  const h = html(
    <DetailVsRabView
      rows={[
        { sheetId: "SHT-1", sheetName: "RAB A", itemId: "WI-1", itemName: "Dinding", unit: "m²", detail: 25.82, rab: 0, delta: 25.82 },
        { sheetId: "SHT-1", sheetName: "RAB A", itemId: "WI-2", itemName: "Kolom", unit: "m³", detail: Number.NaN, rab: 5, delta: Number.NaN },
      ]}
    />,
  );
  assert.match(h, /data-testid="vol-p9-recon"/);
  assert.match(h, /25,8200/);
  assert.match(h, />0,0000</);
  assert.match(h, /data-complete="false"/);
  assert.equal((h.match(/—/g) ?? []).length >= 2, true);
  assert.match(h, /data-testid="vol-p9-recon-legend"/);
  assert.match(h, /BUKAN 0/);
  const kosong = html(<DetailVsRabView rows={[]} />);
  assert.match(kosong, /data-testid="vol-p9-recon-empty"/);
});

test("rekap satuan: baris per satuan, penanda tidak lengkap; kosong", () => {
  const h = html(
    <RekapUnitView
      rows={[
        { unit: "m²", items: 2, incomplete: 0, detail: 39, rab: 39, delta: 0 },
        { unit: "m³", items: 1, incomplete: 1, detail: Number.NaN, rab: Number.NaN, delta: Number.NaN },
      ]}
    />,
  );
  assert.match(h, /data-testid="vol-p9-rekap"/);
  assert.match(h, /data-unit="m²" data-incomplete="0"/);
  assert.match(h, /data-unit="m³" data-incomplete="1"/);
  assert.match(h, /39,0000/);
  assert.match(h, /tanpa satuan|m³/);
  const kosong = html(<RekapUnitView rows={[]} />);
  assert.match(kosong, /data-testid="vol-p9-rekap-empty"/);
});

test("kompatibilitas: skema tampil sebagai atribut dan catatan skema 8", () => {
  const h8 = html(<CompatReportView report={{ schema: 8, multi: false, volumeData: true, issues: [] }} />);
  assert.match(h8, /data-schema="8"/);
  assert.match(h8, /skema 8/);
  assert.match(h8, /tidak dapat dibuka aplikasi O\/lama/);
  const h6 = html(<CompatReportView report={{ schema: 6, multi: false, volumeData: false, issues: [] }} />);
  assert.match(h6, /data-schema="6"/);
  assert.match(h6, /kompatibel dibaca alur lama/);
});
