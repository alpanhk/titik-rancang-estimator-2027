"use client";
// O6 MultiEkspor — panel ekspor Multi-RAB.
//
// Kontrak UI (ROADMAP): dipanggil A2/MultiWorkspace dengan SATU props {p: Project}
// dan mengurus state-nya sendiri. Ekspor tidak mengubah proyek (baca-saja), jadi
// tidak ada mutateMulti di sini.
//
// Tombol tidak pernah kosong: setiap tombol berlabel, punya aksi nyata, dan bila
// dinonaktifkan selalu ada alasan di title. Format:
//   - Excel .xlsx multi-sheet (offline, formula rekap antar sheet, tautan rincian)
//   - PDF gabungan (daftar isi + bookmark)
//   - PDF terpisah per gedung (satu berkas per kelompok)
import { Building2, Download, FileSpreadsheet, FileText } from "lucide-react";
import { useMemo, useState } from "react";
import { getInvoke } from "@/adapters/desktop";
import { rp, terbilang } from "@/core/format";
import type { Project } from "@/domain/types";
import { buildingGroups, exportBlockers, scopeOptions, scopeSummary, sheetsForScope, totalsOf } from "@/domain/multiO6model";
import { buildMultiXlsx } from "@/domain/multiO6xlsx";
import { buildBuildingPdfs, buildMultiPdf } from "./multiO6pdf";
import { savePdfFile } from "./printPdf";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

interface SaveOutcome {
  ok: boolean;
  message: string;
}

