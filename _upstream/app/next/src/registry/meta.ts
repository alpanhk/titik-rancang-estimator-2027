// PANEL REGISTRY (metadata). Identitas panel stabil; komponen dipetakan terpisah di registry/panels.tsx
// agar Layout State tidak bergantung pada kode UI panel. Menambah fitur = menambah satu entri di sini + satu komponen.
import {
  Archive, BookOpen, Box, Boxes, Building2, Calculator, ChartColumn, ChartGantt, ClipboardList, Coins, Component, Database, FileDown, FolderTree, History,
  KeyRound, Link2, Printer, Receipt, Ruler, Search, Shapes, ShieldCheck, Sigma, SlidersHorizontal, StickyNote, Table2, Timer, TrendingUp, Workflow, type LucideIcon,
} from "lucide-react";

export interface PanelMeta {
  id: string;
  title: string;
  icon: LucideIcon;
  /** doc = dokumen utama (area tengah); tool = panel pendukung */
  kind: "doc" | "tool";
  /** posisi dock bawaan saat pertama dibuka */
  side: "center" | "left" | "right" | "bottom";
  cat: "Estimasi" | "Volume" | "BIM" | "Jadwal & Kontrol" | "Laporan" | "Proyek" | "Alat bantu";
  desc: string;
  bim?: boolean;
  /** panel mengikuti pekerjaan aktif dan dapat dikunci konteksnya */
  sync?: boolean;
  /** tab ribbon kontekstual yang muncul saat panel ini fokus */
  ctx?: string;
  fw?: number;
  fh?: number;
}

