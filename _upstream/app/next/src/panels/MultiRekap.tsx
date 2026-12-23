"use client";
// MULTI-REKAP (O4) — panel rekap dinamis Multi-RAB.
// Kontrak UI O2: satu props {p: Project}; komponen mengurus state sendiri.
// Panel ini READ-ONLY terhadap data proyek: opsi level adalah pratinjau lokal yang
// dipersist per id proyek di localStorage, tidak pernah menulis ke berkas proyek.
import { useMemo, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ChevronRight, RotateCcw, Sigma } from "lucide-react";
import {
  babRekapO,
  formatAngkaO,
  formatRupiahO,
  nodeListRekapO,
  rekapOpsiO,
  sheetsRekapO,
  type RekapLevelO,
  type RekapOptionsO,
  type RekapRowO,
} from "@/domain/rekapO";
import type { Project } from "@/domain/types";

const OPSI_KEY = "multi.rekap.opsi.v1";

function bacaOpsi(id: string): RekapOptionsO {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(`${OPSI_KEY}:${id}`) : null;
    if (!raw) return {};
    const v = JSON.parse(raw) as Record<string, unknown>;
    const level = (x: unknown): RekapLevelO | undefined => (x === "sheet" || x === "lokasi" || x === "gedung" || x === "proyek" ? x : undefined);
    const num = (x: unknown): number | undefined => (typeof x === "number" && isFinite(x) ? x : undefined);
    return {
      ppnLevel: level(v.ppnLevel),
      overheadLevel: level(v.overheadLevel),
      profitLevel: level(v.profitLevel),
      roundingLevel: level(v.roundingLevel),
      rounding: num(v.rounding),
      roundDown: typeof v.roundDown === "boolean" ? v.roundDown : undefined,
    };
  } catch {
    return {};
  }
}

function simpanOpsi(id: string, o: RekapOptionsO): void {
  try {
    if (typeof localStorage === "undefined") return;
    const bersih: Record<string, unknown> = {};
    for (const k of ["ppnLevel", "overheadLevel", "profitLevel", "roundingLevel", "rounding", "roundDown"] as const) {
      if (o[k] !== undefined) bersih[k] = o[k];
    }
    if (Object.keys(bersih).length) localStorage.setItem(`${OPSI_KEY}:${id}`, JSON.stringify(bersih));
    else localStorage.removeItem(`${OPSI_KEY}:${id}`);
  } catch {
    /* penyimpanan lokal penuh/diblokir: pratinjau tetap jalan tanpa persistensi */
  }
}

const LEVEL_LABEL: Record<RekapLevelO, string> = {
  sheet: "Per RAB (bawaan)",
  gedung: "Per gedung",
  lokasi: "Per lokasi",
  proyek: "Sekali proyek",
};

// Opsi = sistem eksternal (localStorage) yang dilanggan lewat useSyncExternalStore:
// tidak ada setState di dalam effect, dan snapshot server (default) aman saat hidrasi.
const EMPTY_OPSI: RekapOptionsO = {};
const opsiSnapshotCache = new Map<string, RekapOptionsO>();
const opsiListeners = new Set<() => void>();
function opsiSnapshot(id: string): RekapOptionsO {
  let v = opsiSnapshotCache.get(id);
  if (!v) {
    v = bacaOpsi(id);
    opsiSnapshotCache.set(id, v);
  }
  return v;
}
function opsiServerSnapshot(): RekapOptionsO {
  return EMPTY_OPSI;
}
function subscribeOpsi(cb: () => void): () => void {
  opsiListeners.add(cb);
  return () => opsiListeners.delete(cb);
}
function tulisOpsi(id: string, o: RekapOptionsO): void {
  opsiSnapshotCache.set(id, o);
  simpanOpsi(id, o);
  for (const l of opsiListeners) l();
}

function StatusBadge({ status }: { status: RekapRowO["status"] }) {
  const map: Record<string, { t: string; c: string; b: string }> = {
    ok: { t: "OK", c: "#1d5e33", b: "#e6f4ea" },
    grup: { t: "GRUP", c: "#44506a", b: "#eef1f6" },
    kosong: { t: "KOSONG", c: "#6b5b12", b: "#fff7db" },
    "belum-lengkap": { t: "BELUM LENGKAP", c: "#7a1d1d", b: "#fff1f1" },
    "tanpa-sheet": { t: "TANPA RAB", c: "#7a1d1d", b: "#fff1f1" },
    gagal: { t: "GAGAL", c: "#fff", b: "#a11d1d" },
  };
  const s = map[status ?? "ok"] ?? map.ok;
  return (
    <span style={{ display: "inline-block", padding: "1px 6px", borderRadius: 8, fontSize: 10.5, fontWeight: 600, color: s.c, background: s.b, whiteSpace: "nowrap" }}>
      {s.t}
    </span>
  );
}

