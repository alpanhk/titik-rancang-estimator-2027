"use client";
// Penyimpanan server + riwayat versi, dan Banding Revisi (pengaruh volume vs harga).
import { useEffect, useMemo, useState } from "react";
import { Cloud, CloudAlert, CloudCheck, CloudUpload, Copy, Download, FolderOpen, GitCompare, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { diffRevisions, type DiffKind } from "@/domain/pro/revisionDiff";
import type { Project } from "@/domain/types";
import { openDialog, toast } from "@/state/app";
import { cloudStore, deleteCloud, fetchVersion, listCloud, listVersionsOf, openCloud, restoreInto, saveCloud, startCloudAutosave, switchWorkspaceKey, useCloud, validKey, workspaceKey, type CloudProject, type CloudVersion } from "@/state/cloud";
import { openPanel } from "@/state/layout";
import { importProjectText, projectStore, useProject } from "@/state/project";
import { useStore } from "@/core/store";
import { usePUi } from "@/state/ui";
import { Empty, type PanelProps } from "../common";
import { downloadXlsx, goLine, H, signed } from "./ui";
import "./pro.css";

const when = (t: string | number) => new Date(t).toLocaleString("id-ID", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const say = (r: { message: string }) => toast(r.message);
type Load<T> = { data: T; error?: undefined } | { data?: undefined; error: string } | null;

function useVersions(cloudId: string | undefined): Load<CloudVersion[]> {
  const tick = useCloud((s) => s.tick), [st, setSt] = useState<{ id: string; v: Load<CloudVersion[]> } | null>(null);
  useEffect(() => {
    if (!cloudId) return;
    let live = true;
    void listVersionsOf(cloudId).then((r) => { if (live) setSt({ id: cloudId, v: r.ok ? { data: r.versions } : { error: r.error } }); });
    return () => { live = false; };
  }, [cloudId, tick]);
  return cloudId && st?.id === cloudId ? st.v : null;
}

export function askSaveCloud() {
  openDialog({ title: "Simpan versi ke server", message: "Versi bernama disimpan selamanya dan dapat dibandingkan atau dipulihkan.", fields: [{ key: "label", label: "Nama versi", value: "", placeholder: "mis. Penawaran final" }], okLabel: "Simpan", onOk: (v) => { void saveCloud({ kind: "manual", label: v.label?.trim() }).then(say); } });
}

export function CloudDoc(_: PanelProps) {
  const p = useProject(), auto = useCloud((s) => s.auto), tick = useCloud((s) => s.tick), key = useCloud((s) => s.key);
  const link = useCloud((s) => (p ? s.links[p.id] : undefined)), st = useCloud((s) => (p ? s.status[p.id] : undefined));
  const [list, setList] = useState<Load<CloudProject[]>>(null), [reload, setReload] = useState(0), [busy, setBusy] = useState("");
  const versions = useVersions(link?.cloudId);
  const [, setSrc] = usePUi<string>("bd.src", "");
  useEffect(() => { let live = true; workspaceKey(); void listCloud().then((r) => { if (live) setList(r.ok ? { data: r.projects } : { error: r.error }); }); return () => { live = false; }; }, [tick, key, reload]);
  const act = async (id: string, fn: () => Promise<{ message: string }>) => { setBusy(id); try { say(await fn()); } finally { setBusy(""); } };
  const server = list?.data?.find((x) => x.id === link?.cloudId);
  return (
    <div className="pan">
      <div className="ptool">
        <button className="btn sm primary" disabled={!p || st?.s === "saving"} onClick={askSaveCloud}><CloudUpload /> Simpan versi</button>
        <label className="chk"><input type="checkbox" checked={auto} onChange={(e) => cloudStore.set({ auto: e.target.checked })} /> Simpan otomatis</label>
        <button className="btn sm" onClick={() => setReload((x) => x + 1)}><RefreshCw /> Segarkan</button>
        <span className="grow" />
        <button className="btn sm" onClick={() => openPanel("doc.banding")}><GitCompare /> Banding revisi</button>
      </div>
      <div className="pan-body pad">
        {st?.s === "conflict" && <div className="notice bad"><b>Versi server lebih baru</b> (revisi {st.serverRevision}). Proyek ini diubah dari perangkat lain. Simpan otomatis dihentikan supaya tidak ada yang tertimpa.
          <div className="pro-acts" style={{ marginTop: 6 }}><button className="btn sm" disabled={!server} onClick={() => server && void act("open", () => openCloud(server))}>Buka versi server sebagai salinan</button><button className="btn sm" onClick={() => openDialog({ title: "Timpa versi server", message: "Isi di peramban ini menjadi revisi terbaru. Revisi dari perangkat lain tetap ada di riwayat.", okLabel: "Jadikan revisi terbaru", danger: true, onOk: () => { void saveCloud({ force: true, label: "Menimpa versi lain" }).then(say); } })}>Pakai versi di peramban ini</button></div></div>}
        {st?.s === "error" && <div className="notice bad">{st.msg}</div>}
        <div className="pro-grid">
          <section className="pro-sec" style={{ gridColumn: "1 / -1" }}><h3><Cloud /> Proyek di server</h3>
            {list?.error ? <div className="notice bad">{list.error}</div> : !list?.data ? <p>Memuat…</p> : !list.data.length ? <p>Belum ada. Simpan versi pertama, dan proyek ini bisa dibuka dari perangkat lain dengan kunci ruang kerja yang sama.</p> :
              <div className="pro-scroll"><table className="tbl"><thead><tr><th>Proyek</th><th>Lokasi</th><th className="num">Total (Rp)</th><th className="num">Pekerjaan</th><th className="num">Revisi</th><th>Diperbarui</th><th /></tr></thead><tbody>{list.data.map((x) => <tr key={x.id} className={cls(x.id === link?.cloudId && "pro-now")}><td className="b">{x.name}</td><td className="muted">{x.location}</td><td className="num">{rp(x.total)}</td><td className="num">{x.itemCount}</td><td className="num">{x.revision}</td><td>{when(x.updatedAt)}</td><td><span className="pro-pair"><button className="btn sm" disabled={!!busy || (x.id === link?.cloudId && x.revision === link.revision)} onClick={() => void act(x.id, () => openCloud(x))}><FolderOpen /> {x.id === link?.cloudId && x.revision === link.revision ? "Terbuka" : "Buka"}</button><button className="xbtn" aria-label={`Hapus ${x.name} dari server`} onClick={() => openDialog({ title: "Hapus dari server", message: `Hapus "${x.name}" beserta seluruh riwayat versinya dari server? Tidak dapat dibatalkan. Salinan di peramban ini tetap ada.`, okLabel: "Hapus permanen", danger: true, onOk: () => { void deleteCloud(x.id).then((r) => toast(r.ok ? "Dihapus dari server" : r.error)); } })}><Trash2 /></button></span></td></tr>)}</tbody></table></div>}
          </section>
          <section className="pro-sec" style={{ gridColumn: "1 / -1" }}><h3>Riwayat versi: {p?.info.name ?? "—"}</h3>
            {!link ? <p>Proyek yang terbuka belum disimpan ke server.</p> : versions?.error ? <div className="notice bad">{versions.error}</div> : !versions?.data ? <p>Memuat…</p> :
              <div className="pro-scroll tall"><table className="tbl"><thead><tr><th className="num">Revisi</th><th>Nama</th><th>Waktu</th><th className="num">Total (Rp)</th><th className="num">Selisih</th><th /></tr></thead><tbody>{versions.data.map((v, i, a) => { const prev = a[i + 1], label = v.label || (v.kind === "auto" ? "Otomatis" : "Tanpa nama"), full = `revisi ${v.revision}${v.label ? ` "${v.label}"` : ""}`; return <tr key={v.id}><td className="num">{v.revision}</td><td className={cls(v.kind === "manual" ? "b" : "muted")}>{label}</td><td>{when(v.createdAt)}</td><td className="num">{rp(v.total)}</td><td className="num">{prev ? signed(v.total - prev.total) : "—"}</td><td><span className="pro-pair">
                <button className="btn sm" onClick={() => { setSrc(`v:${v.id}`); openPanel("doc.banding"); }}><GitCompare /> Banding</button>
                <button className="btn sm" disabled={!!busy} onClick={() => void act(v.id, async () => { const r = await fetchVersion(v.id); return r.ok ? restoreInto(r.project, full) : { message: r.error }; })}><RotateCcw /> Pulihkan</button>
                <button className="btn sm" disabled={!!busy} onClick={() => void act(v.id, async () => { const r = await fetchVersion(v.id); return r.ok ? importProjectText(r.text) : { message: r.error }; })}><Copy /> Salinan</button></span></td></tr>; })}</tbody></table></div>}
            <p>25 versi otomatis terakhir disimpan. Versi bernama tidak pernah dihapus otomatis.</p>
          </section>
          <section className="pro-sec" style={{ gridColumn: "1 / -1" }}><h3>Kunci ruang kerja</h3><p>Siapa pun yang memegang kunci ini dapat membuka, mengubah, dan menghapus proyek di atas. Simpan di tempat aman: kunci yang hilang tidak dapat dipulihkan.</p>
            <div className="pro-acts"><span className="pro-key">{key || "…"}</span><button className="btn sm" onClick={() => { navigator.clipboard?.writeText(workspaceKey()).then(() => toast("Kunci disalin"), () => toast("Peramban menolak akses papan klip — pilih teks kunci lalu salin")); }}><Copy /> Salin</button>
              <button className="btn sm" onClick={() => openDialog({ title: "Pakai kunci lain", message: "Masukkan kunci dari perangkat lain. Catat dulu kunci sekarang bila masih diperlukan. Proyek di peramban ini tidak hilang.", fields: [{ key: "k", label: "Kunci", value: "", placeholder: "XXXXX-XXXXX-…" }], okLabel: "Pakai kunci ini", onOk: (v) => { toast(validKey((v.k ?? "").trim()) && switchWorkspaceKey(v.k) ? "Ruang kerja diganti" : "Kunci tidak sah — periksa kembali"); } })}>Pakai kunci lain</button></div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Penanda status server pada bilah bawah. */
export function CloudChip() {
  const p = useProject(), link = useCloud((s) => (p ? s.links[p.id] : undefined)), st = useCloud((s) => (p ? s.status[p.id]?.s : undefined));
  useEffect(startCloudAutosave, []);
  const [t, tone, I] = !p ? ["Server", "", Cloud] as const : st === "conflict" ? ["Konflik versi server", "err", CloudAlert] as const : st === "error" ? ["Gagal ke server", "warn", CloudAlert] as const : st === "saving" ? ["Menyimpan ke server…", "", CloudUpload] as const : link ? [`Server · revisi ${link.revision}`, "ok", CloudCheck] as const : ["Belum di server", "", Cloud] as const;
  return <button type="button" className={cls("sb link", tone)} data-sb="cloud" title="Penyimpanan server dan riwayat versi" onClick={() => openPanel("doc.cloud")}><I />{t}</button>;
}

/* ---------- Banding revisi ---------- */
const KIND: Record<DiffKind, [string, string]> = { ubah: ["Berubah", ""], baru: ["Baru", "ok"], hapus: ["Dihapus", "err"] };

export function BandingDoc(_: PanelProps) {
  const p = useProject(), projects = useStore(projectStore, (s) => s.projects), order = useStore(projectStore, (s) => s.order);
  const [src, setSrc] = usePUi<string>("bd.src", ""), [only, setOnly] = usePUi<DiffKind | "">("bd.only", "");
  const link = useCloud((s) => (p ? s.links[p.id] : undefined)), versions = useVersions(link?.cloudId);
  const [ver, setVer] = useState<{ id: string; p?: Project; error?: string } | null>(null);
  const vid = src.startsWith("v:") ? src.slice(2) : "";
  useEffect(() => {
    if (!vid) return;
    let live = true;
    void fetchVersion(vid).then((r) => { if (live) setVer(r.ok ? { id: vid, p: r.project } : { id: vid, error: r.error }); });
    return () => { live = false; };
  }, [vid]);
  const base = src.startsWith("p:") ? projects[src.slice(2)] : vid && ver?.id === vid ? ver.p : undefined;
  const d = useMemo(() => (base && p ? diffRevisions(base, p) : null), [base, p]);
  if (!p) return <Empty icon={GitCompare} title="Banding Revisi">Buka proyek dulu.</Empty>;
  const others = [...new Set(order)].filter((id) => id !== p.id && projects[id]);
  const vname = versions?.data?.find((v) => v.id === vid), title = vname ? `Revisi ${vname.revision}${vname.label ? ` · ${vname.label}` : ""}` : base?.info.name ?? "";
  const rows = d ? d.rows.filter((r) => !only || r.kind === only) : [];
  const q = (x: number | undefined, dg = 2) => (x === undefined ? "—" : fmt(x, dg));
  return (
    <div className="pan">
      <div className="ptool">
        <label className="pro-pair">Bandingkan dengan <select className="pro-txt" style={{ maxWidth: 340 }} value={src} onChange={(e) => setSrc(e.target.value)}>
          <option value="">Pilih pembanding…</option>
          {versions?.data && versions.data.length > 0 && <optgroup label="Versi di server">{versions.data.map((v) => <option key={v.id} value={`v:${v.id}`}>Revisi {v.revision} · {v.label || (v.kind === "auto" ? "Otomatis" : "Tanpa nama")} · {when(v.createdAt)}</option>)}</optgroup>}
          {others.length > 0 && <optgroup label="Proyek di peramban ini">{others.map((id) => <option key={id} value={`p:${id}`}>{projects[id].info.name}</option>)}</optgroup>}
        </select></label>
        <span className="grow" />
        {d && <button className="btn sm" onClick={() => downloadXlsx(`Banding revisi - ${p.info.name}`, [{ name: "Banding", widths: [12, 30, 24, 10, 56, 8, 14, 14, 18, 18, 20, 20, 20, 20, 20], freeze: 3, rows: [[{ v: `BANDING REVISI — ${p.info.name}`, s: "title" }], [{ v: `Sebelum: ${title}. Nilai sebelum PPN.`, s: "sub" }], ["Perubahan", "Gedung", "RAB", "No", "Uraian", "Satuan", "Volume lama", "Volume baru", "Harga lama", "Harga baru", "Jumlah lama", "Jumlah baru", "Pengaruh volume", "Pengaruh harga", "Selisih"].map(H),
          ...d.rows.map((r) => { const l = (r.after ?? r.before)!; return [KIND[r.kind][0], l.buildingName, l.sheetName, l.no, l.name, l.unit, { v: r.before?.qty ?? null, s: "qty" as const }, { v: r.after?.qty ?? null, s: "qty" as const }, r.before?.price ?? null, r.after?.price ?? null, r.before?.total ?? null, r.after?.total ?? null, r.volume, r.price, r.delta]; })] }])}><Download /> Excel</button>}
      </div>
      <div className="pan-body pad">
        {!src ? <Empty icon={GitCompare} title="Pilih pembanding">{versions?.data?.length || others.length ? "Pilih versi atau proyek lain di atas. Yang sedang terbuka dianggap sebagai revisi baru." : <><span>Belum ada versi untuk dibandingkan.</span><button className="btn" onClick={() => openPanel("doc.cloud")}>Simpan versi pertama</button></>}</Empty>
          : vid && ver?.id === vid && ver.error ? <div className="notice bad">{ver.error}</div>
          : !d ? <p className="pro-note">{src.startsWith("p:") ? "Proyek pembanding sudah tidak ada." : "Memuat versi…"}</p> : <>
          <div className="kpi-grid">
            <div><span>Sebelum · {title}</span><b>Rp {rp(d.grandBefore)}</b><small>termasuk PPN</small></div>
            <div><span>Sekarang</span><b>Rp {rp(d.grandAfter)}</b><small>{signed(d.grandBefore ? (d.grandAfter / d.grandBefore - 1) * 100 : 0, 2)}%</small></div>
            <div><span>Karena volume</span><b>{signed(d.volume)}</b></div><div><span>Karena harga</span><b>{signed(d.price)}</b></div>
            <div><span>Pekerjaan baru</span><b>{signed(d.added)}</b></div><div><span>Pekerjaan dihapus</span><b>{signed(d.removed)}</b></div>
          </div>
          <p className="pro-note">Selisih sebelum PPN Rp {signed(d.delta)} = volume + harga + baru + dihapus.</p>
          <div className="pro-acts"><div className="seg">{([["", `Semua (${d.rows.length})`], ["ubah", "Berubah"], ["baru", "Baru"], ["hapus", "Dihapus"]] as const).map(([k, t]) => <button key={k} className={cls(only === k && "on")} onClick={() => setOnly(k)}>{t}{k && ` (${d.rows.filter((r) => r.kind === k).length})`}</button>)}</div><span className="muted">{d.same} pekerjaan tidak berubah</span></div>
          <div className="pro-scroll"><table className="tbl"><thead><tr><th>Perubahan</th><th>Uraian</th><th>Gedung / RAB</th><th className="num">Volume lama</th><th className="num">Volume baru</th><th className="num">Harga lama</th><th className="num">Harga baru</th><th className="num">Pengaruh volume</th><th className="num">Pengaruh harga</th><th className="num">Selisih (Rp)</th></tr></thead><tbody>
            {rows.slice(0, 500).map((r) => { const l = (r.after ?? r.before)!; return <tr key={r.key}><td><span className={`chip ${KIND[r.kind][1]}`}>{KIND[r.kind][0]}</span></td><td>{r.after ? <button className="pro-link" onClick={() => goLine(r.after!)}>{l.name}</button> : l.name}{r.renamed && r.before!.name !== l.name && <div className="muted small">semula: {r.before!.name}</div>}</td><td className="muted">{l.buildingName === l.sheetName ? l.sheetName : `${l.buildingName} / ${l.sheetName}`}</td><td className="num">{q(r.before?.qty)}</td><td className="num">{q(r.after?.qty)}</td><td className="num">{q(r.before?.price)}</td><td className="num">{q(r.after?.price)}</td><td className="num">{r.kind === "ubah" ? signed(r.volume) : "—"}</td><td className="num">{r.kind === "ubah" ? signed(r.price) : "—"}</td><td className={cls("num b", r.delta > 0 ? "bad" : "good")}>{signed(r.delta)}</td></tr>; })}
            {!rows.length && <tr><td colSpan={10} className="muted">{d.rows.length ? "Tidak ada baris untuk saringan ini." : "Tidak ada perbedaan."}</td></tr>}
          </tbody></table></div>
          {rows.length > 500 && <p className="pro-note">Menampilkan 500 dari {rows.length} baris. Unduhan Excel memuat semuanya.</p>}
        </>}
      </div>
    </div>
  );
}
