"use client";
// A4 · Impor harga proyek TR-HSD/1 di panel Database.
// UI hanya menampilkan dan meminta konfirmasi; pembacaan/validasi/penerapan tetap milik
// mesin A3 (domain/universalHsd). Tidak ada harga yang diaktifkan otomatis dan tidak ada
// aturan identitas yang disalin ke sini.
import { useState } from "react";
import { FileUp, RotateCcw } from "lucide-react";
import { fmt } from "@/core/format";
import { priceBook } from "@/data/master";
import { affectedRowsOf, previewUniversal, type UniversalPreview } from "@/domain/universalHsd";
import type { Project } from "@/domain/types";
import { mutate, revisionBlockStore, useProject } from "@/state/project";
import { toast } from "@/state/app";
import { reference } from "./universalReference";
import {
  executeTrHsdApply, isTrHsdPreviewStale, manualReplaceSummary, previewImpact,
} from "./universalHsdView";
import "./UniversalHsd.css";

const MAX_TR_HSD_BYTES = 2 * 1024 * 1024;

const rpText = (v: number | null) => (v === null ? "—" : `Rp ${fmt(v, 0)}`);
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}Rp ${fmt(Math.abs(v), 0)}`;

export function TrHsdImportSection() {
  const p = useProject();
  const refs = reference();
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileSize, setFileSize] = useState<number>(0);
  const [preview, setPreview] = useState<UniversalPreview | null>(null);
  const [base, setBase] = useState<Project | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [gantiManual, setGantiManual] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);
  if (!p) return null;

  const book = priceBook(p.info.priceBookId);
  const stale = base !== null && isTrHsdPreviewStale(base, p);
  const impact = preview ? previewImpact(preview.rows) : null;
  const blocked = preview?.manualBlocked ?? [];
  const blockedSummary = preview ? manualReplaceSummary(preview) : null;
  const canApply = !!preview && !stale && confirmed && preview.errors.length === 0 && preview.rows.length > 0 && blocked.length === 0;

  const resetPreview = () => {
    setPreview(null); setBase(null); setConfirmed(false); setGantiManual(false); setUiError(null);
  };

  const loadFile = async (file: File | undefined, input: HTMLInputElement) => {
    input.value = "";
    if (!file) return;
    if (file.size > MAX_TR_HSD_BYTES) {
      toast(`Berkas TR-HSD terlalu besar (${fmt(file.size / 1024, 0)} KiB; maks 2 MiB)`);
      return;
    }
    try {
      const t = await file.text();
      setText(t); setFileName(file.name); setFileSize(file.size);
      resetPreview();
    } catch (e) {
      toast(`Berkas gagal dibaca: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const runPreview = (replaceManual = false) => {
    setPreview(null); setBase(null); setConfirmed(false); setUiError(null);
    setGantiManual(replaceManual);
    try {
      const prev = previewUniversal(p, text, { gantiHargaManual: replaceManual });
      setPreview(prev);
      setBase(p);
    } catch (e) {
      setUiError(`Pratinjau gagal: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const toggleGantiManual = (v: boolean) => {
    // Opt-in selalu membuat pratinjau baru pada proyek saat ini; konfirmasi wajib diulang.
    runPreview(v);
  };

  const apply = () => {
    if (!preview || !base) return;
    let reason = "";
    const applied = mutate(`Impor harga HSD ${preview.area || "?"}/${preview.period || "?"}`, (pp) => {
      const res = executeTrHsdApply({
        current: pp, previewed: base, preview, text, confirmed,
        gantiHargaManual: gantiManual,
        options: { at: new Date().toISOString() },
      });
      if (res.ok) return res.project;
      reason = res.reason;
      return pp;
    });
    if (!applied) {
      toast(reason || revisionBlockStore.get().reason || "Harga HSD tidak diterapkan");
      return;
    }
    toast(`Harga HSD ${preview.area}/${preview.period} diterapkan ke proyek — satu Ctrl+Z untuk mengembalikan`);
    setText(""); setFileName(null); setFileSize(0);
    resetPreview();
  };

  return (
    <div className="pan-body pad uni-import" data-tr-hsd>
      <div className="sub-h">Impor harga proyek TR-HSD/1</div>
      <p className="muted">
        Berkas harga proyek eksplisit <code>{`{format:"TR-HSD/1", area, period, rows[]}`}</code> untuk buku{" "}
        <b>{book.region} · {book.period}</b>. Ini harga proyek, <b>bukan harga resmi</b>: tidak ada penerapan otomatis,
        satu pratinjau + konfirmasi sebelum berlaku, dan seluruh perubahan dapat di-undo.
      </p>

      {refs.length === 0 && (
        <div className="notice" data-universal-ref="belum-terpasang" role="note">
          Referensi kode universal (A1 · <code>ahspUniversal.json</code>) belum terpasang di mesin A3 untuk checkout ini.
          Master dan rincian AHSP menampilkan <b>belum dipetakan</b>; baris TR-HSD lama ditolak sampai referensi
          didaftarkan lewat <code>setUniversalReference()</code>. Baris dengan sumber Database (<code>sourceId</code>)
          pada proyek bersumber TRDB tetap dipetakan lewat ID, bukan lewat kode universal.
        </div>
      )}

      <div className="uni-file">
        <label className="btn sm" title="Berkas .json TR-HSD/1 (maks 2 MiB)">
          <FileUp /> Pilih berkas TR-HSD…
          <input type="file" accept=".json,.trhsd,.txt,application/json"
            onChange={(e) => void loadFile(e.target.files?.[0], e.currentTarget)} />
        </label>
        {fileName && <span className="muted" data-tr-file>{fileName} · {fmt(fileSize / 1024, 1)} KiB</span>}
        {(text || fileName) && <button type="button" className="btn sm" onClick={() => { setText(""); setFileName(null); setFileSize(0); resetPreview(); }}><RotateCcw /> Bersihkan</button>}
      </div>

      <label className="uni-textarea">
        <span className="muted">Atau tempel isi TR-HSD/1 di sini</span>
        <textarea value={text} spellCheck={false} rows={6} placeholder={`{"format":"TR-HSD/1","area":"3374","period":"2026","rows":[{"code":"L.01","kind":"upah","name":"Pekerja","unit":"OH","value":200000,"sourceId":"tenaga:3939","note":"simulasi"}]}`}
          onChange={(e) => { setText(e.target.value); resetPreview(); }} />
      </label>

      <div className="uni-actions">
        <button type="button" className="btn sm primary" data-act="tr-preview" disabled={!text.trim()} onClick={() => runPreview(false)}>Pratinjau</button>
        {preview && <span className="muted">Pratinjau dibuat dari proyek saat ini; perubahan lain membatalkannya.</span>}
      </div>

      {uiError && <div className="notice neg" role="alert">{uiError}</div>}

      {preview && (
        <div className="uni-preview" data-tr-preview>
          <div className="uni-preview-head">
            <b>Pratinjau harga bersama</b>
            <span className="chip" data-tr-area>Area {preview.area || "tidak dinyatakan"}</span>
            <span className="chip" data-tr-period>Periode {preview.period || "tidak dinyatakan"}</span>
            <span className="muted">Buku aktif: {book.region} · {book.period}</span>
          </div>

          {preview.errors.length > 0 && (
            <div className="notice neg" role="alert" data-tr-errors>
              <b>{preview.errors.length} baris ditolak:</b>
              <ul>{preview.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
              Tidak ada harga yang diterapkan selama masih ada galat/konflik.
            </div>
          )}

          {blocked.length > 0 && blockedSummary && (
            <div className="notice warn" data-tr-manual-blocked>
              <b>{blockedSummary.resources} sumber TRDB dilindungi harga manual proyek:</b>
              <ul>
                {blocked.map((r) => (
                  <li key={r.id} data-tr-blocked={r.id}>
                    {r.name} <span className="muted">({r.id})</span>: {rpText(r.before)} → <b>{rpText(r.after)}</b>
                    {" · "}{r.affected} pekerjaan terdampak
                  </li>
                ))}
              </ul>
              <label className="uni-confirm">
                <input type="checkbox" data-act="tr-ganti-manual" checked={gantiManual} disabled={stale}
                  onChange={(e) => toggleGantiManual(e.target.checked)} />
                Izinkan ganti harga manual proyek yang cocok
              </label>
              <span className="muted">
                {blockedSummary.affected} pekerjaan terdampak. Hanya sumber TRDB valid (kode/nama/satuan/jenis/sumber/area
                cocok); pin tetap tidak dilewati. Mencentang membuat pratinjau baru dan konfirmasi wajib diulang.
              </span>
            </div>
          )}

          {gantiManual && preview.errors.length === 0 && preview.rows.some((r) => r.before !== null && r.before !== r.after && r.id.startsWith("TRDB:")) && (
            <div className="notice" data-tr-replaced>
              <b>Harga manual proyek berikut akan diganti (opt-in):</b>
              <ul>
                {preview.rows
                  .filter((r) => r.before !== null && r.before !== r.after && r.id.startsWith("TRDB:"))
                  .map((r) => (
                    <li key={r.id} data-tr-replaced-row={r.id}>
                      {r.name} <span className="muted">({r.id})</span>: {rpText(r.before)} → <b>{rpText(r.after)}</b>
                      {" · "}{affectedRowsOf(base ?? p, r.id).length} pekerjaan terdampak
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {impact && (
            <div className="uni-impact" data-tr-impact>
              <span>{impact.rows} baris · <b>{impact.changed}</b> berubah</span>
              <span>Harga lama diketahui: {rpText(impact.knownBefore)}</span>
              <span>Harga baru: <b>{rpText(impact.after)}</b></span>
              <span>Δ baris berharga lama: {impact.deltaKnown === null ? "—" : signed(impact.deltaKnown)}</span>
              {impact.missingBefore > 0 && <span className="warn-text">{impact.missingBefore} baris belum punya harga lama (tidak diisi nol)</span>}
            </div>
          )}
          <div className="uni-impact" data-tr-rab-impact>
            <span>Dampak RAB (dari mesin A3): Rp {fmt(preview.totalBefore, 0)} → <b>{preview.totalAfter === null ? "ditolak" : `Rp ${fmt(preview.totalAfter, 0)}`}</b></span>
            {preview.totalAfter !== null && <span>Δ {signed(preview.totalAfter - preview.totalBefore)}</span>}
          </div>

          <table className="tbl hover uni-preview-tbl">
            <thead><tr><th>Kode</th><th>Nama / spesifikasi</th><th>Sat</th><th className="num">Sebelum</th><th className="num">Sesudah</th><th className="num">Δ</th><th className="num">Terdampak</th><th>Sumber</th><th>Catatan</th></tr></thead>
            <tbody>
              {preview.rows.map((r, i) => (
                <tr key={`${r.id}-${i}`} data-tr-row={r.id}>
                  <td className="code">{r.code}<span className="muted"> · {r.id}</span></td>
                  <td>{r.name}</td>
                  <td>{r.unit}</td>
                  <td className="num">{rpText(r.before)}</td>
                  <td className="num b">{rpText(r.after)}</td>
                  <td className={`num ${r.before !== null && r.after < r.before ? "neg-text" : ""}`}>{r.before === null ? "baru" : signed(r.after - r.before)}</td>
                  <td className="num" data-tr-affected={r.id}>{affectedRowsOf(base ?? p, r.id).length}</td>
                  <td className="muted">{r.sourceId || "—"}</td>
                  <td className="muted">{r.note || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {stale && <div className="notice warn" role="alert" data-tr-stale>Proyek berubah sejak pratinjau ini dibuat. Pratinjau ulang wajib sebelum menerapkan.</div>}

          <label className="uni-confirm">
            <input type="checkbox" checked={confirmed} data-act="tr-confirm" onChange={(e) => setConfirmed(e.target.checked)} />
            Saya sudah memeriksa <b>area</b>, <b>periode</b>, <b>nama</b>, <b>satuan</b> dan <b>harga</b> tiap baris di atas.
          </label>

          <div className="uni-actions">
            <button type="button" className="btn sm primary" data-act="tr-apply" disabled={!canApply} onClick={apply}>Terapkan ke proyek</button>
            <button type="button" className="btn sm" onClick={resetPreview}>Batal</button>
            {!stale && <button type="button" className="btn sm" onClick={() => runPreview(false)}>Pratinjau ulang</button>}
          </div>
        </div>
      )}
    </div>
  );
}