/**
 * Simpan byte .xlsx: desktop memakai IPC native bila tersedia (multi_o6.rs,
 * integrasi A12), selain itu unduhan WebView/browser seperti jalur CSV lama.
 * Tidak pernah mengklaim tersimpan bila tidak ada yang ditulis.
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
      // Perintah native belum terintegrasi (A12) -> lanjut ke unduhan WebView.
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

type Status = { kind: "idle" | "busy" | "ok" | "err"; text: string };

export function MultiEkspor({ p }: { p: Project }) {
  const options = useMemo(() => scopeOptions(p), [p]);
  const [scopeRaw, setScopeRaw] = useState("semua");
  const scopeId = options.some((o) => o.id === scopeRaw) ? scopeRaw : "semua";
  const refs = useMemo(() => sheetsForScope(p, scopeId), [p, scopeId]);
  const summary = useMemo(() => scopeSummary(refs), [refs]);
  const groups = useMemo(() => buildingGroups(p, scopeId), [p, scopeId]);
  // Penahan hanya untuk lembar dalam lingkup pilihan ini; jalur langsung
  // (buildMultiXlsx/buildMultiPdf/buildBuildingPdfs) menegakkannya lagi.
  const blockers = useMemo(() => exportBlockers(p, refs, scopeId), [p, refs, scopeId]);
  // Penahan per gedung untuk tombol PDF gedung itu sendiri: gedung lain yang
  // rusak tidak menahan PDF gedung yang baik (selaras buildBuildingPdfs onlyId).
  const groupBlockers = useMemo(
    () => new Map(groups.map((g) => [g.id, exportBlockers(p, g.refs, scopeId, g.id)])),
    [p, groups, scopeId],
  );
  const alasanPenahan = (list: typeof blockers): string =>
    list.length ? `Ekspor dibatalkan: ${list.map((b) => `"${b.sheet}"${b.nodeId ? ` (${b.nodeId})` : ""}: ${b.reason}`).join("; ")}` : "";
  const isMulti = options.some((o) => o.level !== "semua");
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle", text: "" });

  const run = async (key: string, fn: () => Promise<SaveOutcome> | SaveOutcome): Promise<void> => {
    if (busy) return;
    setBusy(key);
    setStatus({ kind: "busy", text: "Menyiapkan berkas\u2026" });
    try {
      const r = await fn();
      setStatus({ kind: r.ok ? "ok" : "err", text: r.message });
    } catch (e) {
      setStatus({ kind: "err", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const eksporXlsx = () =>
    run("xlsx", async () => {
      const res = buildMultiXlsx(p, scopeId);
      return saveXlsxBytes(res.bytes, res.fileName);
    });

  const simpanPdfGabungan = () =>
    run("pdf", async () => {
      const res = buildMultiPdf(p, scopeId);
      const saved = await savePdfFile(res.bytes, res.fileName);
      return { ok: saved.ok, message: saved.message };
    });

  const simpanPdfGedung = (id: string) =>
    run(`g:${id}`, async () => {
      const list = buildBuildingPdfs(p, scopeId, id);
      if (!list.length) return { ok: false, message: "Gedung tidak ditemukan pada lingkup ini" };
      const saved = await savePdfFile(list[0].bytes, list[0].fileName);
      return { ok: saved.ok, message: saved.message };
    });

  const simpanSemuaPdfGedung = () =>
    run("g:all", async () => {
      const list = buildBuildingPdfs(p, scopeId);
      let saved = 0;
      for (const b of list) {
        const res = await savePdfFile(b.bytes, b.fileName);
        if (!res.ok) return { ok: false, message: `${saved} PDF tersimpan; berhenti pada "${b.name}": ${res.message}` };
        saved += 1;
      }
      return { ok: true, message: `${saved} PDF gedung tersimpan` };
    });

  const kosong = refs.length === 0;
  const tahan = alasanPenahan(blockers);
  const reason = kosong ? "Tidak ada RAB pada lingkup ini" : tahan || (busy ? "Sedang memproses\u2026" : "");
  const dis = !!reason;
  const preview = refs.slice(0, 8);

  return (
    <div className="pan multi-ekspor" data-testid="multi-ekspor">
      <div className="ptool">
        <FileSpreadsheet />
        <b>Ekspor Multi RAB</b>
        <span className="muted">· {isMulti ? "multi-RAB" : "proyek tunggal"}</span>
      </div>
      <div className="pan-body pad">
        <label htmlFor="multi-ekspor-lingkup">
          <b>Lingkup ekspor</b>
        </label>
        <select
          id="multi-ekspor-lingkup"
          data-testid="multi-ekspor-lingkup"
          className="ni"
          value={scopeId}
          onChange={(e) => setScopeRaw(e.target.value)}
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>

        <div className="kv" data-testid="multi-ekspor-ringkas" style={{ marginTop: 8 }}>
          <span>
            <b>{summary.sheets} RAB</b> · {summary.gedung} gedung · {summary.lokasi} lokasi · Total resmi Rp {rp(summary.totalResmi)}
            <span className="muted">
              {" "}· sebelum pembulatan Rp {rp(summary.basis)} · pembulatan Rp {rp(summary.pembulatan)}
            </span>
          </span>
          {summary.unavailable > 0 && <span className="muted"> · {summary.unavailable} RAB tidak dapat dihitung kanonis (tidak dikarang)</span>}
        </div>
        <div className="muted" style={{ marginTop: 2 }}>
          Terbilang total resmi: {terbilang(summary.totalResmi)}
        </div>

        {blockers.length > 0 && (
          <div data-testid="multi-ekspor-penahan" role="alert" style={{ marginTop: 8 }}>
            <b>Ekspor tertahan — masalah penahan pada lembar dalam lingkup ini:</b>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {blockers.map((b, i) => (
                <li key={`${b.nodeId ?? "__root__"}:${i}`}>
                  <b>{b.sheet}</b>
                  {b.nodeId ? ` (${b.nodeId})` : ""}: {b.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        <ul style={{ margin: "6px 0 10px", paddingLeft: 18 }}>
          {preview.map((r) => {
            const t = totalsOf(r.project);
            return (
              <li key={r.node?.id ?? "__root__"}>
                <b>{r.title}</b>{" "}
                <span className="muted">
                  {r.path.map((n) => n.name).join(" / ")}
                  {r.path.length ? " / " : ""}
                  {r.area ? `area ${r.area}` : ""}
                </span>{" "}
                {r.locked ? <span>[terkunci]</span> : null}{" "}
                <span>{t ? `Rp ${rp(t.summary.bulat)}` : "\u2014"}</span>
                {t ? (
                  <span className="muted">
                    {" "}(sebelum pembulatan Rp {rp(t.summary.totalAkhir)} · pembulatan Rp {rp(t.summary.pembulatan)})
                  </span>
                ) : null}
              </li>
            );
          })}
          {refs.length > preview.length && <li className="muted">…dan {refs.length - preview.length} RAB lainnya</li>}
        </ul>

        <div className="row" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="tbtn" data-testid="multi-ekspor-xlsx" disabled={dis} title={reason || "Ekspor Excel .xlsx multi-sheet (offline)"} onClick={() => void eksporXlsx()}>
            <FileSpreadsheet />
            <span className="lbl">Ekspor Excel (.xlsx)</span>
          </button>
          <button className="tbtn" data-testid="multi-ekspor-pdf" disabled={dis} title={reason || "Simpan PDF gabungan dengan daftar isi dan bookmark"} onClick={() => void simpanPdfGabungan()}>
            <FileText />
            <span className="lbl">Simpan PDF gabungan</span>
          </button>
          {isMulti && groups.length > 1 && (
            <button className="tbtn" data-testid="multi-ekspor-pdf-gedung-semua" disabled={dis} title={reason || "Simpan satu PDF untuk setiap gedung"} onClick={() => void simpanSemuaPdfGedung()}>
              <Download />
              <span className="lbl">Simpan semua PDF gedung</span>
            </button>
          )}
        </div>

        {isMulti && (
          <div data-testid="multi-ekspor-pdf-gedung" style={{ marginTop: 8 }}>
            <div className="sub-h">PDF terpisah per gedung</div>
            {groups.map((g) => {
              const gb = groupBlockers.get(g.id) ?? [];
              const greason = kosong ? reason : alasanPenahan(gb) || (busy ? "Sedang memproses\u2026" : "");
              return (
                <button
                  key={g.id}
                  className="rep"
                  data-testid={`multi-ekspor-pdf-gedung-${g.id}`}
                  disabled={!!greason}
                  title={greason || `Simpan PDF khusus ${g.name}`}
                  onClick={() => void simpanPdfGedung(g.id)}
                  style={{ display: "block", marginBottom: 4 }}
                >
                  <Building2 style={{ verticalAlign: "-3px", marginRight: 4 }} />
                  <b>{g.name}</b> <span>({g.refs.length} RAB)</span>
                </button>
              );
            })}
          </div>
        )}

        <div
          data-testid="multi-ekspor-status"
          role={status.kind === "err" ? "alert" : "status"}
          aria-live="polite"
          style={{ marginTop: 10 }}
        >
          {status.text || "Pilih lingkup lalu ekspor. Tidak ada data yang diubah."}
        </div>
      </div>
    </div>
  );
}
