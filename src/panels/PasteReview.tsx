"use client";
// Pratinjau impor tempelan Excel (P0-01 / N1). Tidak ada perubahan data sebelum pengguna menekan tombol terapkan.
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, CircleSlash, ClipboardPaste, TriangleAlert, X } from "lucide-react";
import { cls } from "@/core/cls";
import { rp } from "@/core/format";
import { useStore } from "@/core/store";
import { compute } from "@/domain/compute";
import { appStore } from "@/state/app";
import { getProject } from "@/state/project";
import { getSel } from "@/state/ui";
import { analyzePaste, applyPasteRows } from "./rabActions";
import { pastePreviewTotals, pasteRowSubtotal, recheckPasteRow, type PasteAnalysis, type PasteRow } from "./gridIO";

function StatusIcon({ s }: { s: PasteRow["status"] }) {
  if (s === "ok") return <CircleCheck className="ok" />;
  if (s === "warn") return <TriangleAlert className="warn" />;
  if (s === "error") return <CircleAlert className="err" />;
  return <CircleSlash className="muted" />;
}

export function PasteReview() {
  const a = useStore(appStore, (s) => s.paste);
  if (!a) return null;
  // key per analisis: analisis baru = remount bersih (tanpa setState saat render / render ganda).
  return <PasteReviewInner key={a.id} analysis={a} />;
}