export const PANELS: PanelMeta[] = [
  { id: "doc.rab", title: "RAB", icon: Table2, kind: "doc", side: "center", cat: "Estimasi", desc: "Lembar Rencana Anggaran Biaya — struktur pekerjaan, volume, harga satuan, jumlah" },
  { id: "doc.volume", title: "Lembar Volume", icon: Ruler, kind: "doc", side: "center", cat: "Volume", desc: "Lembar kerja perhitungan volume mirip Excel yang mencerminkan struktur RAB secara otomatis", ctx: "ctx.volume" },
  { id: "doc.ahsp", title: "Analisa Harga", icon: Calculator, kind: "doc", side: "center", cat: "Estimasi", desc: "Daftar AHSP dan rincian analisa harga satuan" },
  { id: "doc.rekap", title: "Rekapitulasi", icon: Sigma, kind: "doc", side: "center", cat: "Estimasi", desc: "Rekap biaya per bab, PPN, pembulatan dan terbilang" },
  { id: "doc.jadwal", title: "Jadwal", icon: ChartGantt, kind: "doc", side: "center", cat: "Jadwal & Kontrol", desc: "WBS, Gantt chart dan Kurva S (simulasi)", ctx: "ctx.jadwal" },
  { id: "doc.kontrol", title: "Pengendalian Biaya", icon: TrendingUp, kind: "doc", side: "center", cat: "Jadwal & Kontrol", desc: "Progres, nilai terlaksana, biaya aktual dan varian (simulasi 5D)", ctx: "ctx.jadwal" },
  { id: "doc.laporan", title: "Pratinjau Laporan", icon: Printer, kind: "doc", side: "center", cat: "Laporan", desc: "Print preview laporan RAB, rekap, AHSP, volume dan kebutuhan", ctx: "ctx.laporan" },
  { id: "doc.exportStudio", title: "Ekspor Excel & Cetak Jilid", icon: FileDown, kind: "doc", side: "center", cat: "Laporan", desc: "Smart Single-Workbook Excel (.xlsx) berformula hidup & Pratinjau Cetak / Penjilidan Buku PDF", ctx: "ctx.laporan" },
  { id: "doc.database", title: "Database Harga & AHSP", icon: Database, kind: "doc", side: "center", cat: "Estimasi", desc: "Buku harga wilayah/periode, sumber daya dan AHSP proyek" },
  { id: "doc.bim", title: "BIM Quantity Takeoff", icon: Boxes, kind: "doc", side: "center", cat: "BIM", desc: "Model browser, rules, QTO, perubahan dan duplikasi", bim: true, ctx: "ctx.model" },
  { id: "doc.planning", title: "Planning & CPM", icon: Workflow, kind: "doc", side: "center", cat: "Jadwal & Kontrol", desc: "Aktivitas, dependensi, kalender, baseline dan sumber daya", ctx: "ctx.jadwal" },
  { id: "doc.commercial", title: "Cost Control 5D", icon: Coins, kind: "doc", side: "center", cat: "Jadwal & Kontrol", desc: "EVM, biaya aktual, opname, termin, pembayaran dan cash flow", ctx: "ctx.jadwal" },
  { id: "doc.data", title: "Data & Integritas", icon: Archive, kind: "doc", side: "center", cat: "Proyek", desc: "Backup, pemulihan, Excel, laporan dan benchmark" },
  { id: "doc.bantuan", title: "Bantuan", icon: BookOpen, kind: "doc", side: "center", cat: "Alat bantu", desc: "Panduan singkat, pintasan keyboard dan peta hubungan panel" },
  { id: "tool.nav", title: "Navigator Proyek", icon: FolderTree, kind: "tool", side: "left", cat: "Proyek", desc: "Navigator Proyek terpadu: pohon Multi-RAB (gedung & disiplin), rekapitulasi proyek/gedung, dokumen, dan struktur pekerjaan" },
  { id: "tool.db", title: "Database Master", icon: Database, kind: "tool", side: "left", cat: "Estimasi", desc: "Harga upah, bahan, alat dan pustaka AHSP" },
  { id: "tool.hsd", title: "Manajemen HSD", icon: Coins, kind: "tool", side: "right", cat: "Estimasi", desc: "Pembaruan HSD wilayah (Metro/Lampung & nasional), impor Excel/CSV, kunci harga manual, dan rollback versi" },
  { id: "tool.props", title: "Properties", icon: SlidersHorizontal, kind: "tool", side: "right", cat: "Estimasi", desc: "Properti pekerjaan aktif", sync: true },
  { id: "tool.ahsp", title: "Detail AHSP", icon: Receipt, kind: "tool", side: "bottom", cat: "Estimasi", desc: "Analisa harga satuan pekerjaan aktif", sync: true },
  { id: "tool.volp5", title: "Parameter & Templat Volume", icon: SlidersHorizontal, kind: "tool", side: "right", cat: "Volume", desc: "Katalog parameter bersama dan templat volume siap pakai (K1, dinding, galian, …)", sync: true, ctx: "ctx.volume" },
  { id: "tool.volref", title: "Referensi Volume", icon: Link2, kind: "tool", side: "right", cat: "Volume", desc: "Graf referensi antar baris/pekerjaan/sheet, rantai nilai, pratinjau dan putus ke manual", sync: true, ctx: "ctx.volume" },
  { id: "tool.volaudit", title: "Audit Volume", icon: ShieldCheck, kind: "tool", side: "bottom", cat: "Volume", desc: "Validasi final, riwayat perubahan dan jejak relasi volume (draf tetap dapat disimpan)", ctx: "ctx.volume" },
  { id: "tool.volexport", title: "Ekspor Dokumen 08/09", icon: FileDown, kind: "tool", side: "bottom", cat: "Laporan", desc: "Ekspor Backup Volume ke PDF (A4/F4/A3) dan Excel multi-sheet", ctx: "ctx.laporan" },
  { id: "tool.calc", title: "Kalkulator Volume", icon: Shapes, kind: "tool", side: "right", cat: "Volume", desc: "Kalkulator bergambar: isi dimensi sesuai sketsa", ctx: "ctx.volume" },
  { id: "tool.valid", title: "Validasi", icon: ShieldCheck, kind: "tool", side: "bottom", cat: "Alat bantu", desc: "Daftar masalah data: harga kosong, volume nol, satuan" },
  { id: "tool.note", title: "Catatan", icon: StickyNote, kind: "tool", side: "bottom", cat: "Alat bantu", desc: "Catatan pekerjaan aktif (dengan draf)", sync: true },
  { id: "tool.hist", title: "Riwayat", icon: History, kind: "tool", side: "bottom", cat: "Alat bantu", desc: "Jejak perubahan data proyek" },
  { id: "tool.bim", title: "Model BIM", icon: Box, kind: "tool", side: "right", cat: "BIM", desc: "Viewer model 3D (simulasi)", bim: true, ctx: "ctx.model", fw: 560, fh: 420 },
  { id: "tool.els", title: "Daftar Elemen", icon: Boxes, kind: "tool", side: "right", cat: "BIM", desc: "Elemen model yang terkait pekerjaan aktif", bim: true, sync: true, ctx: "ctx.model" },
  { id: "tool.elprop", title: "Properti Elemen", icon: Component, kind: "tool", side: "right", cat: "BIM", desc: "Parameter elemen dan kontribusi kuantitasnya", bim: true, ctx: "ctx.model" },
  { id: "tool.rules", title: "Measurement Rules", icon: Workflow, kind: "tool", side: "bottom", cat: "BIM", desc: "Aturan ukur: kategori elemen → besaran → pekerjaan → AHSP", bim: true, ctx: "ctx.model" },
  { id: "tool.chart", title: "Distribusi Biaya", icon: ChartColumn, kind: "tool", side: "bottom", cat: "Estimasi", desc: "Grafik bobot biaya per bab" },
  { id: "tool.cost", title: "Biaya & Progres", icon: Coins, kind: "tool", side: "bottom", cat: "Jadwal & Kontrol", desc: "Kuantitas, progres dan nilai pekerjaan aktif", sync: true, ctx: "ctx.jadwal" },
  { id: "tool.tl", title: "Timeline 4D", icon: Timer, kind: "tool", side: "bottom", cat: "Jadwal & Kontrol", desc: "Simulasi urutan konstruksi pada model", bim: true, ctx: "ctx.jadwal" },
  { id: "tool.lap", title: "Parameter Laporan", icon: ClipboardList, kind: "tool", side: "left", cat: "Laporan", desc: "Pilih jenis laporan dan parameternya", ctx: "ctx.laporan" },
  { id: "tool.bbs", title: "Bar Bending Schedule", icon: Ruler, kind: "tool", side: "bottom", cat: "Volume", desc: "Pembesian per mark, diameter, kait dan sambungan", sync: true, ctx: "ctx.volume" },
  { id: "tool.resources", title: "Kebutuhan Sumber Daya", icon: Boxes, kind: "tool", side: "bottom", cat: "Estimasi", desc: "Tenaga, material, alat dan analisa teknik", sync: true },
  { id: "tool.info", title: "Informasi Proyek", icon: Building2, kind: "tool", side: "right", cat: "Proyek", desc: "Identitas proyek, overhead, profit, PPN" },
  { id: "tool.catalog", title: "Harga Katalog", icon: Search, kind: "tool", side: "right", cat: "Estimasi", desc: "Periksa harga katalog lokal untuk pekerjaan terpilih: pratinjau dampak, pengecualian bersama, manual/draf", sync: true },
  { id: "tool.pustaka", title: "Penjelajah Pustaka Harga", icon: BookOpen, kind: "tool", side: "right", cat: "Estimasi", desc: "Jelajahi pustaka harga lokal, kebutuhan harga RAB aktif, bukti jejak harga, dan laporan review (read-only)" },
  { id: "tool.lisensi", title: "Lisensi", icon: KeyRound, kind: "tool", side: "right", cat: "Proyek", desc: "Status trial 14 hari / lisensi lifetime dan aktivasi offline dari berkas lisensi bertanda tangan" },
];

export const PANEL_MAP = new Map(PANELS.map((p) => [p.id, p]));
export const panelTitle = (id: string) => PANEL_MAP.get(id)?.title ?? id;
