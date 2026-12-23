"use client";
// Impor pustaka P1-D (agen 1): pratinjau CSV templat estimator & cadangan trdb-proyek/2,
// diterapkan SATU kali sebagai proyek SALINAN baru. Proyek aktif tidak berubah diam-diam;
// harga manual/pin dilindungi domain imporPustaka; laporan perubahan/kehilangan/ditolak tampil
// sebelum konfirmasi. Fokus kembali ke pemicu sesudah tutup (jangan curi fokus panel lain).
import { useEffect, useRef, useState } from "react";
import { CircleAlert, TriangleAlert, Upload, X } from "lucide-react";
import { fmt, rp } from "@/core/format";
import { uid } from "@/core/store";
import { applyPustakaPreview, previewCsvPustaka, previewTrdbCadangan, type PustakaPreview } from "@/domain/importPustaka";
import { compute } from "@/domain/compute";
import { toast } from "@/state/app";
import { getProject, projectStore, verifyProjectPersisted } from "@/state/project";

const MAX_BYTES = 64 * 1024 * 1024;
const ACTION_LABEL: Record<PustakaPreview["rows"][number]["action"], string> = {
  apply: "Diterapkan",
  protected: "Dilindungi manual/pin",
  skip: "Dilewati",
};

export function PustakaImpor({ onClose }: { onClose: () => void }) {
  const [fileName, setFileName] = useState("");
  const [preview, setPreview] = useState<PustakaPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const cur = getProject();
  const curTotal = cur ? compute(cur).total : null;
  const boxRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const prevFocus = useRef<HTMLElement | null>(null);
  const closedRef = useRef(false);

  const close = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    onClose();
  };

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    prevFocus.current = prev;
    fileRef.current?.focus({ preventScroll: true });
    return () => {
      // Kembalikan fokus ke pemicu Data Center (bukan panel lain) sesudah commit tutup.
      const el = prevFocus.current;
      if (el && el.isConnected) {
        const run = () => { if (el.isConnected) el.focus({ preventScroll: true }); };
        if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
        else setTimeout(run, 0);
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Tab" && boxRef.current) {
        const focusables = Array.from(boxRef.current.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex='-1'])"));
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setPreview(null);
    setApplied(false);
    closedRef.current = false;
    if (file.size > MAX_BYTES) {
      setError(`Berkas terlalu besar (${Math.round(file.size / 1024 / 1024)} MiB) — batas impor 64 MiB, tidak ada yang diterapkan.`);
      return;
    }
    const cur = getProject();
    if (!cur) {
      setError("Tidak ada proyek aktif untuk menjadi basis salinan — buka proyek terlebih dahulu.");
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setError("Berkas tidak dapat dibaca.");
      return;
    }
    setFileName(file.name);
    const trimmed = text.trim();
    const isJson = file.name.toLowerCase().endsWith(".json") || trimmed.startsWith("{");
    const prev = isJson ? previewTrdbCadangan(text, cur, file.name) : previewCsvPustaka(text, cur, file.name);
    setPreview(prev);
    if (!prev.ok) setError(prev.rejects[0] ?? "Pratinjau tidak dapat diterapkan");
  };

  const applyOnce = () => {
    const cur = getProject();
    if (!cur || !preview?.ok || applied) return;
    const before = projectStore.get();
    try {
      const newId = `P-${uid("").toUpperCase()}`;
      const result = applyPustakaPreview(cur, preview, newId);
      compute(result.project); // validasi hitung salinan sebelum masuk store
      projectStore.set({
        projects: { ...before.projects, [result.project.id]: result.project },
        order: [result.project.id, ...before.order.filter((x) => x !== result.project.id)],
        activeId: result.project.id,
        undo: [], redo: [],
        savedAt: { ...before.savedAt, [result.project.id]: Date.now() },
      });
      projectStore.flush();
      if (!verifyProjectPersisted()) throw new Error("salinan tidak terverifikasi tersimpan");
      setApplied(true);
      toast(`Pustaka diterapkan sebagai proyek salinan baru “${result.project.info.name}” (${result.applied} baris) — proyek asal utuh`);
      close();
    } catch (e) {
      projectStore.set(before);
      projectStore.flush();
      const msg = e instanceof Error ? e.message : String(e);
      setError(`Penerapan ditolak: ${msg} — tidak ada proyek yang berubah.`);
      toast(`Impor pustaka ditolak: ${msg}`);
    }
  };

  return (
    <div className="dlg-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={boxRef} className="paste" role="dialog" aria-modal="true" aria-labelledby="pustaka-title" onKeyDown={(e) => e.stopPropagation()}>
        <div className="paste-h">
          <b id="pustaka-title">Impor Pustaka / Cadangan Arena</b>
          <button className="iconbtn" style={{ marginLeft: "auto" }} aria-label="Tutup impor pustaka" title="Tutup tanpa mengubah apa pun (Esc)" onClick={close}>
            <X />
          </button>
        </div>
        <div className="paste-warn">
          <TriangleAlert />
          <span>
            Pratinjau dulu, terapkan <b>satu kali sebagai proyek salinan baru</b>. Proyek aktif tidak berubah;
            harga manual dan terkunci (pin) selalu dilindungi. Jenis di luar skema berikut dilaporkan tak didukung:
            CSV templat <b>Kode;Uraian;Satuan;Harga;Sumber</b> dan cadangan JSON <b>trdb-proyek/2</b>.
          </span>
        </div>
        <div className="paste-manual">
          <label className="btn" data-act="pustaka-pick">
            <Upload /> Pilih berkas pustaka (.csv / .json)
            <input
              ref={fileRef}
              hidden
              type="file"
              accept=".csv,.tsv,.txt,.json,text/csv,application/json"
              aria-label="Pilih berkas CSV pustaka atau cadangan trdb-proyek/2"
              onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }}
            />
          </label>
          {fileName && <span className="muted">{fileName}</span>}
          {error && (
            <div className="paste-warn" role="alert" data-pustaka-error>
              <CircleAlert /> <span>{error}</span>
            </div>
          )}
        </div>
        {preview && (
          <div className="paste-body">
            <p className="muted" data-pustaka-summary>
              {preview.summary} · versi/skema: <b>{preview.version}</b> · sidik jari {preview.fingerprint}
            </p>
            {preview.changes.length > 0 && (
              <>
                <div className="sub-h">Perubahan pada salinan</div>
                <table className="tbl">
                  <thead><tr><th>Kode</th><th>Uraian</th><th className="num">Sebelum</th><th className="num">Sesudah</th><th>Keterangan</th></tr></thead>
                  <tbody>
                    {preview.changes.slice(0, 50).map((ch) => (
                      <tr key={ch.key}>
                        <td className="code">{ch.key}</td><td>{ch.label}</td>
                        <td className="num">{ch.before === null ? "—" : `Rp ${fmt(ch.before, 0)}`}</td>
                        <td className="num">Rp {fmt(ch.after, 0)}</td>
                        <td className="why">{ch.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {preview.changes.length > 50 && <p className="muted">…dan {preview.changes.length - 50} perubahan lain (semua tetap diterapkan; daftar penuh pada laporan baris).</p>}
              </>
            )}
            {preview.rows.length > 0 && (
              <>
                <div className="sub-h">Baris bermasalah / dilindungi</div>
                <table className="tbl">
                  <thead><tr><th>Kode</th><th>Tindakan</th><th>Keterangan</th></tr></thead>
                  <tbody>
                    {preview.rows.filter((r) => r.action !== "apply").slice(0, 50).map((r) => (
                      <tr key={r.key}>
                        <td className="code">{r.key}</td>
                        <td>{ACTION_LABEL[r.action]}</td>
                        <td className="why">{r.reason ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            {preview.rejects.length > 0 && (
              <div className="paste-warn" role="alert">
                <CircleAlert />
                <span>{preview.rejects.map((r, i) => <span key={i} style={{ display: "block" }}>{r}</span>)}</span>
              </div>
            )}
            {preview.losses.length > 0 && (
              <div className="paste-ok">
                <TriangleAlert />
                <span>
                  <b>Kehilangan yang dilaporkan</b>
                  {preview.losses.map((l, i) => <span key={i} style={{ display: "block" }}>{l}</span>)}
                </span>
              </div>
            )}
            <p className="muted">
              Perubahan harga hanya pada salinan; proyek aktif tidak berubah{curTotal !== null ? ` (total aktif saat pratinjau Rp ${rp(curTotal)})` : ""}.
            </p>
          </div>
        )}
        <div className="paste-act">
          <span className="muted">Satu konfirmasi — hasil menjadi proyek baru, bukan menimpa proyek aktif.</span>
          <span className="grow" />
          <button className="btn" data-act="pustaka-cancel" onClick={close}>
            Batalkan
          </button>
          <button
            className="btn primary"
            data-act="pustaka-apply"
            disabled={!preview?.ok || applied}
            title={!preview?.ok ? "Pratinjau belum sah — periksa laporan di atas" : applied ? "Sudah diterapkan sekali" : "Terapkan sebagai proyek salinan baru (satu kali)"}
            onClick={applyOnce}
          >
            Terapkan sebagai salinan baru
          </button>
        </div>
      </div>
    </div>
  );
}
