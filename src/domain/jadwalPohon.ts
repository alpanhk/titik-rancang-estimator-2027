// Pohon time schedule (gedung → lembar → bab → pekerjaan) dengan bobot per minggu. Dipakai layar, dokumen cetak dan Excel.
import { projectSchedule, sheetModels, weekShare, type ProjectSchedule, type ScheduleFilter } from "./projectModel";
import { kurvaDari, type TitikKurva } from "./siklus/hitung";
import type { Project } from "./types";

export type JenisBaris = "gedung" | "lembar" | "bab" | "item";
export interface BarisJadwal {
  key: string; jenis: JenisBaris; kedalaman: number; no: string; nama: string; sheetId: string; id: string; induk: string[];
  bobot: number; nilai: number; satuan: string; volume: number;
  /** Minggu 0-based pada garis waktu proyek; null = belum dijadwalkan. */
  start: number | null; dur: number; offset: number;
  mingguan: number[]; progres: number;
  /** Satuan jadwal yang dihitung pada kurva. */
  kegiatan: boolean;
  /** Pekerjaan yang belum dirinci: mengikuti jendela babnya. */
  ikut: boolean;
  berisi: boolean;
}
export interface PohonJadwal { baris: BarisJadwal[]; sch: ProjectSchedule; kurva: TitikKurva[] }

const memo = new WeakMap<Project, Map<string, PohonJadwal>>();
export function pohonJadwal(p: Project, filter: ScheduleFilter = {}): PohonJadwal {
  const kunci = JSON.stringify([filter.buildingId ?? "", filter.sheetId ?? ""]);
  let m = memo.get(p);
  if (!m) memo.set(p, (m = new Map()));
  let out = m.get(kunci);
  if (!out) m.set(kunci, (out = susun(p, filter)));
  return out;
}

function susun(p: Project, filter: ScheduleFilter): PohonJadwal {
  const sch = projectSchedule(p, filter), n = sch.horizon, peta = new Map(sch.rows.map((r) => [r.key, r]));
  const sheets = sheetModels(p).filter((s) => (!filter.buildingId || s.buildingId === filter.buildingId) && (!filter.sheetId || s.sheetId === filter.sheetId));
  const baris: BarisJadwal[] = [], multi = !!p.multiRab, kosong = () => new Array<number>(n).fill(0), porsi = (v: number) => (sch.total > 0 ? (v / sch.total) * 100 : 0);
  const dasar = { satuan: "", volume: 0, start: null, dur: 0, offset: 0, progres: 0, kegiatan: false, ikut: false, berisi: true, bobot: 0, nilai: 0 };
  let gedung = "", noGedung = 0, noLembar = 0;
  for (const s of sheets) {
    const induk: string[] = [];
    if (multi) {
      if (s.buildingId !== gedung) { gedung = s.buildingId; noGedung++; noLembar = 0; baris.push({ ...dasar, key: s.buildingId, jenis: "gedung", kedalaman: 0, no: String(noGedung), nama: s.buildingName, sheetId: s.sheetId, id: "", induk: [], mingguan: kosong() }); }
      noLembar++;
      induk.push(s.buildingId);
      baris.push({ ...dasar, key: s.sheetId, jenis: "lembar", kedalaman: 1, no: `${noGedung}.${noLembar}`, nama: s.name, sheetId: s.sheetId, id: "", induk: [...induk], mingguan: kosong() });
      induk.push(s.sheetId);
    }
    const awal = induk.length, leluhur = new Map<string, string[]>();
    for (const m of s.rows) {
      const key = `${s.sheetId}::${m.row.id}`, atas = m.row.parent ? leluhur.get(m.row.parent) ?? induk : induk;
      leluhur.set(m.row.id, [...atas, key]);
      const sr = peta.get(key), jenis: JenisBaris = m.row.type === "group" ? "bab" : "item";
      const b: BarisJadwal = { ...dasar, key, jenis, kedalaman: atas.length - awal + (multi ? 2 : 0), no: m.row.no, nama: m.row.name, sheetId: s.sheetId, id: m.row.id, induk: atas, satuan: m.row.unit ?? "", volume: jenis === "item" ? m.qty : 0, nilai: m.total, bobot: porsi(m.total), mingguan: kosong(), berisi: jenis === "bab" };
      if (sr) {
        b.offset = sr.offset; b.start = sr.start; b.dur = sr.dur; b.progres = sr.prog; b.kegiatan = sr.start !== null;
        if (sr.start !== null) for (let w = Math.floor(sr.start); w < Math.min(n, Math.ceil(sr.start + sr.dur)); w++) b.mingguan[w] = sr.weight * weekShare(sr.start, sr.dur, w);
      } else {
        const bapak = [...atas].reverse().map((k) => peta.get(k)).find((x) => x && x.start !== null);
        if (bapak) { b.offset = bapak.offset; b.progres = bapak.prog; if (jenis === "item") { b.ikut = true; b.start = bapak.start; b.dur = bapak.dur; } }
      }
      baris.push(b);
    }
  }
  // Rangkum ke atas: bab, lembar dan gedung dari kegiatan di bawahnya.
  const oleh = new Map(baris.map((b) => [b.key, b]));
  const rangkum = new Map<string, { a: number; z: number; nilai: number; prog: number }>();
  for (const b of baris) {
    if (!b.kegiatan) continue;
    for (const k of b.induk) {
      const g = oleh.get(k);
      if (!g) continue;
      for (let w = 0; w < n; w++) g.mingguan[w] += b.mingguan[w];
      const r = rangkum.get(k) ?? { a: Infinity, z: -Infinity, nilai: 0, prog: 0 };
      r.a = Math.min(r.a, b.start!); r.z = Math.max(r.z, b.start! + b.dur); r.nilai += b.nilai; r.prog += b.nilai * b.progres;
      rangkum.set(k, r);
    }
  }
  for (const b of baris) {
    if (b.jenis === "gedung" || b.jenis === "lembar") { const isi = baris.filter((x) => x.kedalaman === 2 && x.induk.includes(b.key)); b.nilai = isi.reduce((v, x) => v + x.nilai, 0); b.bobot = porsi(b.nilai); }
    const r = rangkum.get(b.key);
    if (r) { b.start = r.a; b.dur = r.z - r.a; b.progres = r.nilai ? r.prog / r.nilai : 0; }
  }
  return { baris, sch, kurva: kurvaDari(p, sch) };
}

/** Label bulan di atas kolom minggu. */
export function bulanMinggu(mulai: string | null, n: number): { label: string; span: number }[] {
  const t = mulai ? Date.parse(`${mulai}T00:00:00Z`) : NaN;
  if (!Number.isFinite(t)) return [{ label: "Minggu ke", span: n }];
  const BLN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"], out: { label: string; span: number }[] = [];
  for (let w = 0; w < n; w++) {
    // bulan ditentukan hari Kamis minggu itu, seperti penomoran minggu kalender
    const d = new Date(t + (w * 7 + 3) * 86_400_000), label = `${BLN[d.getUTCMonth()]} ${d.getUTCFullYear()}`, x = out[out.length - 1];
    if (x?.label === label) x.span++; else out.push({ label, span: 1 });
  }
  return out;
}
