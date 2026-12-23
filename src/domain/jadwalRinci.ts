// Penyusunan jadwal: merinci jendela bab menjadi jadwal per pekerjaan, membuat jadwal awal dari RAB, dan mengubah tanggal/progres.
// Semua fungsi murni (mengembalikan proyek baru) dan berlaku untuk seluruh lembar pada Multi-RAB.
import { activities, compute, withProgressAt, type Computed, type Row } from "./compute";
import { frozenInfo } from "./revisionGuard";
import type { Project } from "./types";

export type Jadwal = Project["sched"];

/** Terapkan fungsi ke setiap lembar RAB; lembar aktif disimpan pada proyek induk. */
export function setiapLembar(p: Project, fn: (q: Project, sheetId: string, urut: number) => Project): Project {
  if (!p.multiRab) return fn(p, p.id, 0);
  const aktif = p.multiRab.activeId;
  let urut = 0;
  const utama = fn(p, aktif, urut++);
  const sheets = Object.fromEntries(Object.entries(p.multiRab.sheets).map(([k, s]) => [k, k === aktif ? s : fn(s, k, urut++)]));
  return { ...utama, multiRab: { ...p.multiRab, sheets } };
}
export function padaLembar(p: Project, sheetId: string, fn: (q: Project) => Project): Project {
  if (!p.multiRab || p.multiRab.activeId === sheetId) return fn(p);
  const s = p.multiRab.sheets[sheetId];
  return s ? { ...p, multiRab: { ...p.multiRab, sheets: { ...p.multiRab.sheets, [sheetId]: fn(s) } } } : p;
}

const dalam = (c: Computed, r: Row, induk: string) => { for (let g = r.parent; g; g = c.byId.get(g)?.parent ?? null) if (g === induk) return true; return false; };
const jepit = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * Bagi jendela tiap bab ke pekerjaannya: berurutan sesuai RAB, saling tumpang tindih, dan durasi sebanding akar bobot.
 * Pekerjaan pertama mulai bersama babnya dan pekerjaan terakhir selesai bersama babnya, sehingga tonggak bab tidak bergeser.
 */
export function rinciLembar(q: Project, hanya?: string): Project {
  const bab = activities(q, 0).filter((a) => !a.summary && a.row.type === "group" && (!hanya || a.id === hanya) && a.end > a.start);
  if (!bab.length) return q;
  const c = compute(q), sched: Jadwal = { ...q.sched };
  let ubah = false;
  for (const a of bab) {
    const isi = c.rows.filter((r) => r.type === "item" && dalam(c, r, a.id));
    if (isi.length < 2) continue;
    const D = a.end - a.start, total = isi.reduce((n, r) => n + Math.max(0, r.total), 0);
    isi.forEach((r, i) => {
      const bobot = total ? Math.max(0, r.total) / total : 1 / isi.length, dur = jepit(Math.round(D * Math.sqrt(bobot * isi.length) * 0.5), Math.min(1, D), D);
      sched[r.id] = { start: a.start + Math.round(((D - dur) * i) / (isi.length - 1)), dur };
      ubah = true;
    });
  }
  return ubah ? { ...q, sched } : q;
}
export const rincikanJadwal = (p: Project): Project => setiapLembar(p, (q) => rinciLembar(q));
/** Masih ada bab berjadwal yang pekerjaannya belum punya jadwal sendiri. */
export const bisaDirinci = (p: Project): boolean => {
  const cek = (q: Project) => { const bab = activities(q, 0).filter((a) => !a.summary && a.row.type === "group"); if (!bab.length) return false; const c = compute(q); return bab.some((a) => c.rows.filter((r) => r.type === "item" && dalam(c, r, a.id)).length > 1); };
  return cek(p) || Object.entries(p.multiRab?.sheets ?? {}).some(([k, q]) => k !== p.multiRab!.activeId && cek(q));
};

/** Rentang waktu (porsi durasi proyek) menurut disiplin lembar: struktur lebih dulu, lalu arsitektur dan MEP. */
const rentangDisiplin = (nama: string): [number, number] => (/struktur|pondasi|tanah/i.test(nama) ? [0, 0.6] : /arsitek|finishing/i.test(nama) ? [0.35, 0.95] : /mep|mekanikal|elektrikal|plumbing|plambing/i.test(nama) ? [0.3, 1] : /lansekap|lanskap|jalan|drainase/i.test(nama) ? [0.6, 1] : [0, 1]);

