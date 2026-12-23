"use client";
// MULTI-KENDALI (O7) — jadwal, bobot, progres, RAP/biaya, kurva S aktual/rencana
// lintas lokasi/gedung/RAB. Kontrak UI O2: satu props {p: Project}; state lokal
// diurus di sini. Panel READ-ONLY terhadap data proyek (baca-saja + eksplorasi):
// tidak ada mutasi yang ditulis dari sini, sehingga tidak ada jalur tulis sheet
// nonaktif yang melewati mutateMulti A1.
//
// Sumber angka:
// - pohon/sheet: listSheets() A1 (lewat multiO7)
// - rekap bobot per sheet: sheetRekapO() A4 (lewat multiO7 default)
// - jadwal/progres/RAP: compute()/activities()/effectiveProgressMap() yang sama
//   dengan panel Pengendalian Biaya.
import { useMemo, useState } from "react";
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, ListTree, X } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { fmtDate } from "@/domain/integration";
import { detailO, kendaliO, resolveScheduleScope, type O7Detail, type O7Kendali, type O7Point, type O7SheetKendali } from "@/domain/multiO7";
import { sheetsRekapO } from "@/domain/rekapO";
import type { Project } from "@/domain/types";
import { useUi } from "@/state/ui";
import { ScheduleScopeSelect, SCHEDULE_SCOPE_DEFAULT, SCHEDULE_SCOPE_KEY } from "./scheduleScope";

const tgl = (iso: string | null | undefined): string => (iso ? fmtDate(new Date(`${iso}T00:00:00`)) : "—");
const pct = (v: number | null | undefined, d = 1): string => (v === null || v === undefined || !isFinite(v) ? "—" : `${fmt(v, d)}%`);
const uang = (v: number | null | undefined): string => (v === null || v === undefined || !isFinite(v) ? "—" : `Rp ${rp(v)}`);
const indeks = (v: number | null | undefined): string => (v === null || v === undefined || !isFinite(v) ? "—" : fmt(v, 2));

interface Series {
  key: string;
  label: string;
  color: string;
  value: (pt: O7Point) => number;
  step?: boolean;
}

/**
 * Grafik garis SVG sederhana (tanpa pustaka luar). Bila titik > 300, grafik
 * DISAMPEL untuk keterbacaan; KPI dan tabel tetap memakai seluruh titik.
 */
