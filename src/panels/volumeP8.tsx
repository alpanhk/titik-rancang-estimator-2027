"use client";
// P8 (A8) — PANEL EKSPOR 08/09 (PDF/XLSX).
// Kontrak: P/agen/1/api.md §7.6; model dokumen milik P7 (volumeP7), byte di volumeP8.
// Panel ini ADITIF dan belum didaftarkan di registry (titik wiring A12):
//   import { VolumeExportPanel } from "@/panels/volumeP8";
//   PANEL_COMPONENTS["doc.vol08"] = VolumeExportPanel;  // id final milik A12
// Setelan dokumen dibaca dari kunci UI yang sama dengan pratinjau 08/09 di panel
// Laporan (lap.volmode, lap.volscope, lap.volgrid, ...), sehingga ekspor = pratinjau.
// Tanpa menyentuh proyek (baca-saja): tidak ada mutate di panel ini.
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getInvoke } from "@/adapters/desktop";
import { fmtVolumeNumber, buildVolumeDoc, flattenVolumeDoc, volumeDocCells, VOLUME_DOC_COLUMNS } from "@/domain/volumeP7";
import type { VolumeDocMode, VolumeDocModel, VolumeDocOptions } from "@/domain/volumeP7";
import {
  buildVolumePdf,
  buildVolumeXlsx,
  normalizeVolumeExportOptions,
  volumeExportFilename,
  volumeExportSummary,
  type VolumeExportFormat,
  type VolumeExportOrientation,
  type VolumeExportPaper,
} from "@/domain/volumeP8";
import { sheetViews } from "@/domain/volumeP1";
import { exportBlockers, formatVolumeBlocker, validateFinal, type VolumeBlocker } from "@/domain/volumeP9";
import { openPanel } from "@/state/layout";
import { useProject } from "@/state/project";
import { pkey, selectItem, setUi, useUi } from "@/state/ui";
import { savePdfFile } from "./printPdf";

export interface VolumeExportPanelProps {
  panelId: string;
}

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

interface SaveOutcome {
  ok: boolean;
  message: string;
}

/**
 * Simpan byte .xlsx: desktop memakai IPC native bila tersedia (next_multi_save_bytes),
 * selain itu unduhan WebView/browser. Tidak pernah mengklaim tersimpan bila tidak ada yang ditulis.
 */
async function saveXlsxBytes(bytes: Uint8Array, name: string): Promise<SaveOutcome> {
  const invoke = getInvoke();
  if (invoke) {
    try {
      const res = await invoke<{ cancelled?: boolean; path?: string | null }>("next_multi_save_bytes", {
        bytes: Array.from(bytes),
        defaultName: name,
        ext: "xlsx",
      });
      if (res?.cancelled || !res?.path) return { ok: false, message: "Simpan Excel dibatalkan \u2014 tidak ada berkas ditulis" };
      return { ok: true, message: `Excel tersimpan: ${res.path}` };
    } catch {
      // Perintah native belum terintegrasi (A12) → lanjut ke unduhan.
    }
  }
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Blob === "undefined") {
    return { ok: false, message: "Tidak ada jalur simpan Excel di lingkungan ini" };
  }
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy.buffer as ArrayBuffer], { type: XLSX_MIME });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { ok: true, message: `Excel diunduh: ${name} (folder Unduhan)` };
}

const cellText = (v: string | number | undefined): string =>
  v === undefined ? "" : typeof v === "number" ? fmtVolumeNumber(v, 6) : String(v);