/** Jadwal awal dari struktur RAB: bab berurutan dengan tumpang tindih sepanjang durasi proyek, lalu dirinci per pekerjaan. */
export function jadwalOtomatis(p: Project, durasi: number, mulai: string): Project {
  const total = Math.max(4, Math.round(durasi)), nama = new Map(p.multiRab?.nodes.map((n) => [n.id, n.name]) ?? []);
  return setiapLembar(p, (q, id) => {
    const c = compute(q), [a, b] = rentangDisiplin(nama.get(id) ?? ""), awal = Math.round(a * total), panjang = Math.max(2, Math.round(b * total) - awal);
    // bab = grup tingkat teratas yang berisi pekerjaan; pekerjaan bebas ikut sebagai satuan sendiri
    const unit = c.rows.filter((r) => r.parent === null && (r.type === "item" || c.rows.some((x) => x.type === "item" && dalam(c, x, r.id))));
    if (!unit.length) return q;
    const nilai = unit.reduce((n, r) => n + Math.max(0, r.total), 0), sched: Jadwal = {};
    let lalu = 0;
    unit.forEach((r, i) => {
      const bobot = nilai ? Math.max(0, r.total) / nilai : 1 / unit.length, dur = jepit(Math.round(panjang * Math.sqrt(bobot * unit.length) * 0.45), 2, panjang);
      const start = i === 0 ? 0 : i === unit.length - 1 ? panjang - dur : jepit(Math.round(lalu * panjang * 0.85), 0, panjang - dur);
      sched[r.id] = { start: awal + start, dur };
      lalu += bobot;
    });
    const out: Project = { ...q, sched, info: { ...q.info, durasi: total }, schedule: { ...q.schedule, calendar: { workdays: [1, 2, 3, 4, 5, 6], holidays: [], ...q.schedule?.calendar, startDate: mulai } } };
    return rinciLembar(out);
  });
}

const hari = (s: string) => Date.parse(`${s}T00:00:00Z`);
/** Geser tanggal mulai proyek; selisih antar lembar dipertahankan. */
export function aturTanggalMulai(p: Project, tgl: string): Project {
  const semua = [p, ...Object.values(p.multiRab?.sheets ?? {})].map((q) => hari(q.schedule?.calendar?.startDate ?? "")).filter(Number.isFinite), lama = semua.length ? Math.min(...semua) : NaN, baru = hari(tgl);
  if (!Number.isFinite(baru)) return p;
  return setiapLembar(p, (q) => {
    const d = hari(q.schedule?.calendar?.startDate ?? ""), geser = Number.isFinite(d) && Number.isFinite(lama) ? d - lama : 0;
    return { ...q, schedule: { ...q.schedule, calendar: { workdays: [1, 2, 3, 4, 5, 6], holidays: [], ...q.schedule?.calendar, startDate: new Date(baru + geser).toISOString().slice(0, 10) } } };
  });
}
export const aturMinggu = (p: Project, minggu: number): Project => setiapLembar(p, (q) => ({ ...q, info: { ...q.info, minggu: Math.max(0, Math.round(minggu)) } }));
/** Catat realisasi satu kegiatan pada minggu laporan lembarnya. */
export const aturProgres = (p: Project, sheetId: string, activityId: string, pct: number, minggu: number): Project =>
  padaLembar(p, sheetId, (q) => withProgressAt(q, activityId, pct, minggu, "Diisi dari time schedule"));

/** Pekerjaan (item) di bawah satu bab, sesuai urutan RAB. */
export const pekerjaanDi = (c: Computed, babId: string): Row[] => c.rows.filter((r) => r.type === "item" && dalam(c, r, babId));

/**
 * Ubah jadwal satu baris. Bab yang sudah dirinci digeser beserta seluruh pekerjaannya; pekerjaan yang masih mengikuti bab
 * mendapat jadwalnya sendiri. `start` adalah minggu pada garis waktu proyek.
 */
export function ubahJadwal(p: Project, baris: { sheetId: string; id: string; offset: number; start: number | null }, start: number, dur: number): Project {
  return padaLembar(p, baris.sheetId, (q) => {
    const c = compute(q), bawah = c.rows.filter((r) => dalam(c, r, baris.id) && q.sched[r.id]), sched: Jadwal = { ...q.sched };
    const lokal = Math.max(0, start - baris.offset);
    if (bawah.length && baris.start !== null) {
      const geser = lokal - (baris.start - baris.offset);
      for (const r of [...bawah.map((x) => x.id), baris.id]) if (sched[r]) sched[r] = { ...sched[r], start: Math.max(0, sched[r].start + geser) };
    } else sched[baris.id] = { start: lokal, dur };
    const akhir = Object.values(sched).reduce((m, x) => Math.max(m, x.start + x.dur), 0);
    return { ...q, sched, info: { ...q.info, durasi: Math.max(q.info.durasi, Math.ceil(akhir)) } };
  });
}

export const sedangRevisi = (p: Project): boolean => p.schedule?.revisi === true;
export const aturRevisi = (p: Project, buka: boolean): Project => setiapLembar(p, (q) => ({ ...q, schedule: { ...q.schedule, revisi: buka } }));
/** Kegiatan yang jadwalnya terkunci karena sudah ditagih, dengan kunci `lembar::id`. Kosong saat revisi dibuka. */
export function jadwalTerkunci(p: Project): Set<string> {
  const out = new Set<string>(), lembar: [string, Project][] = p.multiRab ? [[p.multiRab.activeId, p], ...Object.entries(p.multiRab.sheets).filter(([k]) => k !== p.multiRab!.activeId)] : [[p.id, p]];
  for (const [sheetId, q] of lembar) {
    if (q.schedule?.revisi) continue;
    const f = frozenInfo(q);
    for (const id of [...f.frozenIds, ...f.ambiguousIds]) out.add(`${sheetId}::${id}`);
  }
  return out;
}