function Kurva({ title, points, week, series, max, testId, format }: {
  title: string;
  points: O7Point[];
  week: number;
  series: Series[];
  max?: number;
  testId: string;
  format: (v: number) => string;
}) {
  const W = 720;
  const H = 200;
  const L = 72;
  const R = 12;
  const T = 18;
  const B = 22;
  const iw = W - L - R;
  const ih = H - T - B;
  const n = points.length;
  const sampled = n > 300;
  const keep = useMemo(() => {
    if (!sampled) return points.map((_, i) => i);
    const step = Math.ceil(n / 300);
    const out: number[] = [];
    for (let i = 0; i < n; i += step) out.push(i);
    if (out[out.length - 1] !== n - 1) out.push(n - 1);
    if (!out.includes(week)) out.push(week);
    return [...new Set(out)].sort((a, b) => a - b);
  }, [points, n, sampled, week]);
  const rawMax = Math.max(0, ...series.flatMap((s) => points.map((pt) => s.value(pt))));
  const yMax = max ?? (rawMax > 0 ? rawMax : 1);
  const x = (i: number) => (n <= 1 ? L : L + (i / (n - 1)) * iw);
  const y = (v: number) => T + ih - Math.max(0, Math.min(1, v / yMax)) * ih;
  const dOf = (s: Series): string => {
    if (!keep.length) return "";
    let d = "";
    keep.forEach((idx, j) => {
      const px = x(idx);
      const py = y(s.value(points[idx]));
      if (j === 0) d += `M ${px.toFixed(1)} ${py.toFixed(1)}`;
      else if (s.step) d += ` H ${px.toFixed(1)} V ${py.toFixed(1)}`;
      else d += ` L ${px.toFixed(1)} ${py.toFixed(1)}`;
    });
    return d;
  };
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const selected = points[week];
  return (
    <div data-testid={testId} role="img" aria-label={`${title}: ${series.map((s) => s.label).join(", ")}`} style={{ minWidth: 0 }}>
      <div className="sub-h" style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <b>{title}</b>
        {series.map((s) => (
          <span key={s.key} className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <i style={{ width: 9, height: 3, background: s.color, display: "inline-block" }} /> {s.label}
          </span>
        ))}
        {sampled && <span className="muted small">· grafik disampel (KPI & tabel memakai semua titik)</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height="auto" style={{ display: "block", background: "#fff" }}>
        {ticks.map((f) => (
          <g key={f}>
            <line x1={L} x2={W - R} y1={y(yMax * f)} y2={y(yMax * f)} stroke="#e3e7ee" strokeWidth={1} />
            <text x={L - 6} y={y(yMax * f) + 3} textAnchor="end" fontSize={9} fill="#667">
              {format(yMax * f)}
            </text>
          </g>
        ))}
        {selected && <line x1={x(week)} x2={x(week)} y1={T} y2={T + ih} stroke="#b23b3b" strokeDasharray="3 3" strokeWidth={1} />}
        {series.map((s) => (
          <path key={s.key} d={dOf(s)} fill="none" stroke={s.color} strokeWidth={1.6} />
        ))}
        <line x1={L} x2={W - R} y1={T + ih} y2={T + ih} stroke="#b7c0cc" strokeWidth={1} />
        {points.length > 0 && (
          <>
            <text x={L} y={H - 6} fontSize={9} fill="#667">{tgl(points[0].startDate)}</text>
            {selected && <text x={x(week)} y={H - 6} fontSize={9} fill="#b23b3b" textAnchor="middle">{tgl(selected.startDate)}</text>}
            <text x={W - R} y={H - 6} fontSize={9} fill="#667" textAnchor="end">{tgl(points[n - 1].startDate)}</text>
          </>
        )}
      </svg>
    </div>
  );
}

function IssueList({ issues, sheetName }: { issues: O7Kendali["issues"]; sheetName: (id?: string) => string }) {
  const shown = issues.slice(0, 60);
  return (
    <div data-testid="multi-kendali-masalah">
      {shown.map((i, idx) => (
        <div key={`${i.code}-${i.sheetId ?? ""}-${idx}`} className={cls("small", i.level === "error" ? "bad" : "muted")} style={{ display: "flex", gap: 6, alignItems: "baseline" }}>
          <span className={cls("chip", i.level === "error" ? "err" : i.level === "warn" ? "warn" : "")}>{i.level}</span>
          <span>
            <span className="code muted">{i.code}</span> {i.sheetId ? <b>{sheetName(i.sheetId)}</b> : null} {i.message}
          </span>
        </div>
      ))}
      {issues.length > shown.length && <div className="muted small">… dan {issues.length - shown.length} masalah lain.</div>}
    </div>
  );
}

/**
 * Panel kendali Multi-RAB. Menerima satu proyek aktif (bidang root = sheet aktif);
 * sheet nonaktif dibaca dari multiRab.sheets. Tidak mengubah data proyek.
 */
export function MultiKendali({ p }: { p: Project }) {
  const [week, setWeek] = useState<number | null>(null);
  const [cari, setCari] = useState("");
  const [hanyaMasalah, setHanyaMasalah] = useState(false);
  const [tampilSemua, setTampilSemua] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailLimit, setDetailLimit] = useState(120);
  // Cakupan Kurva S memakai setelan UI yang SAMA dengan Dokumen 29 dan ekspornya
  // (SCHEDULE_SCOPE_KEY), sehingga pilihan eksplisit berlaku di ketiganya.
  // Bawaan = seluruh proyek agar tampilan gabungan lama dipertahankan; sama
  // dengan bawaan Dokumen 29 dan perintah ekspor (satu kunci, satu arti).
  const [scope, setScope] = useUi<string>(SCHEDULE_SCOPE_KEY, SCHEDULE_SCOPE_DEFAULT);
  const resolved = useMemo(() => resolveScheduleScope(p, scope), [p, scope]);
  const rootId = resolved.rootId;
  const onlyActive = resolved.onlyActive === true;
  const scopeError = resolved.error;
  const k = useMemo<O7Kendali | null>(
    () => (scopeError ? null : kendaliO(p, {
      ...(rootId !== undefined ? { rootId } : {}),
      ...(onlyActive ? { onlyActive } : {}),
      ...(week === null ? {} : { week }),
    })),
    [p, week, rootId, onlyActive, scopeError],
  );
  const sheetMap = useMemo(() => new Map((k?.sheets ?? []).map((s) => [s.id, s])), [k]);
  // Rekap A4 yang sudah ada dipakai sebagai jalur kedua: cakupan sama, dedupe objek sama.
  const rekapLingkup = useMemo(
    () => sheetsRekapO(p, rootId, onlyActive ? { onlyActive: true } : {}),
    [p, rootId, onlyActive],
  );
  const sheetName = (id?: string) => (id ? sheetMap.get(id)?.name ?? id : "");
  const detail = useMemo<O7Detail | null>(
    () => (detailId && k && k.sheets.some((s) => s.id === detailId) ? detailO(p, detailId, k.week) : null),
    [p, detailId, k],
  );

  // Cakupan tidak sah: tahan dengan alasan, jangan diam-diam memakai seluruh proyek.
  if (!k) {
    return (
      <div className="pan multi-kendali" data-testid="multi-kendali">
        <div className="pan-body pad" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="doc-h">
            <b>KENDALI MULTI-RAB</b>
            <span>{p.info.name}</span>
          </div>
          <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            Cakupan Kurva S
            <ScheduleScopeSelect p={p} value={scope} onChange={setScope} testId="multi-kendali-cakupan-pilih" />
          </label>
          <div className="notice bad" role="alert" data-testid="multi-kendali-cakupan-error">{scopeError}</div>
        </div>
      </div>
    );
  }
  const galat = k.issues.filter((i) => i.level === "error").length;
  const peringatan = k.issues.filter((i) => i.level === "warn").length;
  const terfilter = k.sheets.filter((s) => {
    if (hanyaMasalah && !s.issues.length) return false;
    const q = cari.trim().toLowerCase();
    return !q || s.path.toLowerCase().includes(q) || s.area.includes(q);
  });
  const batas = tampilSemua ? terfilter.length : 80;
  const daftar = terfilter.slice(0, batas);
  const t = k.totals;
  const coverageTotals = k.coverage.reduce((acc, c) => ({
    budget: acc.budget + c.budget, scheduled: acc.scheduled + c.scheduled,
    unscheduled: acc.unscheduled + c.unscheduled, count: acc.count + c.unscheduledItems.length,
    contract: acc.contract + c.contract, scheduledContract: acc.scheduledContract + c.scheduledContract,
    unscheduledContract: acc.unscheduledContract + c.unscheduledContract,
  }), { budget: 0, scheduled: 0, unscheduled: 0, count: 0, contract: 0, scheduledContract: 0, unscheduledContract: 0 });
  const near = (a: number, b: number): boolean =>
    Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 0.01 + 1e-12 * Math.max(Math.abs(a), Math.abs(b));
  const coverageBySheet = new Map(k.coverage.map((c) => [c.sheetId, c]));
  const activeSheet = k.sheets.find((s) => s.active) ?? null;
  const anggotaLain = k.sheets.filter((s) => !s.active);
  const selisihStatus = t.dasar - coverageTotals.contract;
  const selisihJadwal = t.dasar - coverageTotals.scheduledContract;
  const sisaJadwal = selisihJadwal - coverageTotals.unscheduledContract;
  const terjelaskan = near(selisihStatus, 0) && near(selisihJadwal, coverageTotals.unscheduledContract);
  const bobotTotal = k.sheets.reduce((s, x) => s + x.weight, 0);
  const rekapSelisih = t.dasar - rekapLingkup.dasar;
  const rekapSelisihPpn = t.ppn - rekapLingkup.ppn;
  const rekapSelisihTotal = t.total - rekapLingkup.total;
  const rekapKoreksi = rekapLingkup.bulat - rekapLingkup.total;
  const cakupanBeda = (s: O7SheetKendali): string | null => {
    const cov = coverageBySheet.get(s.id);
    return cov && !near(cov.contract, s.dasar)
      ? `Cakupan item ${rp(cov.contract)} ≠ status RAB ${rp(s.dasar)}; periksa dokumen/rekap sheet ini`
      : null;
  };
  const sheetDetail = detailId ? sheetMap.get(detailId) : undefined;

  const geser = (d: number) => setWeek(Math.max(0, Math.min(k.horizon, k.week + d)));

  return (
    <div className="pan multi-kendali" data-testid="multi-kendali">
      <div className="pan-body pad" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="doc-h">
          <b>KENDALI MULTI-RAB</b>
          <span>
            {p.info.name} · {k.sheets.length} RAB · {t.included} masuk garis waktu
            {t.excluded > 0 ? ` · ${t.excluded} dikecualikan` : ""} · {p.info.lokasi || "lokasi belum diisi"}
          </span>
        </div>

        {/* Cakupan Kurva S: setelan yang sama dengan Dokumen 29 dan ekspornya */}
        {p.multiRab && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }} data-testid="multi-kendali-cakupan">
            <ListTree size={13} />
            <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              Cakupan Kurva S
              <ScheduleScopeSelect p={p} value={scope} onChange={setScope} testId="multi-kendali-cakupan-pilih" />
            </label>
            <span className="muted small">{resolved.label}</span>
          </div>
        )}

        {/* Pemilih minggu global + navigasi */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }} data-testid="multi-kendali-minggu">
          <CalendarDays size={13} />
          <button className="btn sm" type="button" onClick={() => geser(-1)} disabled={k.week <= 0} aria-label="Minggu sebelumnya">
            <ChevronLeft size={12} />
          </button>
          <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            Minggu
            <input
              className="ni num"
              type="number"
              min={1}
              max={k.horizon + 1}
              value={k.week + 1}
              aria-label="Minggu laporan global (1-based)"
              style={{ width: 72 }}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (isFinite(v)) setWeek(Math.max(0, Math.min(k.horizon, Math.floor(v) - 1)));
              }}
            />
            <span className="muted">/ {k.horizon + 1}</span>
          </label>
          <button className="btn sm" type="button" onClick={() => geser(1)} disabled={k.week >= k.horizon} aria-label="Minggu berikutnya">
            <ChevronRight size={12} />
          </button>
          <button className="btn sm" type="button" onClick={() => setWeek(k.defaultWeek)} title="Kembali ke minggu laporan terakhir sheet">
            Minggu laporan
          </button>
          <span className="muted small" data-testid="multi-kendali-tanggal">
            {k.weekStart ? `${tgl(k.weekStart)} – ${tgl(k.weekEnd)}` : "tanggal tidak tersedia"} · anchor {tgl(k.anchorDate)}
          </span>
        </div>

        {galat + peringatan > 0 && (
          <div className={cls("notice", galat > 0 ? "bad" : undefined)} role="status" data-testid="multi-kendali-ringkas-masalah">
            <AlertTriangle size={13} /> {galat} galat · {peringatan} peringatan. Angka tetap ditampilkan apa adanya; kekosongan tidak diisi nol.
          </div>
        )}

        {/* KPI agregat */}
        <div className="kpi-grid" data-testid="multi-kendali-kpi">
          {([
            ["Bobot RAB (dasar)", uang(t.dasar)],
            ["PPN", uang(t.ppn)],
            ["Total (sebelum bulat)", uang(t.total)],
            ["RAP", uang(t.rap)],
            ["Rencana", pct(t.planPct)],
            ["Progres", pct(t.progressPct)],
            ["PV", uang(t.pv)],
            ["EV", uang(t.ev)],
            ["AC", uang(t.ac)],
            ["CPI", indeks(t.cpi)],
            ["SPI", indeks(t.spi)],
            ["CV (EV−AC)", uang(t.cv)],
            ["SV (EV−PV)", uang(t.sv)],
          ] as [string, string][]).map(([label, value]) => (
            <div key={label}>
              <span>{label}</span>
              <b>{value}</b>
            </div>
          ))}
        </div>

        {/* Lingkup eksplisit: RAB aktif vs gabungan, masing-masing dihitung sekali */}
        <div className="muted small" data-testid="multi-kendali-lingkup">
          Lingkup <b>{resolved.label}</b>: {k.sheets.length} RAB, masing-masing dihitung sekali
          (jumlah bobot {pct(bobotTotal * 100)}). RAB aktif: {activeSheet ? <b>{activeSheet.path}</b> : "tidak termasuk cakupan ini"}
          {activeSheet ? ` = ${uang(activeSheet.dasar)}` : ""}. Gabungan {uang(t.dasar)}
          {activeSheet && anggotaLain.length
            ? `; selisih terhadap RAB aktif = ${uang(t.dasar - activeSheet.dasar)} dari ${anggotaLain.length} RAB lain.`
            : activeSheet ? "; hanya RAB aktif." : `; ${anggotaLain.length} RAB lain.`}
        </div>
        {rekapLingkup.members.length > 0 && (
          <details data-testid="multi-kendali-anggota">
            <summary className="muted small">
              RAB penyusun lingkup ({rekapLingkup.sheets}) — masing-masing dihitung sekali
              {rekapLingkup.duplicates.length ? ` · ${rekapLingkup.duplicates.length} node duplikat dilewati` : ""}
            </summary>
            <ul className="muted small" style={{ margin: "4px 0 0 18px" }}>
              {rekapLingkup.members.map((m) => (
                <li key={m.nodeId}>
                  {m.active ? <b>{m.path}</b> : m.path} · {m.status} · A {uang(m.dasar)} · total {uang(m.total)}
                  {m.active ? " · aktif" : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
        {rekapLingkup.duplicates.length > 0 && (
          <div className="notice bad" role="alert" data-testid="multi-kendali-duplikat">
            {rekapLingkup.duplicates.length} node memakai objek proyek yang sama dan dilewati agar tidak dihitung dua kali: {rekapLingkup.duplicates.slice(0, 6).map((d) => `${d.nodeId} (sama dengan ${d.keptNodeId})`).join(", ")}{rekapLingkup.duplicates.length > 6 ? " …" : ""}.
          </div>
        )}

        {/* Rekonsiliasi status RAB (A/PPN/total) dengan cakupan jadwal (nilai langsung & kontrak) */}
        <details open={!near(selisihJadwal, 0)} data-testid="multi-kendali-rekonsiliasi">
          <summary>Rekonsiliasi RAB status ↔ cakupan jadwal: status A {uang(t.dasar)} vs jadwal {uang(coverageTotals.scheduledContract)} · selisih {uang(selisihJadwal)}</summary>
          <div className="muted small" style={{ margin: "4px 0" }}>
            Basis nilai RAB sebelum PPN. PPN, total akhir, dan pembulatan status ditampilkan terpisah dan bukan bagian dari nilai jadwal.
          </div>
          <table className="tbl">
            <thead><tr><th>Dasar angka</th><th className="num">Nilai (Rp)</th><th>Catatan</th></tr></thead>
            <tbody>
              <tr><td>Status RAB A (gabungan lingkup)</td><td className="num">{rp(t.dasar)}</td><td>{k.sheets.length} RAB</td></tr>
              <tr><td>Jadwal: nilai item tercakup</td><td className="num">{rp(coverageTotals.scheduledContract)}</td><td>{coverageTotals.count} item belum terjadwal</td></tr>
              <tr className={cls("grand", !near(selisihJadwal, 0) && "bad")}><td>Selisih status A − jadwal</td><td className="num">{rp(selisihJadwal)}</td><td>{near(selisihJadwal, 0) ? "setara" : terjelaskan ? "dijelaskan item belum terjadwal" : "tidak sepenuhnya dijelaskan"}</td></tr>
              <tr><td>Sisa setelah item belum terjadwal</td><td className="num">{rp(sisaJadwal)}</td><td>{terjelaskan ? "dijelaskan item belum tercakup" : near(sisaJadwal, 0) ? "0, tetapi ada selisih status/baris lain; lihat peringatan" : "belum dijelaskan; periksa dokumen berbeda, kegiatan ganda, atau baris tak terpetakan"}</td></tr>
              <tr><td>Item belum tercakup jadwal</td><td className="num">{rp(coverageTotals.unscheduledContract)}</td><td>biaya langsung {rp(coverageTotals.unscheduled)}</td></tr>
              <tr><td>Status PPN</td><td className="num">{rp(t.ppn)}</td><td>tarif mengikuti tiap RAB; di luar nilai jadwal</td></tr>
              <tr><td>Status total sebelum pembulatan</td><td className="num">{rp(t.total)}</td><td>A + PPN</td></tr>
              <tr><td>Status setelah pembulatan (rekap A4)</td><td className="num">{rp(rekapLingkup.bulat)}</td><td>koreksi {rp(rekapKoreksi)}</td></tr>
              <tr><td>RAP seluruh item</td><td className="num">{rp(coverageTotals.budget)}</td><td>markup status {rp(t.dasar - coverageTotals.budget)}</td></tr>
              <tr><td>Biaya langsung kegiatan</td><td className="num">{rp(coverageTotals.scheduled)}</td><td>KPI RAP Kendali {rp(t.rap)}</td></tr>
            </tbody>
          </table>
          {!near(selisihStatus, 0) && (
            <div className="notice bad" role="alert">Ringkasan status A {rp(t.dasar)} berbeda dari penjumlahan item {rp(coverageTotals.contract)}; selisih {rp(selisihStatus)}. Pastikan angka status dan baris RAB berasal dari dokumen yang sama.</div>
          )}
          {!near(selisihJadwal, 0) && (
            <div className={cls("notice", terjelaskan ? undefined : "bad")} role="status">
              Selisih {rp(selisihJadwal)}: {terjelaskan
                ? `seluruhnya nilai item yang belum tercakup jadwal (${rp(coverageTotals.unscheduledContract)}); cakupan jadwal belum penuh, bukan angka hilang.`
                : `hanya ${rp(coverageTotals.unscheduledContract)} yang dapat dijelaskan item belum terjadwal; sisa ${rp(selisihJadwal - coverageTotals.unscheduledContract)} perlu diperiksa (dokumen berbeda, kegiatan ganda, atau baris tak terpetakan).`}
            </div>
          )}
          {!near(t.rap, coverageTotals.scheduled) && (
            <div className="notice bad" role="alert">KPI RAP Kendali {rp(t.rap)} berbeda dari biaya langsung item tercakup {rp(coverageTotals.scheduled)}; selisih {rp(t.rap - coverageTotals.scheduled)}. Periksa kegiatan bertingkat/ganda yang dihitung lebih dari sekali pada kurva, atau RAB tanpa kegiatan yang memakai RAP penuh.</div>
          )}
          {!near(rekapSelisih, 0) && (
            <div className="notice bad" role="alert">Dua jalur rekap berbeda: Kendali A {rp(t.dasar)} vs rekap A4 {rp(rekapLingkup.dasar)}; selisih {rp(rekapSelisih)}. Periksa pemilihan dokumen/sheet sebelum memakai angka gabungan.</div>
          )}
          {!near(rekapSelisihPpn, 0) && (
            <div className="notice bad" role="alert">PPN berbeda: Kendali {rp(t.ppn)} vs rekap A4 {rp(rekapLingkup.ppn)}; selisih {rp(rekapSelisihPpn)}. Periksa tarif/DPP tiap sheet.</div>
          )}
          {!near(rekapSelisihTotal, 0) && (
            <div className="notice bad" role="alert">Total sebelum pembulatan berbeda: Kendali {rp(t.total)} vs rekap A4 {rp(rekapLingkup.total)}; selisih {rp(rekapSelisihTotal)}.</div>
          )}
          {rekapLingkup.sheets !== k.sheets.length && (
            <div className="notice bad" role="alert">Jumlah RAB berbeda: Kendali {k.sheets.length} vs rekap A4 {rekapLingkup.sheets}. Satu jalur mungkin melewatkan atau menggandakan sheet.</div>
          )}
          {k.coverage.length !== k.sheets.length && <div className="notice bad" role="alert">Sebagian RAB gagal dihitung; jumlah cakupan belum lengkap.</div>}
        </details>

        <details open={k.coverage.some((c) => c.unscheduledItems.length > 0)}>
          <summary>Cakupan jadwal (biaya langsung): {coverageTotals.count} pekerjaan belum terjadwal</summary>
          <p>Anggaran {uang(coverageTotals.budget)} · terjadwal {uang(coverageTotals.scheduled)} · belum terjadwal {uang(coverageTotals.unscheduled)} · cakupan {coverageTotals.budget > 0 ? pct(coverageTotals.scheduled / coverageTotals.budget * 100) : "—"}</p>
          {k.coverage.length !== k.sheets.length && <p role="alert">Sebagian RAB gagal dihitung; jumlah cakupan belum lengkap.</p>}
          {k.coverage.map((c) => <div key={c.sheetId}>
            <b>{c.path}</b>: anggaran {uang(c.budget)} · terjadwal {uang(c.scheduled)} · belum terjadwal {uang(c.unscheduled)} · cakupan {c.budget > 0 ? pct(c.scheduled / c.budget * 100) : "—"}
            {c.unscheduledItems.length > 0 && <ul>{c.unscheduledItems.slice(0, 50).map((item) => <li key={item.itemId}>{item.name} — {uang(item.amount)} ({item.reason})</li>)}</ul>}
            {c.unscheduledItems.length > 50 && (
              <details>
                <summary>Menampilkan 50 dari {c.unscheduledItems.length} pekerjaan belum terjadwal</summary>
                <ul>{c.unscheduledItems.slice(50).map((item) => <li key={item.itemId}>{item.name} — {uang(item.amount)} ({item.reason})</li>)}</ul>
              </details>
            )}
          </div>)}
        </details>
        {/* Grafik kurva S: progres dan biaya */}
        {k.points.length > 0 && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 10 }}>
            <Kurva
              title="Kurva S bobot (%)"
              testId="multi-kendali-kurva-progres"
              points={k.points}
              week={k.week}
              max={100}
              format={(v) => `${fmt(v, 0)}%`}
              series={[
                { key: "plan", label: "Rencana", color: "#5b8fd6", value: (pt) => pt.planPct },
                { key: "actual", label: "Progres", color: "#1d7a46", value: (pt) => pt.progressPct, step: true },
              ]}
            />
            <Kurva
              title="Kurva S biaya (Rp kumulatif)"
              testId="multi-kendali-kurva-biaya"
              points={k.points}
              week={k.week}
              format={(v) => `${fmt(v / 1000, 0)} rb`}
              series={[
                { key: "planCost", label: "Rencana (PV)", color: "#5b8fd6", value: (pt) => pt.planCost },
                { key: "earned", label: "Hasil (EV)", color: "#1d7a46", value: (pt) => pt.earnedCost, step: true },
                { key: "actual", label: "Aktual (AC)", color: "#b23b3b", value: (pt) => pt.actualCost, step: true },
              ]}
            />
          </div>
        )}

        {/* Tabel sheet */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <ListTree size={13} />
          <b className="sub-h" style={{ margin: 0 }}>Sheet ({terfilter.length}{terfilter.length !== k.sheets.length ? ` dari ${k.sheets.length}` : ""})</b>
          <input className="ni" placeholder="Cari jalur/area…" value={cari} onChange={(e) => setCari(e.target.value)} style={{ width: 220 }} data-testid="multi-kendali-cari" />
          <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input type="checkbox" checked={hanyaMasalah} onChange={(e) => setHanyaMasalah(e.target.checked)} /> hanya bermasalah
          </label>
          {terfilter.length > batas && (
            <button className="btn sm" type="button" onClick={() => setTampilSemua(true)}>
              Tampilkan semua ({terfilter.length})
            </button>
          )}
          {tampilSemua && terfilter.length > 80 && (
            <button className="btn sm" type="button" onClick={() => setTampilSemua(false)}>
              Ringkas 80
            </button>
          )}
        </div>
        <table className="tbl hover" style={{ width: "100%" }} data-testid="multi-kendali-sheet">
          <thead>
            <tr>
              <th>Lokasi / gedung / RAB</th>
              <th style={{ width: 74 }}>Mulai</th>
              <th className="num" style={{ width: 54 }}>Mg lapor</th>
              <th className="num" style={{ width: 64 }}>Bobot</th>
              <th className="num" style={{ width: 100 }}>Nilai (Rp)</th>
              <th className="num" style={{ width: 100 }}>RAP (Rp)</th>
              <th className="num" style={{ width: 62 }}>Rencana</th>
              <th className="num" style={{ width: 62 }}>Progres</th>
              <th className="num" style={{ width: 96 }}>EV (Rp)</th>
              <th className="num" style={{ width: 96 }}>AC (Rp)</th>
              <th className="num" style={{ width: 52 }}>CPI</th>
              <th className="num" style={{ width: 52 }}>SPI</th>
              <th style={{ width: 62 }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {daftar.map((s: O7SheetKendali) => (
              <tr
                key={s.id}
                data-testid={`multi-kendali-sheet-${s.id}`}
                className={detailId === s.id ? "sel" : undefined}
                style={{ cursor: "pointer" }}
                tabIndex={0}
                aria-label={`${s.path}, bobot ${pct(s.weight * 100)}, progres ${pct(s.progressPct)}`}
                onClick={() => { setDetailId(s.id); setDetailLimit(120); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setDetailId(s.id);
                    setDetailLimit(120);
                  }
                }}
              >
                <td>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    {s.active && <span className="chip ok">aktif</span>}
                    {s.locked && <span className="chip warn">terkunci</span>}
                    {s.area && <span className="chip">{s.area}</span>}
                    {cakupanBeda(s) && <span className="chip err" title={cakupanBeda(s)!}>cakupan≠RAB</span>}
                    <span>{s.path}</span>
                  </span>
                </td>
                <td>{tgl(s.startDate)}</td>
                <td className="num">{s.reportWeek + 1}</td>
                <td className="num">{pct(s.weight * 100)}</td>
                <td className="num">{rp(s.dasar)}</td>
                <td className="num">{rp(s.rap)}</td>
                <td className="num">{pct(s.planPct)}</td>
                <td className="num">{pct(s.progressPct)}</td>
                <td className="num">{rp(s.ev)}</td>
                <td className="num">{rp(s.ac)}</td>
                <td className="num">{indeks(s.cpi)}</td>
                <td className="num">{indeks(s.spi)}</td>
                <td>
                  {s.issues.length ? (
                    <span className={cls("chip", s.issues.some((i) => i.level === "error") ? "err" : "warn")}>{s.issues.length}</span>
                  ) : (
                    <span className="chip ok">ok</span>
                  )}
                </td>
              </tr>
            ))}
            {!daftar.length && (
              <tr>
                <td colSpan={13} className="muted">
                  Tidak ada sheet yang cocok.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td className="b">Total {t.sheets} sheet ({t.included} masuk garis waktu)</td>
              <td />
              <td />
              <td className="num">100%</td>
              <td className="num b">{rp(t.dasar)}</td>
              <td className="num b">{rp(t.rap)}</td>
              <td className="num b">{pct(t.planPct)}</td>
              <td className="num b">{pct(t.progressPct)}</td>
              <td className="num b">{rp(t.ev)}</td>
              <td className="num b">{rp(t.ac)}</td>
              <td className="num b">{indeks(t.cpi)}</td>
              <td className="num b">{indeks(t.spi)}</td>
              <td />
            </tr>
          </tfoot>
        </table>

        {/* Rincian aktivitas sheet terpilih */}
        {detail && (
          <div data-testid="multi-kendali-detail" style={{ borderTop: "1px solid #e3e7ee", paddingTop: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <b className="sub-h" style={{ margin: 0 }}>Rincian kegiatan · {sheetDetail?.path ?? detail.sheetId}</b>
              <button className="btn sm" type="button" onClick={() => setDetailId(null)} aria-label="Tutup rincian">
                <X size={12} /> Tutup
              </button>
            </div>
            {sheetDetail && (
              <div className="muted small" data-testid="multi-kendali-sumber" style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                <span>Node: <b className="code">{sheetDetail.id}</b></span>
                <span>Proyek: <b className="code">{sheetDetail.projectId}</b></span>
                <span>Sumber: {sheetDetail.active ? "bidang root (sheet aktif)" : "multiRab.sheets"}</span>
                <span>Area: {sheetDetail.area || "—"}</span>
                <span>Kunci: {sheetDetail.locked ? "terkunci (warisan)" : "terbuka"}</span>
                <span>Mulai: {tgl(sheetDetail.startDate)} · minggu laporan {sheetDetail.reportWeek + 1}</span>
              </div>
            )}
            {detail.issues.filter((i) => !i.sheetId || i.sheetId === detail.sheetId).slice(0, 8).map((i, idx) => (
              <div key={idx} className="small muted">
                <span className="chip warn">{i.code}</span> {i.message}
              </div>
            ))}
            <table className="tbl hover" style={{ width: "100%" }} data-testid="multi-kendali-detail-tabel">
              <thead>
                <tr>
                  <th style={{ width: 64 }}>WBS</th>
                  <th>Kegiatan</th>
                  <th style={{ width: 44 }}>Sat.</th>
                  <th style={{ width: 150 }}>Mulai – selesai</th>
                  <th className="num" style={{ width: 56 }}>Bobot</th>
                  <th className="num" style={{ width: 62 }}>Rencana</th>
                  <th className="num" style={{ width: 62 }}>Progres</th>
                  <th className="num" style={{ width: 92 }}>RAP</th>
                  <th className="num" style={{ width: 92 }}>EV</th>
                  <th className="num" style={{ width: 92 }}>AC</th>
                  <th style={{ width: 170 }}>Kunci sumber</th>
                </tr>
              </thead>
              <tbody>
                {detail.rows.slice(0, detailLimit).map((r) => (
                  <tr key={r.key} data-testid={`multi-kendali-aktivitas-${r.key}`}>
                    <td className="code">{r.no}</td>
                    <td>{r.name}</td>
                    <td>{r.unit}</td>
                    <td>{tgl(r.startDate)} – {tgl(r.endDate)}</td>
                    <td className="num">{pct(r.weightPct)}</td>
                    <td className="num">{pct(r.planPct)}</td>
                    <td className="num">{pct(r.progressPct)}</td>
                    <td className="num">{rp(r.rap)}</td>
                    <td className="num">{rp(r.ev)}</td>
                    <td className="num">{rp(r.ac)}</td>
                    <td className="code" title={r.key} style={{ maxWidth: 170, overflow: "hidden", textOverflow: "ellipsis" }}>{r.key}</td>
                  </tr>
                ))}
                {!detail.rows.length && (
                  <tr>
                    <td colSpan={11} className="muted">
                      Tidak ada aktivitas terjadwal pada sheet ini.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {detail.rows.length > detailLimit && (
              <button className="btn sm" type="button" onClick={() => setDetailLimit((v) => v + 120)}>
                Tampilkan 120 kegiatan lagi ({detail.rows.length - detailLimit} tersisa)
              </button>
            )}
            <div className="muted small">Baris dihitung sekali per sheet; kunci sumber berbentuk <span className="code">sheet::item</span> agar ID item yang sama di RAB lain tidak tertukar.</div>
          </div>
        )}

        {/* Daftar masalah */}
        <details open={galat > 0} data-testid="multi-kendali-masalah-detail">
          <summary className="muted small">
            Masalah & integritas pohon ({k.issues.length}) · {galat} galat · {peringatan} peringatan
          </summary>
          <IssueList issues={k.issues} sheetName={sheetName} />
        </details>

        <div className="muted small">
          Baca-saja: panel ini tidak mengubah jadwal, progres, atau harga. Sunting di sheet sumbernya lewat RAB masing-masing; semua bobot memakai kebijakan kanonis A4 dan setiap sheet dihitung sekali.
        </div>
      </div>
    </div>
  );
}
