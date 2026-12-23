"use client";
// SMART SINGLE-WORKBOOK EXCEL EXPORT & PROFESSIONAL PRINT / BOOKBINDING STUDIO (Requirements 8, 9, 10)
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown, ArrowUp, BookOpen, Check, Download, Eye, FileSpreadsheet, FileText, Layers, Printer, RotateCcw, Save, Settings2, ZoomIn, ZoomOut,
} from "lucide-react";
import { cls } from "@/core/cls";
import { sheetModels } from "@/domain/projectModel";
import { buildPrintableDocModel, PRINT_DOCS, setupFor, type PrintDocId } from "@/domain/printDocuments";
import {
  buildBookbindingPdfBytes,
  defaultPageSetup,
  MARGIN_PRESETS,
  drawDocument,
  PAPER_SIZES,
  resolvePaperDimensionsMm,
  type DrawnPage,
} from "@/domain/printLayout";
import {
  buildSmartSingleWorkbookXlsx,
  resolveRequiredSheets,
  WORKBOOK_SHEET_CATALOG,
  type SmartExportMode,
  type WorkbookSheetKind,
} from "@/domain/smartWorkbookXlsx";
import type { BindingSide, DocumentPageSetup, PrintHeaderMode, PrintScaleMode } from "@/domain/types";
import { toast } from "@/state/app";
import { mutate, useProject } from "@/state/project";
import type { PanelProps } from "./common";

type StudioTab = "excel" | "print";
type PreviewDocId = PrintDocId;

interface ExportPresetItem {
  id: string;
  name: string;
  mode: SmartExportMode;
  kinds: WorkbookSheetKind[];
}

const DEFAULT_EXPORT_PRESETS: ExportPresetItem[] = [
  {
    id: "tender-full",
    name: "Paket Tender Lengkap (Full Formula)",
    mode: "full-formula",
    kinds: WORKBOOK_SHEET_CATALOG.map((x) => x.id),
  },
  {
    id: "client-compact",
    name: "Paket Klien Ringkas (Compact Formula + Hidden HSD/AHSP)",
    mode: "compact-formula",
    kinds: ["COVER", "REKAP_PROYEK", "REKAP_GEDUNG", "RAB_ALL"],
  },
  {
    id: "final-static",
    name: "Penawaran Statis Final (Values Only · Tanpa Rumus)",
    mode: "values-only",
    kinds: ["COVER", "REKAP_PROYEK", "RAB_ALL"],
  },
];

function triggerBinaryDownload(bytes: Uint8Array, filename: string, mime: string) {
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Halaman persis seperti PDF: dirender dari daftar gambar yang sama. */
function PageSvg({ d, zoom, guides }: { d: DrawnPage; zoom: number; guides: boolean }) {
  const k = 72 / 25.4, m = d.page.margins, W = d.wPt, H = d.hPt;
  const g = Math.max(0, (m.bindingEdge === "top" ? m.topMm : m.bindingEdge === "right" ? m.rightMm : m.leftMm) * k);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W * zoom * 1.333} height={H * zoom * 1.333} style={{ background: "#fff", boxShadow: "0 3px 14px rgba(15,25,40,.22)", flex: "none" }} fontFamily="Helvetica, Arial, 'Liberation Sans', sans-serif" role="img" aria-label={`Halaman ${d.page.pageNumber} dari ${d.page.totalPages}`} data-page={d.page.pageNumber}>
      {guides && <><rect {...(m.bindingEdge === "top" ? { x: 0, y: 0, width: W, height: g } : { x: m.bindingEdge === "right" ? W - g : 0, y: 0, width: g, height: H })} fill="#0d6861" opacity=".07" /><rect x={m.leftMm * k} y={m.topMm * k} width={W - (m.leftMm + m.rightMm) * k} height={H - (m.topMm + m.bottomMm) * k} fill="none" stroke="#5a7896" strokeWidth=".6" strokeDasharray="4 3" opacity=".6" /></>}
      {d.ops.map((o, i) => o.t === "rect" ? <rect key={i} x={o.x} y={o.y} width={o.w} height={o.h} fill={`rgb(${Array(3).fill(Math.round(o.gray * 255)).join()})`} /> : o.t === "line" ? <line key={i} x1={o.x1} y1={o.y1} x2={o.x2} y2={o.y2} stroke="#404040" strokeWidth={o.w} /> : <text key={i} x={o.x} y={o.y} fontSize={o.size} fontWeight={o.bold ? 700 : 400}>{o.s}</text>)}
    </svg>
  );
}