/** Pratinjau 12 kolom (dibatasi dengan catatan eksplisit; ekspor selalu penuh). */
export function VolumeExportPreview({ doc, limit = 12 }: { doc: VolumeDocModel; limit?: number }) {
  const blocks = flattenVolumeDoc(doc);
  return (
    <div data-testid="vol8-preview">
      <table className="tbl">
        <thead>
          <tr>
            {VOLUME_DOC_COLUMNS.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {blocks.slice(0, limit).map((b, i) =>
            b.kind === "chapter" ? (
              <tr key={`c-${i}`} className="g0" data-block="chapter">
                <td>{b.chapter.no}</td>
                <td colSpan={11}>{b.chapter.name}</td>
              </tr>
            ) : (
              <tr key={`r-${i}`} data-block={b.row.kind}>
                {volumeDocCells(b.row).map((v, j) => (
                  <td key={j}>{cellText(v)}</td>
                ))}
              </tr>
            ),
          )}
        </tbody>
      </table>
      {blocks.length > limit && (
        <div className="muted">
          …{blocks.length - limit} baris lain tidak dipratinjau (tetap ikut diekspor)
        </div>
      )}
    </div>
  );
}

/** Panel ekspor: memakai SATU model dokumen A7; tidak menulis proyek. */
export function VolumeExportPanel({ panelId }: VolumeExportPanelProps) {
  const p = useProject();
  // Setelan dokumen 08/09 yang sama dengan panel Laporan (dibaca, bukan ditimpa).
  const [mode] = useUi("lap.volmode", "konvensional");
  const [scope] = useUi("lap.volscope", "aktif");
  const [grid] = useUi("lap.volgrid", true);
  const [floor] = useUi("lap.volfloor", true);
  const [drawing] = useUi("lap.voldrawing", true);
  const [formula] = useUi("lap.volformula", false);
  const [source] = useUi("lap.volsource", false);
  // Setelan milik ekspor ini.
  const [format, setFormat] = useUi<VolumeExportFormat>("exp.volformat", "xlsx");
  const [paper, setPaper] = useUi<VolumeExportPaper>("exp.volpaper", "A4");
  const [orient, setOrient] = useUi<VolumeExportOrientation>("exp.volorient", "portrait");
  const [fname, setFname] = useUi<string>("exp.volname", "");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "ok" | "err"; text: string }>({ kind: "idle", text: "" });
  // Daftar penghalang diisi saat ekspor dicoba (validasi berat tidak dijalankan
  // pada setiap render/ketikan); panel Audit Volume menampilkannya proaktif.
  const [blockedList, setBlockedList] = useState<VolumeBlocker[]>([]);
  // Proyek berubah = daftar lama mungkin sudah tidak berlaku.
  useEffect(() => setBlockedList([]), [p]);

  const doc = useMemo<VolumeDocModel | null>(() => {
    if (!p) return null;
    const opts: Partial<VolumeDocOptions> = {
      mode: mode as VolumeDocMode,
      ...(scope === "semua" ? { scope: { sheetIds: sheetViews(p).map((v) => v.sheetId) } } : {}),
      showGrid: grid,
      showFloor: floor,
      showDrawing: drawing,
      showFormula: formula,
      showSource: source,
    };
    return buildVolumeDoc(p, opts);
  }, [p, mode, scope, grid, floor, drawing, formula, source]);

  if (!p || !doc) return null;
  const summary = volumeExportSummary(doc);
  const namePreview = volumeExportFilename(doc, { format, ...(fname.trim() ? { filename: fname } : {}) });
  const activeSheetId = p.multiRab?.activeId ?? p.id;

  const gotoBlocker = (b: VolumeBlocker): void => {
    // Masalah di RAB lain tidak boleh diam-diam berpindah sheet: buka navigator
    // proyek agar pengguna memilih RAB-nya, bukan mengubah sheet di belakang layar.
    if (!b.itemId) {
      openPanel("tool.volaudit");
      return;
    }
    if (b.sheetId !== activeSheetId) {
      openPanel("tool.nav");
      return;
    }
    selectItem(b.itemId, true);
    if (b.tableId || b.rowId) {
      setUi(pkey("vol.focus"), {
        itemId: b.itemId,
        ...(b.tableId ? { tableId: b.tableId } : {}),
        ...(b.rowId ? { rowId: b.rowId } : {}),
        ...(b.columnId ? { columnId: b.columnId } : {}),
      });
    }
    openPanel("doc.volume");
  };

  const run = async (): Promise<void> => {
    if (busy) return;
    // A12: gerbang final volume (P9) sebelum berkas final ditulis. Draf tetap
    // dapat disimpan lewat jalur simpan proyek biasa.
    const finalCheck = validateFinal(p);
    if (finalCheck.blocked) {
      const list = exportBlockers(p, finalCheck);
      setBlockedList(list);
      const first = list[0];
      setStatus({ kind: "err", text: `Ekspor final ditahan validasi volume \u2014 ${finalCheck.reasons.length} alasan (${first ? formatVolumeBlocker(first) : finalCheck.reasons.slice(0, 3).join("; ")}). Draf tetap dapat disimpan.` });
      return;
    }
    setBlockedList([]);
    setBusy(true);
    setStatus({ kind: "idle", text: "Menyiapkan berkas…" });
    try {
      const opts = normalizeVolumeExportOptions({
        format,
        doc: doc.options,
        paper,
        orientation: orient,
        ...(fname.trim() ? { filename: fname } : {}),
      });
      const name = volumeExportFilename(doc, opts);
      if (opts.format === "pdf") {
        const bytes = buildVolumePdf(doc, {
          paper: opts.paper ?? "A4",
          orientation: opts.orientation ?? "portrait",
          title: "BACK UP DATA VOLUME",
        });
        const r = await savePdfFile(bytes, name);
        setStatus({ kind: r.ok ? "ok" : "err", text: r.message });
      } else {
        const bytes = buildVolumeXlsx(doc);
        const r = await saveXlsxBytes(bytes, name);
        setStatus({ kind: r.ok ? "ok" : "err", text: r.message });
      }
    } catch (e) {
      setStatus({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pan" data-panel={panelId} data-testid="vol8-panel">
      <div className="ptool">
        <span className="chip">
          <FileText size={12} /> Ekspor 08 · Back Up Data Volume
        </span>
        <span className="grow" />
        <button type="button" className="btn primary" disabled={busy} onClick={() => void run()} data-testid="vol8-export">
          <Download size={14} /> {busy ? "Menyiapkan…" : format === "pdf" ? "Simpan PDF" : "Simpan Excel"}
        </button>
      </div>

      <div className="pan-body pad">
        <div className="vol8-summary" data-testid="vol8-summary" data-mode={summary.mode}>
          <span className="chip">
            <FileSpreadsheet size={12} /> {summary.sheets} sheet
          </span>
          <span className="chip">{summary.groups} pekerjaan</span>
          <span className="chip">{summary.detailRows} rincian</span>
          {summary.units.map((u) => (
            <span key={u.unit} className="chip" data-unit={u.unit}>
              {u.unit || "tanpa satuan"} {fmtVolumeNumber(u.total, 6)} · {u.items}
            </span>
          ))}
          {summary.totalMixed && <span className="chip warn">satuan campuran: total lintas satuan tidak diterbitkan</span>}
          <span className={summary.errors ? "chip err" : summary.warnings ? "chip warn" : "chip ok"} data-testid="vol8-issues">
            {summary.issues} masalah dokumen 08
          </span>
        </div>

        {blockedList.length ? (
          <div className="notice bad" data-testid="vol8-blockers" role="alert">
            <b>Ekspor final ditahan ({blockedList.length} penghalang lintas RAB)</b>
            <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
              {blockedList.slice(0, 8).map((b, i) => (
                <li key={`${b.sheetId}-${b.rowId ?? ""}-${b.issue.code}-${i}`} data-blocker-code={b.issue.code} data-sheet-id={b.sheetId} data-row-id={b.rowId ?? ""} data-column-id={b.columnId ?? ""}>
                  <span>{formatVolumeBlocker(b)}</span>{" "}
                  <button type="button" className="btn sm" data-testid="vol8-open-blocker" onClick={() => gotoBlocker(b)}>
                    {!b.itemId ? "Buka audit" : b.sheetId === activeSheetId ? "Buka volume" : "Buka navigator"}
                  </button>
                </li>
              ))}
            </ul>
            {blockedList.length > 8 ? <div className="muted">…{blockedList.length - 8} penghalang lain tersedia di panel Audit Volume.</div> : null}
            <div className="muted">Tidak ada data proyek yang dihapus; perbaiki penghalang lalu ekspor ulang. Draf tetap dapat disimpan.</div>
          </div>
        ) : null}

        <div className="frm">
          <label>Format</label>
          <select className="ni" value={format} onChange={(e) => setFormat(e.target.value as VolumeExportFormat)} data-testid="vol8-format">
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="pdf">PDF</option>
          </select>
          {format === "pdf" && (
            <>
              <label>Kertas</label>
              <select className="ni" value={paper} onChange={(e) => setPaper(e.target.value as VolumeExportPaper)} data-testid="vol8-paper">
                <option value="A4">A4 (210×297 mm)</option>
                <option value="F4">F4 / Folio (210×330 mm)</option>
                <option value="A3">A3 (297×420 mm)</option>
              </select>
              <label>Orientasi</label>
              <select className="ni" value={orient} onChange={(e) => setOrient(e.target.value as VolumeExportOrientation)} data-testid="vol8-orient">
                <option value="portrait">Potret</option>
                <option value="landscape">Lanskap</option>
              </select>
            </>
          )}
          <label>Nama berkas</label>
          <input className="ni" value={fname} onChange={(e) => setFname(e.target.value)} placeholder={namePreview} data-testid="vol8-filename" />
        </div>

        <div className="muted" data-testid="vol8-doc-settings">
          Mode {mode} · Lingkup {scope === "semua" ? "semua sheet" : "sheet aktif"} · KET:{" "}
          {[grid && "as/grid", floor && "lantai", drawing && "gambar", formula && "rumus", source && "sumber/ID"].filter(Boolean).join(", ") || "ringkas"}.
          Setelan dokumen diatur di panel Laporan (tool.lap) dan dipakai sama oleh pratinjau 08/09 serta ekspor ini.
        </div>
        <div className="muted" data-testid="vol8-legend">
          Excel: satu lembar per sheet RAB + Rekap, header cetak berulang, formula ISI = LUAS/ISI × JML × KOEFISIEN dan VOLUME = SUM(ISI rincian) dengan nilai cache dari model.
          PDF: A4/F4/A3, header kolom berulang, grup pekerjaan utuh bila muat, halaman lanjutan bertanda, footer + nomor halaman.
        </div>

        <VolumeExportPreview doc={doc} />

        {status.text && (
          <div className="muted" data-testid="vol8-status" data-kind={status.kind}>
            {status.text}
          </div>
        )}
      </div>
    </div>
  );
}