function PasteReviewInner({ analysis: a }: { analysis: PasteAnalysis }) {
  // Periksa ulang terhadap proyek aktif: analisis dari jalur mana pun (termasuk impor CSV)
  // memakai himpunan pencarian bersama yang sama dengan pemilih sel.
  const [rows, setRows] = useState<PasteRow[]>(() => a.rows.map((r) => recheckPasteRow({ ...r }, getProject())));
  const [rawInput, setRawInput] = useState("");
  const [clipMsg, setClipMsg] = useState<string | null>(null);
  const prevFocus = useRef<HTMLElement | null>(null);
  const close = () => appStore.set({ paste: null });
  // Reset untuk analisis baru dilakukan induk lewat key={a.id} (remount),
  // bukan setState-during-render di sini.

  const p = getProject();
  const c = useMemo(() => (p ? compute(p) : null), [p]);
  const targetRow = c && getSel() ? c.byId.get(getSel()!) : undefined;
  const manual = a.rows.length === 0 && rows.length === 0;

  const errs = rows.filter((r) => r.status === "error" && !r.skip);
  const warns = rows.filter((r) => r.status === "warn" && !r.skip);
  const appliable = rows.filter((r) => !r.skip && r.status !== "error" && r.status !== "empty");
  const empties = rows.filter((r) => r.status === "empty");

  // Subtotal hanya menjumlahkan baris yang harganya valid; baris tanpa harga valid adalah
  // draf beralasan (bukan Rp0) dan totalnya tidak pernah disajikan sebagai final (R5).
  const totals = pastePreviewTotals(rows, p);
  const previewTotal = totals.knownTotal;

  const parseRaw = (text: string) => {
    // Himpunan kode sama dengan pemilih sel: master + customAhsp proyek aktif.
    const res = analyzePaste(text, getProject());
    if (!res.rows.length || res.rows.every((r) => r.status === "empty")) return;
    setRows(res.rows.map((r) => ({ ...r })));
  };

  // Baca clipboard HANYA dari tombol eksplisit ini — tidak pernah otomatis saat dialog dibuka.
  // Hasil kosong/tidak terbaca divalidasi dan dilaporkan; input manual + Ctrl+V tetap terpisah.
  const readClipboard = async () => {
    try {
      if (!navigator.clipboard?.readText) throw new Error("unsupported");
      const text = await navigator.clipboard.readText();
      if (!text?.trim()) {
        setClipMsg("Clipboard kosong — salin dulu baris dari Excel, atau ketik manual pada kotak di bawah.");
        return;
      }
      const res = analyzePaste(text, getProject());
      if (!res.rows.length || res.rows.every((r) => r.status === "empty")) {
        setClipMsg("Clipboard tidak berisi baris data — periksa salinan Excel Anda, atau ketik manual pada kotak di bawah.");
        return;
      }
      setClipMsg(null);
      setRawInput(text);
      parseRaw(text);
    } catch {
      setClipMsg("Clipboard tidak dapat dibaca (izin browser ditolak) — gunakan Ctrl+V pada kotak manual di bawah.");
    }
  };

  const boxRef = useRef<HTMLDivElement>(null);
  const applied = useRef(false);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    prevFocus.current = prev;
    boxRef.current?.querySelector<HTMLElement>("[data-paste-raw], input:not(:disabled), [data-act='paste-apply']:not(:disabled), [data-act='paste-cancel']")?.focus({ preventScroll: true });
    return () => {
      if (applied.current) {
        if (prev && prev.isConnected && prev.closest(".rab-scroll")) setTimeout(() => prev.focus({ preventScroll: true }), 0);
        else setTimeout(() => document.querySelector<HTMLElement>(".rab-scroll")?.focus({ preventScroll: true }), 0);
        return;
      }
      if (prev && prev.isConnected) setTimeout(() => prev.focus({ preventScroll: true }), 0);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Tab" && boxRef.current) {
        const focusables = Array.from(boxRef.current.querySelectorAll<HTMLElement>("input:not(:disabled), textarea:not(:disabled), button:not(:disabled), select:not(:disabled)"));
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        const curErr = rows.some((r) => r.status === "error" && !r.skip);
        const curOk = rows.some((r) => !r.skip && r.status !== "error" && r.status !== "empty");
        if (!curErr && curOk) {
          e.preventDefault();
          e.stopPropagation();
          applied.current = true;
          applyPasteRows(rows, getSel());
          close();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [rows]);

  const patch = (i: number, pt: Partial<PasteRow>, recheck = false) =>
    setRows((rs) =>
      rs.map((r, j) => {
        if (j !== i) return r;
        const merged = { ...r, ...pt };
        return recheck ? recheckPasteRow(merged, getProject()) : merged;
      }),
    );

  return (
    <div className="dlg-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={boxRef} className="paste" role="dialog" aria-modal="true" aria-labelledby="paste-title" onKeyDown={(e) => e.stopPropagation()}>
        <div className="paste-h">
          <b id="paste-title">Pratinjau Tempel dari Excel</b>
          {!manual && (
            <span className="paste-sum">
              {appliable.length} siap · {warns.length} peringatan · <b className={cls(errs.length > 0 && "err-t")}>{errs.length} bermasalah</b> · {empties.length} kosong
              {totals.draftCount > 0 && <> · <b data-paste-draft>{totals.draftCount} draf belum terhitung</b></>}
            </span>
          )}
          <button className="iconbtn" style={{ marginLeft: "auto" }} aria-label="Batalkan pratinjau tempel" title="Batalkan tanpa mengubah apa pun (Esc)" onClick={close}>
            <X />
          </button>
        </div>

        {manual ? (
          <div className="paste-manual">
            <div className="paste-ok">
              <ClipboardPaste />
              <span>
                Dua cara terpisah: tekan <b>Baca Clipboard</b> untuk membaca salinan Excel secara eksplisit, atau tempel (<b>Ctrl+V</b>) / ketik manual pada kotak di bawah (urutan kolom: <b>Uraian · Satuan · Volume · Harga satuan · Kode AHSP</b>, dipisah tab; awalan <code>Rp</code> pada harga didukung).
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "0 12px" }}>
              <button type="button" className="btn" data-act="paste-read-clipboard" onClick={readClipboard} aria-label="Baca Clipboard secara eksplisit">
                <ClipboardPaste /> Baca Clipboard
              </button>
              <span className="muted">Clipboard hanya dibaca saat tombol ini ditekan.</span>
            </div>
            {clipMsg && (
              <div className="paste-warn" role="alert">
                <TriangleAlert />
                <span>{clipMsg}</span>
              </div>
            )}
            <textarea
              className="paste-ta"
              data-paste-raw
              aria-label="Tempel manual baris Excel (Ctrl+V)"
              rows={7}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              onPaste={(e) => {
                const t = e.clipboardData.getData("text/plain");
                if (t) {
                  setRawInput(t);
                  setTimeout(() => parseRaw(t), 0);
                }
              }}
              placeholder={"Contoh:\nGalian tanah ujian\tm³\t45\t85000\nCor sloof ujian\tm³\t6\t1100000"}
            />
          </div>
        ) : (
          <>
            {errs.length > 0 || warns.length > 0 ? (
              <div className="paste-warn">
                <TriangleAlert />
                <span>
                  Kolom sumber dipetakan <b>Uraian · Satuan · Volume · Harga satuan · Kode AHSP</b>. Baris bermasalah <b>tidak</b> akan masuk ke RAB kecuali
                  diperbaiki atau Anda menekan <b>Lewati baris bermasalah</b>. Seluruh batch menjadi satu transaksi (Ctrl+Z membatalkan semuanya).
                  {totals.draftCount > 0 && <> Jumlah baris tanpa harga valid ditandai <b>— draf</b> dan tidak masuk subtotal diketahui di bawah.</>}
                </span>
              </div>
            ) : (
              <div className="paste-ok">
                <CircleCheck className="ok" />
                <span>
                  <b>{appliable.length} baris siap diterapkan</b> (
                  {totals.draftCount > 0 ? (
                    <>subtotal diketahui <b>Rp {rp(previewTotal)}</b> sebelum PPN — <b>draf</b>, belum termasuk {totals.draftCount} baris tanpa harga valid</>
                  ) : (
                    <>estimasi <b>Rp {rp(previewTotal)}</b> sebelum PPN</>
                  )}
                  )
                  {rows.some((r) => r.group !== undefined && !r.skip) ? " — ditambahkan di akhir RAB beserta babnya" : targetRow ? ` — disisipkan setelah ${targetRow.no || targetRow.path} ${targetRow.name}` : ""}.
                  {(p?.info.overhead ?? 0) + (p?.info.profit ?? 0) > 0 && appliable.some((r) => r.price !== null && !r.ahsp) && <> Harga langsung sudah ditambah overhead &amp; profit {(p?.info.overhead ?? 0) + (p?.info.profit ?? 0)}% dalam hitungan ini.</>}
                  {" "}Batal / Esc tidak mengubah data; setelah diterapkan dapat dibatalkan dengan <b>satu kali Ctrl+Z</b>.
                </span>
              </div>
            )}
            <div className="paste-body">
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 26 }}>#</th>
                    <th style={{ width: 26 }}></th>
                    <th>Uraian</th>
                    <th style={{ width: 48 }}>Sat</th>
                    <th className="num" style={{ width: 96 }}>Volume</th>
                    <th className="num" style={{ width: 126 }}>Harga Satuan</th>
                    <th className="num" style={{ width: 126 }}>Jumlah (Rp)</th>
                    <th style={{ width: 78 }}>AHSP</th>
                    <th>Keterangan</th>
                    <th style={{ width: 52 }}>Lewati</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const sub = pasteRowSubtotal(r, p);
                    return (
                      <tr key={i} className={cls(r.status === "error" && "bad", r.skip && "skipped")}>
                        <td className="muted">{r.n}</td>
                        <td>
                          <StatusIcon s={r.status} />
                        </td>
                        <td>
                          <input className="pi" aria-label={`Baris ${r.n} uraian`} value={r.name} onChange={(e) => patch(i, { name: e.target.value }, true)} />
                        </td>
                        <td>
                          <input className="pi" aria-label={`Baris ${r.n} satuan`} value={r.unit} onChange={(e) => patch(i, { unit: e.target.value })} />
                        </td>
                        <td>
                          <input className={cls("pi num", r.volErr && "badc")} aria-label={`Baris ${r.n} volume`} aria-invalid={!!r.volErr} value={r.volRaw} title={r.volErr} onChange={(e) => patch(i, { volRaw: e.target.value }, true)} />
                        </td>
                        <td>
                          <input className={cls("pi num", r.priceErr && "badc")} aria-label={`Baris ${r.n} harga satuan`} aria-invalid={!!r.priceErr} value={r.priceRaw} title={r.priceErr} onChange={(e) => patch(i, { priceRaw: e.target.value }, true)} />
                        </td>
                        <td className="num muted" style={{ fontVariantNumeric: "tabular-nums" }} title={sub.reason}>
                          {sub.amount === null ? (sub.draft ? "— draf" : "—") : rp(sub.amount)}
                        </td>
                        <td>
                          <input className={cls("pi", r.ahspUnknown && "badc")} aria-label={`Baris ${r.n} kode AHSP`} value={r.ahsp} title={r.ahspUnknown ? "Tidak ada di database proyek — kode tetap disimpan bila diterapkan" : r.ahspOrigin ? `AHSP ${r.ahspOrigin} dikenali pada pencarian bersama` : "Kode AHSP"} onChange={(e) => patch(i, { ahsp: e.target.value.toUpperCase() }, true)} />
                        </td>
                        <td className="why">{r.reason.join("; ")}{r.ahspOrigin ? `${r.reason.length ? " · " : ""}AHSP ${r.ahspOrigin} dikenali` : ""}{sub.draft && sub.reason && !r.reason.some((m) => m === sub.reason) ? `${r.reason.length || r.ahspOrigin ? " · " : ""}${sub.reason}` : ""}</td>
                        <td className="skipc">
                          <input type="checkbox" aria-label={`Lewati baris ${r.n}`} checked={r.skip} onChange={(e) => patch(i, { skip: e.target.checked })} title={r.status === "error" ? "Baris bermasalah: wajib dilewati atau diperbaiki" : "Lewati baris ini"} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={6} className="num">
                      {totals.draftCount > 0 ? (
                        <><b>Subtotal diketahui — draf</b> ({totals.knownCount} dari {appliable.length} baris diterapkan)</>
                      ) : (
                        <b>Total baris diterapkan ({appliable.length})</b>
                      )}
                    </td>
                    <td className="num"><b data-paste-total>Rp {rp(previewTotal)}</b></td>
                    <td colSpan={3} className="muted">
                      {totals.draftCount > 0 ? `sebelum PPN · draf: ${totals.draftCount} baris belum terhitung (harga belum valid)` : "sebelum PPN"}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}

        <div className="paste-act">
          {!manual && rows.some((r) => r.status === "error") && (
            <label className="chk">
              <input
                type="checkbox"
                checked={rows.every((r) => (r.status === "error" ? r.skip : true))}
                onChange={(e) => {
                  const want = e.target.checked;
                  setRows((rs) => rs.map((r) => (r.status === "error" ? { ...r, skip: want } : r)));
                }}
              />{" "}
              Lewati semua baris bermasalah
            </label>
          )}
          <span className="grow" />
          <button className="btn" data-act="paste-cancel" onClick={close}>
            Batalkan
          </button>
          {manual ? (
            <button className="btn primary" disabled={!rawInput.trim()} onClick={() => parseRaw(rawInput)}>
              Periksa &amp; Pratinjau
            </button>
          ) : (
            <button
              className="btn primary"
              data-act="paste-apply"
              disabled={appliable.length === 0 || errs.length > 0}
              title={errs.length > 0 ? "Masih ada baris bermasalah yang akan mengubah anggaran — perbaiki atau lewati barisnya" : `Terapkan ${appliable.length} baris sebagai satu transaksi (Ctrl+Enter)`}
              onClick={() => {
                if (errs.length > 0) return;
                applied.current = true;
                applyPasteRows(rows, getSel());
                close();
              }}
            >
              Terapkan {appliable.length} baris
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