function PilihLevel({ id, label, value, onChange }: { id: string; label: string; value: RekapLevelO; onChange: (v: RekapLevelO) => void }) {
  return (
    <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
      {label}
      <select className="ni" data-testid={id} aria-label={`Level ${label}`} value={value} onChange={(e) => onChange(e.target.value as RekapLevelO)}>
        {(["sheet", "gedung", "lokasi", "proyek"] as RekapLevelO[]).map((l) => (
          <option key={l} value={l}>
            {LEVEL_LABEL[l]}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * Panel rekap Multi-RAB. Menerima satu proyek aktif (bidang root = sheet aktif);
 * seluruh cabang nonaktif dibaca dari multiRab.sheets bila ada.
 */
export function MultiRekap({ p }: { p: Project }) {
  const opsi = useSyncExternalStore(subscribeOpsi, () => opsiSnapshot(p.id), opsiServerSnapshot);
  // Navigasi ditandai id proyek: berpindah proyek otomatis kembali ke seluruh proyek
  // tanpa effect setState.
  const [nav, setNav] = useState<{ pid: string; rootId?: string; bab?: string | null }>({ pid: p.id });
  const cur = nav.pid === p.id ? nav : { pid: p.id };
  const rootId = cur.rootId;
  const babTerbuka = cur.bab ?? null;
  const setRootId = (id: string | undefined) => setNav({ pid: p.id, rootId: id, bab: null });
  const setBabTerbuka = (fn: (x: string | null) => string | null) =>
    setNav((n) => {
      const base = n.pid === p.id ? n : { pid: p.id };
      return { ...base, bab: fn(base.bab ?? null) };
    });

  const ubah = (patch: Partial<RekapOptionsO>) => {
    tulisOpsi(p.id, { ...opsi, ...patch });
  };

  const nodes = useMemo(() => nodeListRekapO(p), [p]);
  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  // Pilihan cepat memakai metadata pohon yang sudah ada: RAB aktif dan gedung leluhurnya.
  const activeRabId = useMemo(() => {
    const ids = new Set(nodes.map((n) => n.id));
    const candidate = p.multiRab?.activeId || nodes[0]?.id;
    return candidate && ids.has(candidate) ? candidate : nodes[0]?.id;
  }, [nodes, p.multiRab]);
  const gedungAktifId = useMemo(() => {
    let cur = activeRabId ? nodeMap.get(activeRabId) : undefined;
    while (cur) {
      if (cur.kind === "gedung") return cur.id;
      cur = cur.parentId ? nodeMap.get(cur.parentId) : undefined;
    }
    return null;
  }, [activeRabId, nodeMap]);
  const hasil = useMemo(() => rekapOpsiO(p, rootId, opsi), [p, rootId, opsi]);
  const bab = useMemo(() => babRekapO(p, rootId), [p, rootId]);
  const lingkup = useMemo(() => sheetsRekapO(p, rootId), [p, rootId]);

  const ppnLevel = hasil.level.ppn;
  const ohLevel = hasil.level.overhead;
  const prLevel = hasil.level.profit;
  const rndLevel = hasil.level.pembulatan;
  const adaOpsi = ppnLevel !== "sheet" || ohLevel !== "sheet" || prLevel !== "sheet" || rndLevel !== "sheet";
  const near = (a: number, b: number): boolean =>
    Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 0.01 + 1e-12 * Math.max(Math.abs(a), Math.abs(b));
  const lingkupCocok = !hasil.preview && lingkup.sheets === hasil.sheetCount && near(lingkup.dasar, hasil.dasar) && near(lingkup.ppn, hasil.ppn) && near(lingkup.total, hasil.total);
  const lingkupBermasalah = lingkup.sheets === 0;
  const activeMember = lingkup.members.find((m) => m.active) ?? null;

  const leluhur = useMemo(() => {
    const out: { id: string; name: string }[] = [];
    let cur = rootId ? nodeMap.get(rootId) : undefined;
    while (cur) {
      out.unshift({ id: cur.id, name: cur.name });
      cur = cur.parentId ? nodeMap.get(cur.parentId) : undefined;
    }
    return out;
  }, [rootId, nodeMap]);

  const naik = () => {
    if (!rootId) return;
    const n = nodeMap.get(rootId);
    setRootId(n?.parentId ?? undefined);
  };

  const angka = (v: number) => <span title={`${formatAngkaO(v, 4)} rupiah`}>{formatAngkaO(v, 2)}</span>;

  return (
    <div className="pan multi-rekap" data-testid="multi-rekap">
      <div className="pan-body pad" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="doc-h">
          <b>REKAP MULTI-RAB</b>
          <span>
            {p.info.name} · {hasil.sheetCount} RAB · {p.info.lokasi || "lokasi belum diisi"}
          </span>
        </div>

        {/* Lingkup eksplisit + anggota penyusun: satu baris per objek Project */}
        <details open data-testid="multi-rekap-lingkup">
          <summary>
            Lingkup &amp; RAB penyusun: {lingkup.sheets} RAB dihitung sekali
            {lingkup.tanpaSheet > 0 ? ` · ${lingkup.tanpaSheet} node RAB tanpa sheet` : ""}
          </summary>
          <div className="muted small" style={{ margin: "4px 0" }}>
            Cakupan: <b>{rootId ? nodeMap.get(rootId)?.name ?? rootId : "Seluruh proyek"}</b>.
            RAB aktif: <b>{activeMember ? activeMember.path : "tidak ada dalam cakupan ini"}</b>.
            {activeMember && lingkup.members.length > 1
              ? ` Gabungan total akhir ${formatRupiahO(lingkup.total)}; RAB lain ${formatRupiahO(lingkup.total - activeMember.total)} dari ${lingkup.members.length - 1} anggota.`
              : ` Gabungan total akhir ${formatRupiahO(lingkup.total)}.`}
          </div>
          {lingkup.members.length > 0 ? (
            <table className="tbl hover rekap" style={{ width: "100%" }}>
              <thead>
                <tr><th>Node / RAB penyusun</th><th style={{ width: 110 }}>Status</th><th className="num" style={{ width: 130 }}>Dasar (Rp)</th><th className="num" style={{ width: 120 }}>PPN (Rp)</th><th className="num" style={{ width: 130 }}>Total (Rp)</th><th className="num" style={{ width: 130 }}>Bulat (Rp)</th></tr>
              </thead>
              <tbody>
                {lingkup.members.map((m) => (
                  <tr key={m.nodeId} className={m.active ? "sel" : undefined}>
                    <td>
                      <span className="code" style={{ fontSize: 10.5, textTransform: "uppercase", color: "#556" }}>{m.kind}</span> {m.path}
                      {m.active && <span className="chip ok" style={{ marginLeft: 4 }}>aktif</span>}
                    </td>
                    <td><StatusBadge status={m.status} /></td>
                    <td className="num">{angka(m.dasar)}</td>
                    <td className="num">{angka(m.ppn)}</td>
                    <td className="num">{angka(m.total)}</td>
                    <td className="num">{angka(m.bulat)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="grand">
                  <td>Jumlah {lingkup.sheets} RAB (masing-masing sekali)</td>
                  <td />
                  <td className="num">{angka(lingkup.dasar)}</td>
                  <td className="num">{angka(lingkup.ppn)}</td>
                  <td className="num">{angka(lingkup.total)}</td>
                  <td className="num">{angka(lingkup.bulat)}</td>
                </tr>
              </tfoot>
            </table>
          ) : (
            <div className="muted small">Tidak ada RAB penyusun dalam cakupan ini.</div>
          )}
          {lingkup.duplicates.length > 0 && (
            <div className="notice bad" role="alert">
              {lingkup.duplicates.length} node memakai objek proyek yang sama dan dilewati agar tidak dihitung dua kali: {lingkup.duplicates.map((d) => `${d.nodeId} (sama dengan ${d.keptNodeId})`).join(", ")}.
            </div>
          )}
          {lingkup.issues.length > 0 && (
            <details>
              <summary className="muted small">Catatan lingkup ({lingkup.issues.length})</summary>
              <ul className="muted small">{lingkup.issues.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </details>
          )}
          {hasil.preview ? (
            <div className="notice">Pratinjau level PPN/overhead/profit/pembulatan aktif: total di bawah adalah simulasi, bukan jumlah RAB penyusun.</div>
          ) : lingkupBermasalah ? (
            <div className="notice bad" role="alert">Tidak ada RAB yang dapat dihitung untuk cakupan ini; lihat catatan lingkup di atas.</div>
          ) : !lingkupCocok ? (
            <div className="notice bad" role="alert" data-testid="multi-rekap-lingkup-beda">
              Jumlah anggota ({formatRupiahO(lingkup.total)}) berbeda dari total cakupan ({formatRupiahO(hasil.total)}); selisih {formatRupiahO(lingkup.total - hasil.total)}. Periksa node ganda atau sheet yang gagal dibaca sebelum memakai angka gabungan.
            </div>
          ) : (
            <div className="muted small">Jumlah anggota sama dengan total cakupan: setiap RAB dihitung sekali.</div>
          )}
        </details>

        {/* Navigasi cakupan / drilldown */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            Cakupan
            <select
              className="ni"
              data-testid="multi-rekap-cakupan"
              aria-label="Cakupan rekap"
              value={rootId ?? "root"}
              onChange={(e) => setRootId(e.target.value === "root" ? undefined : e.target.value)}
            >
              <option value="root">Seluruh proyek</option>
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {`${"\u00A0\u00A0".repeat(n.depth)}${n.name} (${n.kind})`}
                </option>
              ))}
            </select>
          </label>
          <div className="seg" data-testid="multi-rekap-lingkup-cepat" role="group" aria-label="Pilihan cepat cakupan rekap">
            <button type="button" className={!rootId ? "on" : undefined} onClick={() => setRootId(undefined)}>Seluruh proyek</button>
            {activeRabId && <button type="button" className={rootId === activeRabId ? "on" : undefined} onClick={() => setRootId(activeRabId)}>RAB aktif</button>}
            {gedungAktifId && <button type="button" className={rootId === gedungAktifId ? "on" : undefined} onClick={() => setRootId(gedungAktifId)}>Gedung aktif</button>}
          </div>
          <button className="btn" type="button" data-testid="multi-rekap-naik" onClick={naik} disabled={!rootId} title="Naik satu tingkat cakupan">
            <ChevronRight size={13} style={{ transform: "rotate(180deg)" }} /> Naik
          </button>
          <button className="btn" type="button" data-testid="multi-rekap-reset" onClick={() => { setRootId(undefined); tulisOpsi(p.id, {}); }} title="Kembali ke seluruh proyek dan opsi bawaan">
            <RotateCcw size={13} /> Bawaan
          </button>
          <span className="muted small" data-testid="multi-rekap-breadcrumb">
            {leluhur.length ? leluhur.map((x) => x.name).join(" › ") : "Seluruh proyek"}
          </span>
        </div>

        {/* Opsi level: pratinjau, tidak mengubah data proyek */}
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, borderTop: "1px solid #e3e7ee", borderBottom: "1px solid #e3e7ee", padding: "6px 0" }}>
          <PilihLevel id="multi-rekap-level-ppn" label="PPN" value={ppnLevel} onChange={(v) => ubah({ ppnLevel: v })} />
          <PilihLevel id="multi-rekap-level-overhead" label="Overhead" value={ohLevel} onChange={(v) => ubah({ overheadLevel: v })} />
          <PilihLevel id="multi-rekap-level-profit" label="Profit" value={prLevel} onChange={(v) => ubah({ profitLevel: v })} />
          <PilihLevel id="multi-rekap-level-pembulatan" label="Pembulatan" value={rndLevel} onChange={(v) => ubah({ roundingLevel: v })} />
          <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            Langkah
            <input
              className="ni num"
              data-testid="multi-rekap-rounding"
              aria-label="Langkah pembulatan"
              type="number"
              min={0}
              step={1000}
              style={{ width: 92 }}
              disabled={rndLevel === "sheet"}
              value={opsi.rounding ?? p.info.rounding ?? 1000}
              onChange={(e) => ubah({ rounding: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="muted small" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input
              type="checkbox"
              data-testid="multi-rekap-rounddown"
              disabled={rndLevel === "sheet"}
              checked={opsi.roundDown ?? p.info.roundDown ?? true}
              onChange={(e) => ubah({ roundDown: e.target.checked })}
            />
            Bulat ke bawah
          </label>
          <span className="muted small" title="Tarif yang dipakai saat level bukan Per RAB">
            Tarif proyek aktif: PPN {formatAngkaO(p.info.ppn, 2)}% · Overhead {formatAngkaO(p.info.overhead, 2)}% · Profit {formatAngkaO(p.info.profit, 2)}%
          </span>
        </div>

        {adaOpsi && (
          <div className="notice" data-testid="multi-rekap-preview" role="status" style={{ background: "#fff7db", borderColor: "#e5cf7a", color: "#6b5b12" }}>
            <b>PRATINJAU SIMULASI</b> — PPN/overhead/profit/pembulatan diterapkan pada level pilihan. Angka kanonis per RAB tidak diubah dan data proyek tidak ditulis;
            pilihan ini tersimpan lokal per proyek.
          </div>
        )}

        {(hasil.failedSheets > 0 || hasil.issues.length > 0) && (
          <div className="notice bad" data-testid="multi-rekap-gagal" role="alert">
            <b>Sebagian RAB gagal dibaca ({hasil.failedSheets}).</b> Angka tidak boleh dianggap lengkap.
            {hasil.issues.slice(0, 6).map((m, i) => (
              <div key={i} className="small">{m}</div>
            ))}
          </div>
        )}
        {hasil.incompleteSheets > 0 && (
          <div className="notice" data-testid="multi-rekap-belum-lengkap" role="alert" style={{ background: "#fff7db", borderColor: "#e5cf7a", color: "#6b5b12" }}>
            <AlertTriangle size={13} /> <b>{hasil.incompleteSheets} RAB belum lengkap</b> (harga/komponen/volume bermasalah). Angka dihitung dari data yang ada —
            kekosongan tidak diisi nol dan total belum final.
          </div>
        )}
        {hasil.kosongSheets > 0 && hasil.sheetCount === hasil.kosongSheets && (
          <div className="notice" data-testid="multi-rekap-kosong">
            Semua RAB dalam cakupan masih kosong (belum ada pekerjaan).
          </div>
        )}

        {/* Tabel pohon rekap */}
        <table className="tbl hover rekap" style={{ width: "100%" }}>
          <caption className="muted small" style={{ textAlign: "left", captionSide: "top" }}>
            Baris induk sudah memuat seluruh keturunannya (inklusif) — jangan menjumlahkan semua baris; total ada di bawah. Klik baris bercabang untuk drilldown.
          </caption>
          <thead>
            <tr>
              <th>Uraian</th>
              <th className="num" style={{ width: 54 }}>RAB</th>
              <th className="num" style={{ width: 130 }}>Dasar (Rp)</th>
              <th className="num" style={{ width: 120 }}>PPN (Rp)</th>
              <th className="num" style={{ width: 130 }}>Total (Rp)</th>
              <th style={{ width: 110 }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {hasil.rows.map((r) => (
              <tr
                key={r.id}
                data-testid={`multi-rekap-row-${r.id}`}
                className={rootId === r.id ? "sel" : undefined}
                style={{ cursor: r.leaf ? "default" : "pointer" }}
                tabIndex={0}
                aria-label={`${r.name}, ${r.kind}, total ${formatRupiahO(r.total)}`}
                onClick={() => (!r.leaf ? setRootId(r.id) : setBabTerbuka((x) => (x === r.id ? null : r.id)))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (!r.leaf) setRootId(r.id);
                    else setBabTerbuka((x) => (x === r.id ? null : r.id));
                  }
                }}
              >
                <td>
                  <span style={{ paddingLeft: (r.depth ?? 0) * 14, display: "inline-flex", alignItems: "center", gap: 5 }}>
                    {!r.leaf ? <ChevronRight size={11} /> : <span style={{ width: 11, display: "inline-block" }} />}
                    <span className="code" style={{ fontSize: 10.5, textTransform: "uppercase", color: "#556" }}>{r.kind}</span>
                    <span>{r.name}</span>
                    {r.area ? <span className="muted small">· {r.area}</span> : null}
                  </span>
                </td>
                <td className="num">{r.sheetCount}</td>
                <td className="num">{angka(r.dasar)}</td>
                <td className="num">{angka(r.ppn)}</td>
                <td className="num">{angka(r.total)}</td>
                <td>
                  <StatusBadge status={r.status} />
                </td>
              </tr>
            ))}
            {!hasil.rows.length && (
              <tr>
                <td colSpan={6} className="muted">
                  Tidak ada node/sheet dalam cakupan ini.
                </td>
              </tr>
            )}
          </tbody>
        </table>

        {/* Total kanonis (bukan penjumlahan baris) */}
        <table className="tbl rekap" style={{ width: "100%" }}>
          <tfoot>
            <tr>
              <td>A. Dasar sebelum PPN (markup sekali)</td>
              <td className="num" data-testid="multi-rekap-dasar">{angka(hasil.dasar)}</td>
            </tr>
            <tr>
              <td>X. Pekerjaan NONPPN ([NONPPN] pada Item.source)</td>
              <td className="num">{angka(hasil.x)}</td>
            </tr>
            <tr>
              <td>B. Dasar pengenaan pajak = A − X</td>
              <td className="num">{angka(hasil.dpp)}</td>
            </tr>
            <tr>
              <td>C. PPN {formatAngkaO(hasil.ppnRate, 2)}% × B</td>
              <td className="num" data-testid="multi-rekap-ppn">{angka(hasil.ppn)}</td>
            </tr>
            <tr>
              <td>D. Total sesudah PPN sebelum pembulatan = A + C</td>
              <td className="num" data-testid="multi-rekap-total">{angka(hasil.total)}</td>
            </tr>
            <tr className="grand">
              <td>E. Total sesudah pembulatan {formatAngkaO(hasil.rounding, 0)} ({hasil.roundDown ? "ke bawah" : "terdekat"})</td>
              <td className="num" data-testid="multi-rekap-bulat">
                {angka(hasil.bulat)} <span className="muted small">(koreksi {angka(hasil.pembulatan)})</span>
              </td>
            </tr>
          </tfoot>
        </table>
        <div className="muted small" style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          <span>Biaya langsung: Rp {formatAngkaO(hasil.direct, 2)}</span>
          <span>Markup diterapkan: Rp {formatAngkaO(hasil.markup, 2)}</span>
          <span>{hasil.sheetCount} RAB dihitung sekali</span>
          <span>{hasil.final ? "Lengkap" : "Belum final"}</span>
        </div>

        {/* Rincian bab (kanonis per RAB; disembunyikan saat pratinjau level agar tidak tercampur) */}
        {!hasil.preview && bab.length > 0 && (
          <div data-testid="multi-rekap-bab">
            <div className="sub-h" style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <Sigma size={12} /> Rincian per bab (cakupan saat ini, sebelum PPN final per bab)
            </div>
            <table className="tbl hover rekap" style={{ width: "100%" }}>
              <thead>
                <tr>
                  <th>Bab</th>
                  <th className="num" style={{ width: 60 }}>Item</th>
                  <th className="num" style={{ width: 60 }}>NONPPN</th>
                  <th className="num" style={{ width: 130 }}>Dasar (Rp)</th>
                  <th className="num" style={{ width: 120 }}>PPN (Rp)</th>
                  <th className="num" style={{ width: 130 }}>Total (Rp)</th>
                </tr>
              </thead>
              <tbody>
                {bab.map((b) => (
                  <tr key={b.id}>
                    <td>{b.name}</td>
                    <td className="num">{b.items}</td>
                    <td className="num">{b.nonppnItems}</td>
                    <td className="num">{angka(b.dasar)}</td>
                    <td className="num">{angka(b.ppn)}</td>
                    <td className="num">{angka(b.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="muted small">PPN bab dialokasikan dari DPP bab; jumlah seluruh bab sama dengan total cakupan (tanpa pembulatan).</div>
          </div>
        )}

        {babTerbuka && !hasil.preview && (
          <div className="muted small" data-testid="multi-rekap-bab-terpilih">
            Bab sheet terpilih: {nodeMap.get(babTerbuka)?.name ?? babTerbuka} — rincian di atas sudah mencakup cakupan ini.
          </div>
        )}

        {hasil.issues.length > 0 && (
          <details>
            <summary className="muted small">Catatan integritas pohon ({hasil.issues.length})</summary>
            <ul className="muted small">
              {hasil.issues.slice(0, 20).map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}
