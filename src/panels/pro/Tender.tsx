"use client";
// Evaluasi Penawaran: RAB sebagai HPS, penawaran peserta diimpor dari Excel/CSV lalu dibandingkan per pekerjaan.
import { useMemo, useState } from "react";
import { Download, FileSpreadsheet, Gavel, Trash2, Upload } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { bidPrice, BOND_PCT, evaluateBids, importBid, LOW_BID_PCT, UNBALANCED_PCT, type Bid, type BidEval, type BidImport, type BidStatus } from "@/domain/pro/bids";
import { costMatrix } from "@/domain/pro/costMatrix";
import { readDelimited, readXlsx } from "@/domain/pro/xlsxRead";
import type { TableCell } from "@/domain/smartWorkbookXlsx";
import { openDialog, toast } from "@/state/app";
import { useProject } from "@/state/project";
import { usePUi } from "@/state/ui";
import { Empty, type PanelProps } from "../common";
import { downloadXlsx, goLine, H, setAnalysis, signed } from "./ui";
import "./pro.css";

const STATUS: Record<BidStatus, [string, string]> = {
  wajar: ["Dalam rentang", "ok"], klarifikasi: [`Di bawah ${LOW_BID_PCT}% HPS`, "warn"], melebihi: ["Melebihi HPS", "err"], kosong: ["Belum ada harga", "err"],
};
const NONE: Bid[] = [];
const PAGE = 300;