/** Cetak dokumen (bukan layar aplikasi) lewat PDF yang sama dengan unduhan. */
function printPdf(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  document.getElementById("tr-pdf-print")?.remove();
  const fr = Object.assign(document.createElement("iframe"), { id: "tr-pdf-print", src: url, title: "Cetak dokumen" });
  fr.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  fr.onload = () => { try { fr.contentWindow!.focus(); fr.contentWindow!.print(); } catch { window.open(url, "_blank"); } };
  document.body.appendChild(fr);
  setTimeout(() => URL.revokeObjectURL(url), 300_000);
}

export function SmartExportPrintStudio(_?: PanelProps) {
  const p = useProject();
  const [studioTab, setStudioTab] = useState<StudioTab>("excel");

  // ---------- State Ekspor Excel Cerdas ----------
  const [exportMode, setExportMode] = useState<SmartExportMode>("full-formula");
  const [selectedKinds, setSelectedKinds] = useState<WorkbookSheetKind[]>(() => WORKBOOK_SHEET_CATALOG.map((x) => x.id));
  const [sheetOrder, setSheetOrder] = useState<WorkbookSheetKind[]>(() => WORKBOOK_SHEET_CATALOG.map((x) => x.id));
  const [sheetRenames, setSheetRenames] = useState<Record<string, string>>({});
  const [selectedBuildingIds, setSelectedBuildingIds] = useState<string[]>([]);
  const [selectedRabIds, setSelectedRabIds] = useState<string[]>([]);
  const [customPresets, setCustomPresets] = useState<ExportPresetItem[]>([]);
  const [exportNotes, setExportNotes] = useState<string[]>([]);
  const [newPresetName, setNewPresetName] = useState("");

  // ---------- State Cetak & Penjilidan Buku ----------
  const [previewDoc, setPreviewDoc] = useState<PreviewDocId>("rekap-proyek");
  const [printScope, setPrintScope] = useState("semua");
  const [viewMode, setViewMode] = useState<"single" | "multi" | "facing">("facing");
  const [previewZoom, setPreviewZoom] = useState(0.78);
  const [shownPages, setShownPages] = useState(12);
  const [currentPage, setCurrentPage] = useState(1);
  const [showMarginGuides, setShowMarginGuides] = useState(true);

  const [draftSetup, setDraftSetup] = useState<DocumentPageSetup>(() => (p ? setupFor(p, "rekap-proyek") : defaultPageSetup()));
  const effectiveSetup = draftSetup;
  // Setelan tersimpan berubah (undo, templat, ganti proyek/dokumen) → pratinjau ikut.
  useEffect(() => { if (p) setDraftSetup(setupFor(p, previewDoc)); }, [p?.id, p?.printSettings, previewDoc]);

  const multiBuildings = useMemo(() => {
    if (!p?.multiRab) return [];
    return p.multiRab.nodes.filter((n) => n.kind === "gedung");
  }, [p?.multiRab]);

  const multiRabs = useMemo(() => (p?.multiRab ? sheetModels(p) : []), [p]);

  const depPreview = useMemo(() => resolveRequiredSheets(selectedKinds, exportMode), [selectedKinds, exportMode]);

  const printableModel = useMemo(() => (p ? buildPrintableDocModel(p, previewDoc, printScope) : null), [p, previewDoc, printScope]);
  const paginatedPages = useMemo(
    () => (printableModel ? drawDocument(printableModel, effectiveSetup) : []),
    [printableModel, effectiveSetup],
  );

  if (!p) return null;

  const saveSetupToProject = (scope: "doc" | "all") => {
    mutate(scope === "all" ? "Terapkan tata letak cetak ke seluruh dokumen" : `Simpan tata letak cetak ${previewDoc}`, (cur) => {
      const prevCfg = cur.printSettings ?? { defaultSetup: defaultPageSetup() };
      if (scope === "all") {
        return { ...cur, printSettings: { ...prevCfg, defaultSetup: effectiveSetup, byDocument: {} } };
      }
      return {
        ...cur,
        printSettings: {
          ...prevCfg,
          byDocument: { ...(prevCfg.byDocument ?? {}), [previewDoc]: effectiveSetup },
        },
      };
    });
    toast(scope === "all" ? "Pengaturan cetak & penjilidan diterapkan ke SEMUA dokumen" : "Pengaturan cetak disimpan khusus untuk dokumen ini");
  };

  const saveCompanyTemplate = () => {
    const name = `Templat ${effectiveSetup.paper} ${effectiveSetup.presetName ?? "Kustom"} (${new Date().toLocaleDateString("id-ID")})`;
    mutate("Simpan templat cetak perusahaan", (cur) => {
      const prevCfg = cur.printSettings ?? { defaultSetup: defaultPageSetup() };
      return {
        ...cur,
        printSettings: {
          ...prevCfg,
          templates: [...(prevCfg.templates ?? []), { id: `TPL-${Date.now().toString(36)}`, name, setup: effectiveSetup }],
        },
      };
    });
    toast(`Templat cetak perusahaan "${name}" disimpan`);
  };

  const handleRunSmartExcelExport = () => {
    let res: ReturnType<typeof buildSmartSingleWorkbookXlsx>;
    try { res = buildSmartSingleWorkbookXlsx(p, {
      mode: exportMode,
      selectedKinds,
      sheetOrder,
      sheetRenames,
      buildingIds: selectedBuildingIds.length ? selectedBuildingIds : undefined,
      rabSheetIds: selectedRabIds.length ? selectedRabIds : undefined,
      pageSetup: p.printSettings?.defaultSetup ?? defaultPageSetup(),
    }); } catch (e) { return toast(e instanceof Error ? e.message : "Ekspor Excel gagal"); }
    setExportNotes(res.staticNotes);
    const safeProj = p.info.name.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 40);
    const modeTag = exportMode === "full-formula" ? "FullFormula" : exportMode === "compact-formula" ? "CompactFormula" : "ValuesOnly";
    const fname = `${safeProj}_${modeTag}.xlsx`;
    triggerBinaryDownload(res.bytes, fname, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    toast(
      `Workbook Excel "${fname}" berhasil dibuat (${res.visibleSheets.length} sheet tampil, ${res.hiddenSheets.length} hidden, ${res.formulaCount} rumus hidup)`,
    );
  };

  const handleDownloadBookPdf = () => {
    if (!printableModel) return;
    const pdf = buildBookbindingPdfBytes(printableModel, effectiveSetup);
    const fname = `${previewDoc.toUpperCase()}_${effectiveSetup.paper}_${effectiveSetup.orient}_${effectiveSetup.presetName ?? "custom"}.pdf`;
    triggerBinaryDownload(pdf.bytes, fname, "application/pdf");
    toast(`PDF "${fname}" berhasil diunduh (${pdf.pageCount} halaman · ${effectiveSetup.paper} ${effectiveSetup.orient})`);
  };

  const moveOrder = (kind: WorkbookSheetKind, dir: -1 | 1) => {
    const arr = [...sheetOrder];
    const idx = arr.indexOf(kind);
    const nextIdx = idx + dir;
    if (idx < 0 || nextIdx < 0 || nextIdx >= arr.length) return;
    [arr[idx], arr[nextIdx]] = [arr[nextIdx], arr[idx]];
    setSheetOrder(arr);
  };

  const toggleKind = (kind: WorkbookSheetKind) => {
    setSelectedKinds((prev) => (prev.includes(kind) ? prev.filter((x) => x !== kind) : [...prev, kind]));
  };

  const totalPages = Math.max(1, paginatedPages.length);
  const clampedPage = Math.max(1, Math.min(totalPages, currentPage));
  const dims = resolvePaperDimensionsMm(effectiveSetup);

  return (
    <div className="pan" data-testid="smart-export-print-studio">
      <div className="ptool wrap">
        <b>Ekspor &amp; Cetak</b>
        <div className="seg">
          <button className={cls(studioTab === "excel" && "on")} onClick={() => setStudioTab("excel")}>
            <FileSpreadsheet style={{ display: "inline", width: 12, height: 12, marginRight: 4 }} />
            Excel (.xlsx)
          </button>
          <button className={cls(studioTab === "print" && "on")} onClick={() => setStudioTab("print")}>
            <BookOpen style={{ display: "inline", width: 12, height: 12, marginRight: 4 }} />
            Cetak &amp; PDF
          </button>
        </div>
        <span className="grow" />
        
      </div>

      {studioTab === "excel" ? (
        <div className="pan-body pad">
          {/* Bar Mode Ekspor & Preset */}
          <div className="kgrid">
            <div className="kcell b">
              <span>Mode Rumus Excel</span>
              <select
                className="ni"
                value={exportMode}
                onChange={(e) => setExportMode(e.target.value as SmartExportMode)}
              >
                <option value="full-formula">1. FULL FORMULA — Semua Sheet &amp; Rumus Hidup</option>
                <option value="compact-formula">2. COMPACT FORMULA — Hanya Terpilih Tampil (Pendukung Hidden)</option>
                <option value="values-only">3. VALUES ONLY — Nilai Statis Final Tanpa Rumus</option>
              </select>
            </div>
            <div className="kcell">
              <span>Preset Konfigurasi Ekspor</span>
              <select
                className="ni"
                defaultValue=""
                onChange={(e) => {
                  const found = [...DEFAULT_EXPORT_PRESETS, ...customPresets].find((x) => x.id === e.target.value);
                  if (!found) return;
                  setExportMode(found.mode);
                  setSelectedKinds(found.kinds);
                  toast(`Preset ekspor "${found.name}" dimuat`);
                }}
              >
                <option value="">— Pilih Preset Cepat —</option>
                {[...DEFAULT_EXPORT_PRESETS, ...customPresets].map((pr) => (
                  <option key={pr.id} value={pr.id}>{pr.name}</option>
                ))}
              </select>
            </div>
            <div className="kcell">
              <span>Simpan Preset Kustom</span>
              <div style={{ display: "flex", gap: 4 }}>
                <input
                  className="ni"
                  placeholder="Nama preset baru…"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                />
                <button
                  type="button"
                  className="btn sm"
                  disabled={!newPresetName.trim()}
                  onClick={() => {
                    setCustomPresets((prev) => [
                      ...prev,
                      { id: `cus-${Date.now()}`, name: newPresetName.trim(), mode: exportMode, kinds: [...selectedKinds] },
                    ]);
                    setNewPresetName("");
                    toast("Preset ekspor kustom disimpan");
                  }}
                >
                  <Save />
                </button>
              </div>
            </div>
            <div className="kcell">
              <span>Pratinjau Dependensi Sheet</span>
              <div className="small">
                <b>{depPreview.visible.size}</b> tampil · <b>{depPreview.hidden.size}</b> hidden ·{" "}
                {exportMode === "values-only" ? "Nilai Statis" : "Rumus Hidup Aktif"}
              </div>
            </div>
          </div>

          {exportNotes.length > 0 && <div className="notice" role="status" data-testid="export-notes"><b>{exportNotes.length} catatan ekspor:</b> {exportNotes.slice(0, 5).join("; ")}{exportNotes.length > 5 ? " …" : ""}</div>}
          {/* Keterangan rantai rumus hidup */}
          <div className="notice" style={{ borderColor: "#9ed0c9", background: "#eef8f6" }}>
            <b>Rantai Rumus Asli Microsoft Excel:</b>{" "}
            <code>HSD → AHSP → HARGA SATUAN → RAB → REKAP → TERBILANG</code> ·{" "}
            <code>BACKUP VOLUME → KUANTITAS RAB → JUMLAH HARGA</code> ·{" "}
            <code>RAB → JADWAL → KURVA-S → CASH FLOW</code>.{" "}
            Mengubah harga di sheet <b>HSD</b> atau dimensi di <b>BACKUP VOLUME</b> langsung di Microsoft Excel akan menghitung ulang seluruh workbook otomatis tanpa membuka aplikasi Estimator.
          </div>

          <div className="two" style={{ minHeight: 340, border: "1px solid var(--line)" }}>
            {/* Kiri: Seleksi Sheet, Pengurutan, dan Rename */}
            <div className="two-a" style={{ padding: 6 }}>
              <div className="ptool" style={{ marginBottom: 4 }}>
                <b>Daftar Dokumen / Sheet ({selectedKinds.length}/{WORKBOOK_SHEET_CATALOG.length})</b>
                <span className="grow" />
                <button type="button" className="btn sm" onClick={() => setSelectedKinds(WORKBOOK_SHEET_CATALOG.map((x) => x.id))}>
                  Pilih Semua
                </button>
                <button type="button" className="btn sm" onClick={() => setSelectedKinds(["REKAP_PROYEK", "RAB_ALL"])}>
                  Ringkas
                </button>
              </div>
              <table className="tbl hover">
                <thead>
                  <tr>
                    <th style={{ width: 26 }}>✓</th>
                    <th>Dokumen</th>
                    <th>Nama Sheet Excel</th>
                    <th>Status</th>
                    <th style={{ width: 52 }}>Urutan</th>
                  </tr>
                </thead>
                <tbody>
                  {sheetOrder.map((kindId, idx) => {
                    const cat = WORKBOOK_SHEET_CATALOG.find((x) => x.id === kindId)!;
                    const checked = selectedKinds.includes(kindId);
                    const isHiddenAuto = depPreview.hidden.has(kindId);
                    const isVisibleAuto = depPreview.visible.has(kindId);
                    return (
                      <tr key={kindId}>
                        <td>
                          <input type="checkbox" checked={checked} onChange={() => toggleKind(kindId)} />
                        </td>
                        <td>
                          <b>{cat.defaultName}</b>
                          <div className="small muted">{cat.desc}</div>
                        </td>
                        <td>
                          <input
                            className="ni"
                            style={{ borderColor: "var(--line2)", background: "#fff" }}
                            placeholder={cat.defaultName}
                            value={sheetRenames[kindId] ?? ""}
                            onChange={(e) => setSheetRenames((prev) => ({ ...prev, [kindId]: e.target.value }))}
                          />
                        </td>
                        <td>
                          {isVisibleAuto ? (
                            <span className="chip ok">Tampil</span>
                          ) : isHiddenAuto ? (
                            <span className="chip warn" title="Disertakan tersembunyi agar rumus tidak #REF!">Hidden Dep.</span>
                          ) : (
                            <span className="muted small">Tidak ikut</span>
                          )}
                        </td>
                        <td>
                          <div style={{ display: "flex", gap: 2 }}>
                            <button type="button" className="xbtn" disabled={idx === 0} onClick={() => moveOrder(kindId, -1)} title="Naikkan urutan">
                              <ArrowUp />
                            </button>
                            <button type="button" className="xbtn" disabled={idx === sheetOrder.length - 1} onClick={() => moveOrder(kindId, 1)} title="Turunkan urutan">
                              <ArrowDown />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Kanan: Filter Gedung & Lembar RAB + Ringkasan Ekspor */}
            <div className="two-b" style={{ padding: 8, display: "flex", flexDirection: "column", gap: 10 }}>
              {p.multiRab && (
                <>
                  <div>
                    <div className="sub-h">Filter Gedung / Zona ({selectedBuildingIds.length === 0 ? "Semua Gedung" : `${selectedBuildingIds.length} dipilih`})</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
                      <button
                        type="button"
                        className={cls("btn sm", selectedBuildingIds.length === 0 && "primary")}
                        onClick={() => setSelectedBuildingIds([])}
                      >
                        Semua Gedung ({multiBuildings.length})
                      </button>
                      {multiBuildings.map((b) => {
                        const on = selectedBuildingIds.includes(b.id);
                        return (
                          <button
                            key={b.id}
                            type="button"
                            className={cls("btn sm", on && "primary")}
                            onClick={() =>
                              setSelectedBuildingIds((prev) => (prev.includes(b.id) ? prev.filter((x) => x !== b.id) : [...prev, b.id]))
                            }
                          >
                            {b.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="sub-h">Filter Lembar RAB Spesifik ({selectedRabIds.length === 0 ? "Semua RAB dalam Gedung" : `${selectedRabIds.length} dipilih`})</div>
                    <div style={{ maxHeight: 155, overflow: "auto", border: "1px solid var(--line2)", padding: 4, marginTop: 4 }}>
                      {multiRabs.map((s) => {
                        const checked = selectedRabIds.length === 0 || selectedRabIds.includes(s.sheetId);
                        return (
                          <label key={s.sheetId} className="chk" style={{ display: "flex", padding: "2px 4px" }}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                if (selectedRabIds.length === 0) {
                                  setSelectedRabIds(multiRabs.filter((x) => x.sheetId !== s.sheetId).map((x) => x.sheetId));
                                } else if (selectedRabIds.includes(s.sheetId)) {
                                  setSelectedRabIds(selectedRabIds.filter((x) => x !== s.sheetId));
                                } else {
                                  setSelectedRabIds([...selectedRabIds, s.sheetId]);
                                }
                              }}
                            />
                            <span>{s.buildingName} — {s.name} ({s.c.nItems} item)</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              <div style={{ padding: 8, background: "var(--panel2)", border: "1px solid var(--line2)", borderRadius: 2 }}>
                <div className="sub-h">Pengaturan Cetak Excel Tertanam</div>
                <p className="small muted" style={{ marginTop: 4 }}>
                  Kertas: <b>{effectiveSetup.paper}</b> ({dims.widthMm} × {dims.heightMm} mm · {effectiveSetup.orient}) · Margin Kiri/Kanan:{" "}
                  <b>{effectiveSetup.marginLeftMm}/{effectiveSetup.marginRightMm} mm</b> · Gutter: <b>{effectiveSetup.gutterMm} mm</b> · Skala:{" "}
                  <b>{effectiveSetup.scaleMode === "fit-width" ? "Fit 1 Halaman Lebar" : `${effectiveSetup.customScalePct}%`}</b>.
                </p>
              </div>

              <div style={{ marginTop: "auto", display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn primary"
                  style={{ height: 34, flex: 1, justifyContent: "center" }}
                  disabled={selectedKinds.length === 0}
                  onClick={handleRunSmartExcelExport}
                >
                  <Download /> Unduh Single Workbook Excel (.xlsx) — {exportMode.toUpperCase()}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ==================== TAB 2: PROFESSIONAL PRINT & BOOKBINDING WYSIWYG ==================== */
        <div className="two" style={{ flex: 1, minHeight: 0 }}>
          {/* Sidebar Kiri: Kontrol Kertas, Margin, Penjilidan, Kop & Skala */}
          <div className="two-a" style={{ flex: "0 0 330px", padding: 8, display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="sub-h">1. Pilih Dokumen Proyek</div>
            <select
              className="ni"
              style={{ borderColor: "var(--line)", background: "#fff", height: 26 }}
              value={previewDoc}
              onChange={(e) => {
                setPreviewDoc(e.target.value as PreviewDocId);
                setCurrentPage(1);
              }}
            >
              {PRINT_DOCS.map(([id, label]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
            {p.multiRab && (
              <select className="ni" data-testid="print-scope" aria-label="Cakupan dokumen" style={{ borderColor: "var(--line)", background: "#fff", height: 26 }} value={printScope} onChange={(e) => { setPrintScope(e.target.value); setCurrentPage(1); }}>
                <option value="semua">Seluruh proyek ({multiRabs.length} RAB)</option>
                <optgroup label="Per gedung">{multiBuildings.map((b) => <option key={b.id} value={`gedung:${b.id}`}>{b.name}</option>)}</optgroup>
                <optgroup label="Per lembar RAB">{multiRabs.map((m) => <option key={m.sheetId} value={`rab:${m.sheetId}`}>{m.buildingName} — {m.name}</option>)}</optgroup>
              </select>
            )}

            <div className="sub-h">2. Ukuran Kertas &amp; Orientasi</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 110px", gap: 4 }}>
              <select
                className="ni"
                style={{ borderColor: "var(--line)", background: "#fff" }}
                value={effectiveSetup.paper}
                onChange={(e) => setDraftSetup((s) => ({ ...s, paper: e.target.value }))}
              >
                {PAPER_SIZES.map((ps) => (
                  <option key={ps.id} value={ps.id}>{ps.label}</option>
                ))}
              </select>
              <select
                className="ni"
                style={{ borderColor: "var(--line)", background: "#fff" }}
                value={effectiveSetup.orient}
                onChange={(e) => setDraftSetup((s) => ({ ...s, orient: e.target.value as "portrait" | "landscape" }))}
              >
                <option value="portrait">Potret</option>
                <option value="landscape">Lanskap</option>
              </select>
            </div>
            {effectiveSetup.paper === "CUSTOM" && (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="small muted">Lebar (mm):</span>
                <input
                  type="number"
                  className="ni num"
                  style={{ width: 68, borderColor: "var(--line)", background: "#fff" }}
                  value={effectiveSetup.widthMm ?? 210}
                  onChange={(e) => setDraftSetup((s) => ({ ...s, widthMm: Number(e.target.value) || 210 }))}
                />
                <span className="small muted">Tinggi (mm):</span>
                <input
                  type="number"
                  className="ni num"
                  style={{ width: 68, borderColor: "var(--line)", background: "#fff" }}
                  value={effectiveSetup.heightMm ?? 297}
                  onChange={(e) => setDraftSetup((s) => ({ ...s, heightMm: Number(e.target.value) || 297 }))}
                />
              </div>
            )}

            <div className="sub-h">3. Preset Margin &amp; Penjilidan Buku (mm)</div>
            <select
              className="ni"
              style={{ borderColor: "var(--line)", background: "#fff" }}
              value={effectiveSetup.presetName ?? "standard"}
              onChange={(e) => {
                const pr = MARGIN_PRESETS.find((x) => x.id === e.target.value);
                if (pr) setDraftSetup((s) => ({ ...s, ...pr.patch }));
              }}
            >
              {MARGIN_PRESETS.map((mp) => (
                <option key={mp.id} value={mp.id}>{mp.name}</option>
              ))}
            </select>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
              {(
                [
                  ["marginTopMm", "Atas (mm)"],
                  ["marginBottomMm", "Bawah (mm)"],
                  ["marginLeftMm", effectiveSetup.mirrorMargins ? "Dalam / Inside (mm)" : "Kiri (mm)"],
                  ["marginRightMm", effectiveSetup.mirrorMargins ? "Luar / Outside (mm)" : "Kanan (mm)"],
                  ["headerMm", "Header (mm)"],
                  ["footerMm", "Footer (mm)"],
                  ["gutterMm", "Gutter Jilid (mm)"],
                ] as const
              ).map(([k, lbl]) => (
                <label key={k} className="small" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                  <span className="muted">{lbl}</span>
                  <input
                    type="number"
                    className="ni num"
                    style={{ width: 58, borderColor: "var(--line)", background: "#fff" }}
                    value={effectiveSetup[k]}
                    onChange={(e) => setDraftSetup((s) => ({ ...s, [k]: Math.max(0, Number(e.target.value) || 0) }))}
                  />
                </label>
              ))}
              <label className="small" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                <span className="muted">Posisi Jilid</span>
                <select
                  className="ni"
                  style={{ width: 72, borderColor: "var(--line)", background: "#fff" }}
                  value={effectiveSetup.bindingSide}
                  onChange={(e) => setDraftSetup((s) => ({ ...s, bindingSide: e.target.value as BindingSide }))}
                >
                  <option value="left">Kiri</option>
                  <option value="right">Kanan</option>
                  <option value="top">Atas</option>
                </select>
              </label>
            </div>
            <label className="chk small">
              <input
                type="checkbox"
                checked={effectiveSetup.mirrorMargins}
                onChange={(e) => setDraftSetup((s) => ({ ...s, mirrorMargins: e.target.checked }))}
              />
              Margin Bolak-Balik (Mirrored Ganjil–Genap)
            </label>

            <div className="sub-h">4. Manajemen Kop Dokumen &amp; Header Tabel</div>
            <label className="small" style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span className="muted">Mode Kop Utama (Logo, Judul, Info Proyek)</span>
              <select
                className="ni"
                style={{ borderColor: "var(--line)", background: "#fff" }}
                value={effectiveSetup.docHeaderMode}
                onChange={(e) => setDraftSetup((s) => ({ ...s, docHeaderMode: e.target.value as PrintHeaderMode }))}
              >
                <option value="first-page">Halaman Pertama Saja (Standar Profesional)</option>
                <option value="every-page">Ulangi Setiap Halaman</option>
                <option value="custom-pages">Halaman Tertentu (mis. 1,3-5)</option>
                <option value="disabled">Nonaktifkan Kop Utama</option>
              </select>
            </label>
            {effectiveSetup.docHeaderMode === "custom-pages" && (
              <input
                className="ni"
                style={{ borderColor: "var(--line)", background: "#fff" }}
                placeholder="Contoh: 1,3,5-7"
                value={effectiveSetup.customHeaderPages ?? "1"}
                onChange={(e) => setDraftSetup((s) => ({ ...s, customHeaderPages: e.target.value }))}
              />
            )}
            <label className="chk small">
              <input
                type="checkbox"
                checked={effectiveSetup.repeatTableHeader}
                onChange={(e) => setDraftSetup((s) => ({ ...s, repeatTableHeader: e.target.checked }))}
              />
              Ulangi Header Kolom Tabel di tiap halaman
            </label>
            <label className="chk small">
              <input
                type="checkbox"
                checked={effectiveSetup.signatureLastPageOnly}
                onChange={(e) => setDraftSetup((s) => ({ ...s, signatureLastPageOnly: e.target.checked }))}
              />
              Blok Tanda Tangan hanya di halaman akhir
            </label>
            <label className="chk small">
              <input
                type="checkbox"
                checked={effectiveSetup.showPageNumbers}
                onChange={(e) => setDraftSetup((s) => ({ ...s, showPageNumbers: e.target.checked }))}
              />
              Tampilkan Nomor Halaman &amp; Footer
            </label>

            <div className="sub-h">5. Skala Cetak &amp; Penerapan</div>
            <div style={{ display: "flex", gap: 4 }}>
              <select
                className="ni"
                style={{ flex: 1, borderColor: "var(--line)", background: "#fff" }}
                value={effectiveSetup.scaleMode}
                onChange={(e) => setDraftSetup((s) => ({ ...s, scaleMode: e.target.value as PrintScaleMode }))}
              >
                <option value="fit-width">Fit to Width (1 Halaman Lebar)</option>
                <option value="actual">Ukuran Aktual (100%)</option>
                <option value="custom">Skala Kustom (%)</option>
              </select>
              {effectiveSetup.scaleMode === "custom" && (
                <input
                  type="number"
                  className="ni num"
                  style={{ width: 62, borderColor: "var(--line)", background: "#fff" }}
                  value={effectiveSetup.customScalePct}
                  onChange={(e) => setDraftSetup((s) => ({ ...s, customScalePct: Math.max(40, Math.min(160, Number(e.target.value) || 100)) }))}
                />
              )}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
              <button type="button" className="btn sm primary" onClick={() => saveSetupToProject("doc")}>
                <Check /> Simpan Dokumen Ini
              </button>
              <button type="button" className="btn sm" onClick={() => saveSetupToProject("all")}>
                Terapkan ke Semua
              </button>
              <button type="button" className="btn sm" onClick={saveCompanyTemplate}>
                <Save /> Templat Perusahaan
              </button>
            </div>
          </div>

          {/* Area Kanan: Pratinjau WYSIWYG Real-Time */}
          <div className="two-b" style={{ display: "flex", flexDirection: "column", background: "#d4dce4" }}>
            <div className="ptool wrap" style={{ background: "#f7f8fa" }}>
              <div className="seg">
                <button className={cls(viewMode === "single" && "on")} onClick={() => setViewMode("single")}>1 Halaman</button>
                <button className={cls(viewMode === "multi" && "on")} onClick={() => setViewMode("multi")}>Semua Halaman</button>
                <button className={cls(viewMode === "facing" && "on")} onClick={() => setViewMode("facing")}>Buku Berhadapan</button>
              </div>
              <label className="chk small">
                <input type="checkbox" checked={showMarginGuides} onChange={(e) => setShowMarginGuides(e.target.checked)} />
                Garis Margin &amp; Area Jilid
              </label>
              <span className="sep" />
              <button type="button" className="tbtn" onClick={() => setPreviewZoom((z) => Math.max(0.45, Math.round((z - 0.1) * 100) / 100))}>
                <ZoomOut />
              </button>
              <span className="small b">{Math.round(previewZoom * 100)}%</span>
              <button type="button" className="tbtn" onClick={() => setPreviewZoom((z) => Math.min(1.4, Math.round((z + 0.1) * 100) / 100))}>
                <ZoomIn />
              </button>
              <span className="sep" />
              <span className="chip ok">
                <Eye /> {totalPages} halaman · {effectiveSetup.paper} ({dims.widthMm}×{dims.heightMm} mm)
              </span>
              {viewMode === "single" && (
                <>
                  <button type="button" className="btn sm" disabled={clampedPage <= 1} onClick={() => setCurrentPage((n) => Math.max(1, n - 1))}>
                    ‹
                  </button>
                  <span className="small">Hal {clampedPage}/{totalPages}</span>
                  <button type="button" className="btn sm" disabled={clampedPage >= totalPages} onClick={() => setCurrentPage((n) => Math.min(totalPages, n + 1))}>
                    ›
                  </button>
                </>
              )}
              <span className="grow" />
              <button type="button" className="btn sm primary" onClick={handleDownloadBookPdf}>
                <FileText /> Unduh PDF Penjilidan
              </button>
              <button type="button" className="btn sm" onClick={() => printableModel && printPdf(buildBookbindingPdfBytes(printableModel, effectiveSetup).bytes)}>
                <Printer /> Cetak
              </button>
            </div>

            <div
              className="pan-body"
              style={{
                padding: 18,
                display: "flex",
                flexDirection: viewMode === "facing" ? "row" : "column",
                flexWrap: viewMode === "facing" ? "wrap" : "nowrap",
                alignItems: viewMode === "facing" ? "flex-start" : "center",
                justifyContent: "center",
                gap: viewMode === "facing" ? 16 : 20,
              }}
            >
              {(viewMode === "single" ? paginatedPages.slice(clampedPage - 1, clampedPage) : paginatedPages.slice(0, shownPages)).map((d) => <PageSvg key={d.page.pageNumber} d={d} zoom={previewZoom} guides={showMarginGuides} />)}
              {viewMode !== "single" && paginatedPages.length > shownPages && <button type="button" className="btn" onClick={() => setShownPages((n) => n + 20)}>Tampilkan 20 halaman berikutnya ({paginatedPages.length - shownPages} lagi)</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
