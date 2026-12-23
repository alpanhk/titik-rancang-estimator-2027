// Integrasi A12 (lintas berkas): jembatan transaksi panel Multi.
// Domain dasar hanya dipakai lewat API publiknya (multiO); tidak ada impor balik
// dari domain ke panel/UI, sehingga tidak ada siklus modul.
import type { Project } from "@/domain/types";
import { addNode, listSheets, type MultiNode } from "@/domain/multiO";
import { wariskanKeSheet } from "@/domain/multiO3";
import { rekapO } from "@/domain/rekapO";
import { mutate, mutateMulti } from "@/state/project";

/**
 * Satu transaksi untuk panel kontrak UI (O2): proyek ber-multiRab memakai
 * mutateMulti (validasi tiap sheet, pengamanan kunci, satu undo); proyek
 * tunggal tetap memakai mutate seperti 02.
 */
export function jalankanTransaksi(p: Project, label: string, fn: (cur: Project) => Project): boolean {
  return p.multiRab ? mutateMulti(label, fn) : mutate(label, fn);
}

/**
 * Tambah node pohon (A1); bila node RAB, harga bersama HSD (multiO3) diwariskan
 * ke sheet baru dalam transaksi yang sama. Bila tidak ada harga bersama/pin/
 * manual yang dapat diwariskan, penambahan node tetap sah dan sheet tetap kosong
 * sesuai kontrak A1 (hasil waris yang ditolak tidak boleh membatalkan addNode).
 */
export function addNodeDenganHsd(p: Project, node: MultiNode): Project {
  const next = addNode(p, node);
  if (node.kind !== "rab") return next;
  const w = wariskanKeSheet(next, node.id);
  return w.ok ? w.project : next;
}

/**
 * Proyek TAMPILAN untuk rekap satu cakupan (gedung/lokasi/RAB).
 *
 * Pohon dipangkas ke subtree cakupan lalu MultiRekap yang sudah ada dipakai apa
 * adanya: tidak ada mesin rekap kedua. Proyeksi netral: bidang akar bukan sheet
 * aktif, sehingga angka setara rekapO(p, scopeId) dan isi RAB aktif tidak bocor
 * ke cakupan lain. Fungsi ini read-only terhadap store; hasilnya tidak pernah
 * disimpan sebagai data proyek. Bila cakupan tidak sah, proyek asli dikembalikan
 * tanpa perubahan.
 */
export function proyekCakupanRekap(p: Project, scopeId?: string): Project {
  const m = p.multiRab;
  if (!m || !scopeId) return p;
  // Data multi rusak (nodes bukan daftar) tidak boleh membuat panel rekap gagal total.
  if (!Array.isArray(m.nodes)) return p;
  // Cakupan ditentukan oleh jalur rekap gabungan yang sudah terbukti (rekapO),
  // bukan pohon tampilan kedua: himpunan node = subtree cakupan versi domain.
  let keep = new Set<string>();
  try {
    keep = new Set(rekapO(p, scopeId).rows.map((r) => r.id));
  } catch {
    return p;
  }
  if (!keep.has(scopeId)) return p;
  let sheetsInScope: ReturnType<typeof listSheets> = [];
  try {
    sheetsInScope = listSheets(p, scopeId).filter((s) => keep.has(s.node.id));
  } catch {
    return p;
  }
  const nodes = m.nodes.filter((n) => keep.has(n.id)).map((n) => (n.id === scopeId ? { ...n, parentId: null } : n));
  const sheets: Record<string, Project> = {};
  // Semua sheet cakupan masuk peta sheet; tidak ada node aktif pada proyeksi ini
  // sehingga angka memakai info proyek asli (paritas dengan rekapO(p, scopeId))
  // dan tidak ada sheet yang terbaca dua kali.
  for (const s of sheetsInScope) sheets[s.node.id] = s.project;
  // Proyeksi NETRAL: bidang akar bukan salinan sheet aktif. id/info adalah
  // identitas proyek (kontrak O1: semua sheet berbagi id proyek yang sama),
  // sedangkan isi sheet aktif (items/notes/sched/prog/act) tidak boleh ikut
  // terbawa saat cakupan memilih node lain. activeId kosong = seluruh sheet
  // cakupan hanya dibaca lewat peta sheets, sekali per sheet.
  return {
    id: p.id,
    info: p.info,
    items: [],
    notes: {},
    sched: {},
    prog: {},
    act: {},
    hasModel: false,
    multiRab: { ...m, activeId: "", nodes, sheets },
  };
}