export function TenderDoc(_: PanelProps) {
  const p = useProject();
  const bids = p?.analysis?.bids ?? NONE;
  const m = useMemo(() => (p ? costMatrix(p) : null), [p]);
  const ev = useMemo(() => (m ? evaluateBids(m, bids) : null), [m, bids]);
  const [review, setReview] = useState<{ file: string; name: string; r: BidImport } | null>(null);
  const [only, setOnly] = usePUi<"semua" | "timpang" | "kosong">("td.only", "semua");
  const [limit, setLimit] = useState(PAGE);
  const lines = useMemo(() => (m ? m.lines.filter((l) => l.qty > 0) : []), [m]);
  if (!p || !m || !ev) return <Empty icon={Gavel} title="Evaluasi Penawaran">Buka proyek dulu.</Empty>;

  const template = () => downloadXlsx(`Templat penawaran - ${p.info.name}`, [{ name: "Penawaran", widths: [30, 30, 24, 10, 60, 8, 14, 18, 20], freeze: 4, rows: [
    [{ v: "DAFTAR KUANTITAS DAN HARGA", s: "title" }], [{ v: `${p.info.name} · ${p.info.lokasi}`, s: "sub" }], [{ v: "Isi hanya kolom Harga Satuan (kuning), sebelum PPN. Jangan mengubah kolom ID Sistem.", s: "sub" }],
    ["ID Sistem", "Gedung", "RAB", "No", "Uraian Pekerjaan", "Satuan", "Volume", "Harga Satuan", "Jumlah Harga"].map(H),
    ...lines.map((l, i): TableCell[] => [l.key, l.buildingName, l.sheetName, l.no, l.name, l.unit, { v: l.qty, s: "qty" }, { v: null, s: "input" }, { f: `G${i + 5}*H${i + 5}`, v: 0 }]),
    ["", "", "", "", { v: "JUMLAH SEBELUM PPN", s: "total" }, { v: "", s: "total" }, { v: "", s: "total" }, { v: "", s: "total" }, { f: `SUM(I5:I${lines.length + 4})`, v: 0, s: "total" }],
  ] }]);

  const load = async (file: File) => {
    try {
      const xlsx = /\.xlsx$/i.test(file.name);
      const grids = xlsx ? (await readXlsx(new Uint8Array(await file.arrayBuffer()))).map((s) => s.rows) : [readDelimited(await file.text())];
      let best: BidImport | null = null, err = "Berkas tidak berisi lembar";
      for (const g of grids) { const r = importBid(g, m.lines); if (typeof r === "string") { if (!best) err = r; } else if (!best || r.missing < best.missing) best = r; }
      if (!best) return toast(err);
      if (!Object.keys(best.prices).length) return toast("Tidak ada baris yang cocok dengan RAB ini — pastikan kolom Harga Satuan sudah diisi");
      setReview({ file: file.name, name: file.name.replace(/\.[^.]+$/, "").replace(/^templat penawaran\s*-?\s*/i, "") || `Peserta ${bids.length + 1}`, r: best });
    } catch (e) { toast(e instanceof Error ? e.message : "Berkas tidak dapat dibaca"); }
  };
  const save = () => {
    if (!review) return;
    const name = review.name.trim() || `Peserta ${bids.length + 1}`, old = bids.find((b) => b.name.toLowerCase() === name.toLowerCase());
    const bid: Bid = { id: old?.id ?? `B${Date.now().toString(36)}`, name, importedAt: new Date().toISOString(), prices: review.r.prices, stated: review.r.stated };
    if (setAnalysis(old ? `Perbarui penawaran ${name}` : `Impor penawaran ${name}`, { bids: old ? bids.map((b) => (b.id === old.id ? bid : b)) : [...bids, bid] })) { toast(`Penawaran ${name} ${old ? "diperbarui" : "disimpan"}`); setReview(null); }
  };
  const flags = new Map(ev.bids.map((b) => [b.bid.id, new Set(b.unbalanced.map((u) => u.line.key))]));
  const shown = lines.filter((l) => only === "semua" || ev.bids.some((b) => (only === "timpang" ? flags.get(b.bid.id)!.has(l.key) : bidPrice(b.bid, l) === undefined)));
  const picker = (label: string, primary = false) => <label className={cls("btn sm", primary && "primary")}><Upload /> {label}<input type="file" hidden accept=".xlsx,.csv,.txt,.tsv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} /></label>;
  const report = () => downloadXlsx(`Evaluasi penawaran - ${p.info.name}`, [
    { name: "Ringkasan", widths: [34, 8, 22, 12, 22, 14, 22, 12, 22, 26], freeze: 3, rows: [[{ v: `EVALUASI PENAWARAN — ${p.info.name}`, s: "title" }], [{ v: `HPS termasuk PPN Rp ${rp(ev.hps)}`, s: "sub" }], ["Peserta", "Urutan", "Penawaran terkoreksi (Rp)", "% HPS", "Koreksi aritmatik (Rp)", "Tidak ditawar", "Total disetarakan (Rp)", "Timpang", "Jaminan pelaksanaan (Rp)", "Status"].map(H),
      ...ev.bids.map((b): TableCell[] => [b.bid.name, b.rank ? { v: b.rank, s: "text" } : "", b.total, b.pctHps, b.arithmetic, { v: b.missing.length, s: "text" }, b.leveled, { v: b.unbalanced.length, s: "text" }, b.rank ? b.bond : null, STATUS[b.status][0]])] },
    { name: "Per pekerjaan", widths: [30, 24, 10, 56, 8, 14, 18, ...ev.bids.map(() => 18)], freeze: 1, rows: [["Gedung", "RAB", "No", "Uraian", "Satuan", "Volume", "HPS (Rp)", ...ev.bids.map((b) => b.bid.name)].map(H), ...lines.map((l): TableCell[] => [l.buildingName, l.sheetName, l.no, l.name, l.unit, { v: l.qty, s: "qty" }, l.price, ...ev.bids.map((b) => { const x = bidPrice(b.bid, l); return x === undefined ? null : flags.get(b.bid.id)!.has(l.key) ? { v: x, s: "input" as const } : x; })])] },
  ]);

  return (
    <div className="pan">
      <div className="ptool">
        <button className="btn sm" onClick={template}><FileSpreadsheet /> Unduh templat peserta</button>
        {picker("Impor penawaran", true)}
        <span className="grow" />
        {bids.length > 0 && <button className="btn sm" onClick={report}><Download /> Excel</button>}
      </div>
      <div className="pan-body pad">
        {review && <section className="pro-sec" aria-label="Tinjau impor penawaran"><h3>Tinjau: {review.file}</h3>
          <p>{review.r.exact + review.r.byName + review.r.similar.length} pekerjaan cocok · {review.r.missing} pekerjaan RAB tanpa harga · {review.r.unmatched.length} baris tidak dikenali · {review.r.badPrice.length} harga tidak terbaca</p>
          {(review.r.similar.length > 0 || review.r.unmatched.length > 0 || review.r.badPrice.length > 0) && <div className="pro-scroll" style={{ maxHeight: 180 }}><table className="tbl"><thead><tr><th className="num">Baris</th><th>Di berkas</th><th>Hasil</th></tr></thead><tbody>
            {review.r.similar.map((x) => <tr key={`s${x.row}`}><td className="num">{x.row}</td><td>{x.from}</td><td className="pro-hi">Mirip, dicocokkan ke: {x.to}</td></tr>)}
            {review.r.badPrice.map((x) => <tr key={`b${x.row}`}><td className="num">{x.row}</td><td>{x.name}</td><td>Harga tidak terbaca, dilewati</td></tr>)}
            {review.r.unmatched.map((x) => <tr key={`u${x.row}`}><td className="num">{x.row}</td><td>{x.name}</td><td>Tidak ada di RAB, dilewati</td></tr>)}
          </tbody></table></div>}
          <div className="pro-acts"><label className="pro-pair">Nama peserta <input className="pro-txt" style={{ width: 240 }} value={review.name} onChange={(e) => setReview({ ...review, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") save(); }} /></label><button className="btn sm primary" onClick={save}>Simpan penawaran</button><button className="btn sm" onClick={() => setReview(null)}>Batal</button></div>
        </section>}
        {!bids.length ? !review && <Empty icon={Gavel} title="Belum ada penawaran">
          <span>Unduh templat, kirim ke peserta atau subkontraktor, lalu impor berkas yang sudah diisi. Daftar harga buatan sendiri juga bisa dipakai selama ada kolom Uraian dan Harga Satuan.</span>
          <span className="pro-acts"><button className="btn" onClick={template}><FileSpreadsheet /> Unduh templat</button>{picker("Impor penawaran")}</span></Empty> : <>
          <div className="kpi-grid">
            <div><span>HPS (total RAB)</span><b>Rp {rp(ev.hps)}</b><small>termasuk PPN</small></div>
            <div><span>Terendah yang sah</span><b>{(() => { const b = ev.bids.find((x) => x.rank === 1); return b ? `Rp ${rp(b.total)}` : "—"; })()}</b><small>{ev.bids.find((x) => x.rank === 1)?.bid.name ?? "semua melebihi HPS"}</small></div>
            <div><span>Gabungan harga terendah</span><b>{ev.bestMix === null ? "—" : `Rp ${rp(ev.bestMix)}`}</b><small>termurah per pekerjaan, bahan negosiasi</small></div>
          </div>
          <div className="pro-scroll"><table className="tbl"><thead><tr><th className="num">Urutan</th><th>Peserta</th><th className="num">Terkoreksi (Rp)</th><th className="num">% HPS</th><th className="num">Koreksi</th><th className="num">Tidak ditawar</th><th className="num">Disetarakan (Rp)</th><th className="num">Timpang</th><th className="num">Jaminan (Rp)</th><th>Status</th><th /></tr></thead><tbody>
            {[...ev.bids].sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.total - b.total).map((b) => <BidRow key={b.bid.id} b={b} onDelete={() => openDialog({ title: "Hapus penawaran", message: `Hapus penawaran ${b.bid.name} dari proyek ini? Bisa dibatalkan dengan Ctrl+Z.`, okLabel: "Hapus", danger: true, onOk: () => { setAnalysis(`Hapus penawaran ${b.bid.name}`, { bids: bids.filter((x) => x.id !== b.bid.id) }); } })} />)}
          </tbody></table></div>
          <p className="pro-note">Terkoreksi = harga satuan × volume RAB. Disetarakan = item yang tidak ditawar diisi harga HPS. Timpang = harga satuan di atas {UNBALANCED_PCT}% HPS, perlu klarifikasi. Jaminan pelaksanaan {BOND_PCT}% dari nilai kontrak, atau {BOND_PCT}% dari HPS bila penawaran di bawah {LOW_BID_PCT}% HPS. Penetapan pemenang tetap mengikuti dokumen pemilihan.</p>
          <div className="pro-acts"><div className="seg">{([["semua", `Semua (${lines.length})`], ["timpang", "Ada yang timpang"], ["kosong", "Ada yang tidak ditawar"]] as const).map(([k, t]) => <button key={k} className={cls(only === k && "on")} onClick={() => { setOnly(k); setLimit(PAGE); }}>{t}</button>)}</div><span className="muted">{shown.length} baris</span></div>
          <div className="pro-scroll tall"><table className="tbl"><thead><tr><th>No</th><th>Uraian</th><th>Gedung / RAB</th><th className="num">Volume</th><th>Sat</th><th className="num">HPS</th>{ev.bids.map((b) => <th className="num" key={b.bid.id}>{b.bid.name}</th>)}</tr></thead><tbody>
            {shown.slice(0, limit).map((l) => { const ps = ev.bids.map((b) => bidPrice(b.bid, l)), ok = ps.filter((x): x is number => x !== undefined && x > 0), low = ok.length > 1 ? Math.min(...ok) : null; return <tr key={l.key}><td>{l.no}</td><td><button className="pro-link" onClick={() => goLine(l)}>{l.name}</button></td><td className="muted">{l.buildingName === l.sheetName ? l.sheetName : `${l.buildingName} / ${l.sheetName}`}</td><td className="num">{fmt(l.qty, 2)}</td><td>{l.unit}</td><td className="num">{fmt(l.price, 2)}</td>
              {ev.bids.map((b, i) => { const x = ps[i]; return x === undefined ? <td key={b.bid.id} className="num pro-miss">tidak ditawar</td> : <td key={b.bid.id} className={cls("num", flags.get(b.bid.id)!.has(l.key) ? "pro-hi" : x === low && "pro-lo")} title={l.price > 0 ? `${fmt((x / l.price) * 100, 1)}% dari HPS` : undefined}>{fmt(x, 2)}</td>; })}</tr>; })}
            {!shown.length && <tr><td colSpan={6 + ev.bids.length} className="muted">Tidak ada baris untuk saringan ini.</td></tr>}
          </tbody></table></div>
          {shown.length > limit && <button className="btn sm" onClick={() => setLimit(limit + PAGE)}>Tampilkan {Math.min(PAGE, shown.length - limit)} baris lagi</button>}
        </>}
      </div>
    </div>
  );
}

function BidRow({ b, onDelete }: { b: BidEval; onDelete: () => void }) {
  const [t, tone] = STATUS[b.status];
  return <tr><td className="num b">{b.rank ?? "—"}</td><td className="b">{b.bid.name}</td><td className="num">{rp(b.total)}</td><td className="num">{fmt(b.pctHps, 2)}%</td><td className="num" title={b.arithmeticRows ? `${b.arithmeticRows} baris salah kali` : "Tidak ada salah hitung"}>{b.arithmeticRows ? signed(b.arithmetic) : "—"}</td><td className={cls("num", b.missing.length > 0 && "pro-hi")}>{b.missing.length || "—"}</td><td className="num">{rp(b.leveled)}</td><td className={cls("num", b.unbalanced.length > 0 && "pro-hi")}>{b.unbalanced.length || "—"}</td><td className="num">{b.rank ? rp(b.bond) : "—"}</td><td><span className={`chip ${tone}`}>{t}</span></td><td><button className="xbtn" aria-label={`Hapus penawaran ${b.bid.name}`} onClick={onDelete}><Trash2 /></button></td></tr>;
}
