// Tipe domain bersama. Tidak bergantung pada UI, sehingga dapat dipetakan ke mesin bisnis R17 (Rust) pada putaran berikutnya.
import type { MultiRab } from "./multiO";
import type { ProjectAnalysis } from "./pro/store";
import type { Siklus } from "./siklus/model";

export type VolKind = "n" | "p" | "pl" | "plt" | "trap" | "keliling" | "sisi2" | "balok3" | "faktor";
export type Measure = "beton" | "bekisting" | "besi";

/**
 * Satuan dimensi masukan rincian volume (P1). Parameter p/l/l2/t/k disimpan APA ADANYA
 * dalam satuan ini; konversi ke meter dilakukan saat menghitung (P3/A3), bukan saat menyimpan.
 * Kosong = "m" (perilaku data lama).
 */
export type VolumeUnit = "mm" | "cm" | "m";

/**
 * Referensi stabil antarbaris/pekerjaan/sheet (P4/A4). Hanya data; tidak pernah berisi kode
 * yang dieksekusi. `sheetId` kosong = sheet tempat baris ini berada (relatif, tahan
 * perpindahan sheet aktif); `sheetId` eksplisit = lintas RAB.
 */
export interface VolRef {
  kind: "row" | "item" | "sheet";
  /** ID stabil target: rincian (kind row), pekerjaan (item), atau node RAB/sheet. */
  id: string;
  /** Pemilik baris target untuk kind "row" (disambiguasi bila ID rincian tidak unik). */
  itemId?: string;
  /** Lingkup sheet target; kosong = sheet milik baris sumber. */
  sheetId?: string;
  /** Pengali nilai target (default 1). */
  factor?: number;
  /** Tanda kontribusi terhadap volume baris sumber (default "tambah"). */
  op?: "tambah" | "kurang";
}

export interface VolRow {
  id: string;
  ket: string;
  kind: VolKind;
  n: number;
  p?: number;
  l?: number;
  l2?: number;
  t?: number;
  k?: number;
  src?: "bim";
  /** Satuan dimensi baris (P1); kosong = "m". */
  unit?: VolumeUnit;
  /** Desimal tampilan 0–6 (P1); kosong = bawaan. Nilai tersimpan tetap presisi penuh. */
  dec?: number;
  /** Sumber nilai stabil (P4); kosong = baris mandiri. */
  ref?: VolRef;
  /** Rumus asli dimensi (Lembar Volume); nilai hasil tetap di p/l/t/n/k dan dihitung ulang otomatis. */
  expr?: Partial<Record<"p" | "l" | "t" | "n" | "k", string>>;
  /** Kode templat asal (P5) untuk jejak; kosong = bukan dari templat. */
  tpl?: string;
}

/** Medan metadata teknis pekerjaan (P1) — semua opsional agar data lama utuh. */
export interface ItemMeta {
  lantai?: string;
  zona?: string;
  grid?: string;
  tipe?: string;
  gambar?: string;
  revisi?: string;
  catatan?: string;
}

/**
 * Tipe kolom tabel volume fleksibel (P1). Setiap tipe menentukan bentuk nilai sel yang sah:
 * - number   : angka berhingga (presisi penuh)
 * - text     : teks bebas
 * - choice   : teks yang wajib ada di options kolom
 * - percent  : angka dalam poin persen (12.5 = 12,5 %)
 * - unit     : angka dengan satuan wajib (mis. "m²")
 * - formula  : ekspresi asli di sel.raw; nilai cache numerik di sel.value (dihitung A3/P2)
 * - reference: sel.refIds menunjuk ID stabil target; nilai cache di sel.value (P4/A4)
 * - bim      : angka hasil model BIM; sel.refIds boleh memuat ID elemen
 */
export type VolumeColumnType = "number" | "text" | "choice" | "percent" | "unit" | "formula" | "reference" | "bim";

/** Status sel tampilan/validasi (bukan nilai). */
export type VolumeCellStatus = "ok" | "warn" | "error" | "stale" | "empty";

/**
 * Satu kolom tabel volume. `id` adalah identitas stabil kolom (tidak berubah saat rename,
 * geser, sembunyikan) dan BERBEDA dari `paramId` (identitas parameter katalog milik A5).
 */
export interface VolumeColumn {
  /** ID stabil kolom dalam tabel; tidak pernah diganti dengan paramId. */
  id: string;
  /** ID parameter katalog asal (A5), bila kolom menampilkan parameter bersama. */
  paramId?: string;
  name: string;
  type: VolumeColumnType;
  /** Satuan nilai (kolom `unit` wajib mengisi; kolom lain opsional). */
  unit?: string;
  /** Presisi tampilan 0–6; nilai tersimpan tetap presisi penuh. */
  dec?: number;
  /** Lebar tampilan (px), bukan data hitung. */
  width?: number;
  /** Kolom disembunyikan: data dan rumus TETAP ada, hanya tidak tampil. */
  hidden?: boolean;
  /** Kolom terkunci: nilai tidak boleh diubah pengguna lewat UI. */
  locked?: boolean;
  /** Pilihan sah untuk kolom bertipe choice. */
  options?: string[];
  /** Target referensi kolom (tipe reference); sel boleh menambah refIds. */
  ref?: VolRef;
  /** Filter model untuk kolom bertipe bim. */
  bim?: { cat?: string; type?: string; level?: string };
  /** Peran tampilan: dimensi, masukan, keluaran, atau metadata. */
  role?: "dimension" | "input" | "output" | "meta";
}

/**
 * Satu sel tabel. Selalu menyimpan ekspresi/teks ASLI yang diketik (`raw`) terpisah dari
 * nilai ternormalisasi presisi penuh (`value`), plus presisi tampilan, satuan, dan ID referensi.
 */
export interface VolumeCell {
  /** Ekspresi atau teks asli seperti diketik pengguna (termasuk "=…"); tidak pernah dieksekusi di sini. */
  raw?: string;
  /** Nilai ternormalisasi presisi penuh. Kosong = belum ada nilai (BUKAN nol). */
  value?: number | string | null;
  /** Presisi tampilan saat disimpan (0–6). */
  dec?: number;
  /** Satuan nilai saat disimpan. */
  unit?: string;
  /** ID stabil yang dirujuk sel ini (rincian/pekerjaan/sheet/elemen BIM). */
  refIds?: string[];
  status?: VolumeCellStatus;
  /** Pesan validasi terakhir untuk ditampilkan (bukan data bisnis). */
  msg?: string;
}

/** Satu baris tabel: ID stabil baris + peta sel per ID kolom. */
export interface VolumeTableRow {
  id: string;
  cells: Record<string, VolumeCell>;
}

/** Satu tabel volume milik pekerjaan. Banyak tabel per pekerjaan; hanya satu yang aktif. */
export interface VolumeTable {
  /** ID stabil tabel (unik minimal dalam satu pekerjaan). */
  id: string;
  name: string;
  /** Versi bentuk tabel untuk migrasi; kosong = 1. */
  schema?: number;
  columns: VolumeColumn[];
  /** Slot alamat rumus A1, independen dari urutan tampilan; null = kolom terhapus. */
  formulaColumnOrder?: (string | null)[];
  rows: VolumeTableRow[];
  /** Satu kolom keluaran aktif per tabel; kosong = tabel belum berkeluaran. */
  outputColumnId?: string;
}

export interface ElFilter {
  cat: string;
  type?: string;
  level?: string;
}

export interface WorkItem {
  /** ID internal stabil (B01) — terpisah dari nomor struktur dan kode AHSP. */
  id: string;
  level: number;
  type: "group" | "item";
  name: string;
  unit?: string;
  /** Kode AHSP; boleh dipakai berulang pada banyak pekerjaan. */
  ahsp?: string;
  /** Harga satuan langsung bila tanpa analisa (B04). */
  price?: number;
  /** Rumus harga satuan bila diisi dengan "=…" (mis. "=2*15000"). Nilai presisi tetap ada di price. */
  priceExpr?: string;
  /** Volume input langsung bila tanpa rincian. */
  qty?: number;
  /** Rumus volume bila diisi dengan "=…". Nilai presisi tetap ada di qty. */
  qtyExpr?: string;
  /** Galat rumus volume terakhir; qty menyimpan nilai sah terakhir dan ekspor final ditahan. */
  qtyError?: string;
  /** Kode pekerjaan bebas (opsional) — identitas tampilan terpisah dari ID internal. */
  code?: string;
  /** Lokasi pekerjaan (opsional). */
  loc?: string;
  /** Kategori bebas (opsional). */
  cat?: string;
  vol?: VolRow[];
  el?: ElFilter;
  measure?: Measure;
  /** Sumber pekerjaan (kanonis N3/K2): token persis `[NONPPN]` di medan ini yang mengeluarkan item dari dasar PPN. Kosong = belum diklasifikasi; token pada uraian lama TIDAK dipindah diam-diam (lihat daftar konfirmasi nonppnConfirmationList). */
  source?: string;
  /** Metadata teknis P1 (lantai/zona/grid/tipe/gambar/revisi/catatan). Diwarisi dari leluhur bila kosong. */
  meta?: ItemMeta;
  /** Tabel volume fleksibel (P1). Aditif: `vol` lama tetap ada dan tetap sah. */
  volTables?: VolumeTable[];
  /** Satu tabel aktif per pekerjaan (P1); keluaran tabel aktif yang dihitung, tabel lain tidak. */
  activeVolTableId?: string;
  /** Kunci harga manual pada pekerjaan (tidak berubah saat pembaruan HSD/katalog). */
  lockedPrice?: boolean;
  /** Spesifikasi alternatif pekerjaan (opsional). */
  altSpec?: string;
  /** Penanda verifikasi harga: terverifikasi aktual vs simulasi demonstrasi vs manual terkunci. */
  priceStatus?: "terverifikasi-aktual" | "simulasi-demo" | "manual-terkunci";
}

export interface ProjectInfo {
  /** Versi skema data proyek; 1 = Putaran 1, 2 = Putaran 2 (kode pekerjaan, rumus tersimpan, pajak per proyek). */
  schema?: number;
  name: string;
  lokasi: string;
  tahun: number;
  pemilik: string;
  sumberHarga: string;
  acuan: string;
  overhead: number;
  profit: number;
  ppn: number;
  durasi: number;
  minggu: number;
  luas: number;
  lantai: number;
  /** Buku harga wilayah/periode yang dipilih proyek. */
  priceBookId?: string;
  /** Pembulatan total proyek (K3); opsional — jalur kanonis memakai default paritas 1000/true bila kosong. */
  rounding?: number;
  roundDown?: boolean;
}

/** Satu harga efektif beku milik proyek (skema L41 `hargaEfektifProyek`): harga saat proyek dikunci, BUKAN harga master terkini. */
export interface SnapshotHargaEfektif {
  resourceId: string;
  datasetId: string;
  versiDataset: string;
  satuan: string;
  hargaDasarSaatPin: number;
  faktorSaatPin: number;
  /** hargaDasarSaatPin × faktorSaatPin, atau override proyek saat pin bila override ikut dibekukan pemanggil. */
  hargaEfektif: number;
  statusVerifikasiSaatPin: string;
}

/** Pin snapshot harga milik PROYEK (skema L41 `snapshotProyek`, lot L95): pembaruan master tidak mengubah RAB lama karena hitung ulang memakai harga beku ini. */
export interface SnapshotProyek {
  datasetId: string;
  versiDatasetDipin: string;
  priceBookId: string;
  faktorSaatPin: number;
  schemaVersion: string;
  hargaEfektif: SnapshotHargaEfektif[];
  dikunciPada: string;
  hashSnapshot: string;
}

/** Satu jejak harga terapan milik proyek (keputusan katalog/manual/pin pada previewApply agen 3). */
export interface PriceTrace {
  resourceId: string;
  /** ID asal pada katalog bila dipetakan eksplisit ke resourceId proyek yang berbeda (aktual-1). */
  catalogResourceId?: string;
  observationId?: string;
  source?: string;
  sourceId?: string;
  sourceLocator?: string;
  /** SHA-256 artefak sumber bila tersedia dari paket/sumber (tidak dikarang domain). */
  sourceHash?: string;
  kelas?: string;
  period?: string;
  region?: string;
  edition?: string;
  /** null = tidak dinyatakan sumber; jangan diisi tebakan. */
  taxIncluded?: boolean | null;
  shippingIncluded?: boolean | null;
  verificationStatus?: string;
  catalogVersion: string;
  unit: string;
  effectiveBefore: number | null;
  effectiveAfter: number;
  origin: "catalog" | "manual" | "pin";
  replacedOrigin: "manual" | "pin" | "catalog" | null;
  reason: string;
  decidedAt: string;
  rowIds: string[];
}

/** Pengaturan rincian volume tingkat sheet (P1). Kosong = perilaku lama. */
export interface VolumeSettings {
  /** Satuan dimensi bawaan untuk baris baru. */
  unit?: VolumeUnit;
  /** Desimal tampilan bawaan 0–6. */
  dec?: number;
}

/** Satu masukan templat volume (P5), mis. panjang/lebar/tinggi/jumlah. */
export interface VolumeTemplateInput {
  /** Kunci identifier yang dipakai ekspresi keluaran (huruf/angka/_). */
  key: string;
  label: string;
  /** Satuan masukan (m, m², m³, buah, …). */
  unit: string;
  default?: number;
}

/** Satu komponen keluaran templat volume (P5): pekerjaan + rumus dari masukan. */
export interface VolumeTemplateOutput {
  name: string;
  unit: string;
  /** Ekspresi aritmetika aman (+ - * / kurung, kunci masukan, angka). Tidak ada fungsi/eval. */
  expr: string;
  /** Jenis baris rincian bawaan bila komponen membuat baris volume. */
  kind?: VolKind;
  /** Rasio opsional (mis. kg/m³) yang menghasilkan keluaran berlabel estimasi. */
  ratio?: number;
  ratioUnit?: string;
  /** True = baris hasil rasio, bukan BBS/detail pasti. */
  estimate?: boolean;
}

/** Templat volume pakai ulang (P5), disimpan per sheet pada Project.volumeTemplates. */
export interface VolumeTemplate {
  id: string;
  name: string;
  /** Kelompok tampilan, mis. "dinding", "galian", "panjang", "luasan". */
  group: string;
  inputs: VolumeTemplateInput[];
  outputs: VolumeTemplateOutput[];
}

export interface Project {
  id: string;
  /** Revisi transaksi harga (agen 3); kosong = 0. Naik tepat 1 per applyApproved sukses. */
  revision?: number;
  /** Jejak harga terapan; bertahan di berkas proyek (skema tetap 6, medan opsional). */
  priceTraces?: PriceTrace[];
  info: ProjectInfo;
  items: WorkItem[];
  notes: Record<string, string>;
  sched: Record<string, { start: number; dur: number }>;
  prog: Record<string, number>;
  act: Record<string, number>;
  hasModel: boolean;
  sample?: boolean;
  /** Penyesuaian harga dasar khusus proyek (menimpa master). Masuk transaksi undo. */
  priceOv?: Record<string, number>;
  /** Pin harga beku saat proyek dikunci (L41/L95). Bila terisi, effPrice memakai hargaEfektif snapshot di atas harga master hidup; proyek tanpa pin tetap mengikuti master. */
  snapshotProyek?: SnapshotProyek;
  customResources?: Resource[];
  customAhsp?: Ahsp[];
  bbs?: BbsRow[];
  bim?: BimState;
  schedule?: ScheduleState;
  commercial?: CommercialState;
  /** Multi-RAB (O1): pohon lokasi/gedung/RAB. Tidak ada = proyek tunggal lama (perilaku 02). */
  multiRab?: MultiRab;
  /** Pengaturan rincian volume (P1). Opsional; kosong = perilaku lama. */
  volume?: VolumeSettings;
  /** Templat volume milik sheet ini (P5). Opsional. */
  volumeTemplates?: VolumeTemplate[];
  /** Perlindungan harga sumber daya manual (ID sumber daya terkunci tidak diubah impor/bulk HSD). */
  lockedResources?: Record<string, true>;
  /** Metadata wilayah, periode, sumber harga, dan versi database HSD aktif pada proyek. */
  hsdMeta?: HsdDatasetMeta;
  /** Riwayat versi pembaruan HSD untuk rollback aman tanpa memutus ID sumber daya/AHSP. */
  hsdHistory?: HsdVersionSnapshot[];
  /** Konfigurasi tata letak cetak, margin, penjilidan buku, dan header per dokumen/proyek. */
  printSettings?: ProjectPrintConfig;
  /** Konfigurasi kolom & parameter kustom Lembar Kerja Volume mirip Excel. */
  volSheetPrefs?: VolumeWorksheetPrefs;
  /** Pengaturan analisis & penawaran peserta; berlaku untuk seluruh proyek. */
  analysis?: ProjectAnalysis;
  /** Data siklus proyek: paket, register perencana/pengawas/kontraktor, dan status tahap. */
  siklus?: Siklus;
}

export interface HsdDatasetMeta {
  provinsi: string;
  kabupatenKota: string;
  tahun: number;
  periode: string;
  sumberHarga: string;
  versiDatabase: string;
  statusVerifikasi: "terverifikasi-aktual" | "simulasi-demo" | "campuran";
  updatedAt?: string;
}

export interface HsdVersionSnapshot {
  id: string;
  version: string;
  createdAt: string;
  label: string;
  meta: HsdDatasetMeta;
  priceBookId?: string;
  priceOv: Record<string, number>;
  /** Harga proyek per lembar nonaktif, agar rollback memulihkan setiap gedung persis. */
  sheetOv?: Record<string, Record<string, number>>;
  lockedResources?: Record<string, true>;
}

export type PrintHeaderMode = "first-page" | "every-page" | "custom-pages" | "disabled";
export type BindingSide = "left" | "right" | "top";
export type PrintScaleMode = "fit-width" | "actual" | "custom";

export interface DocumentPageSetup {
  paper: string;
  orient: "portrait" | "landscape";
  widthMm?: number;
  heightMm?: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  headerMm: number;
  footerMm: number;
  gutterMm: number;
  bindingSide: BindingSide;
  mirrorMargins: boolean;
  presetName?: string;
  docHeaderMode: PrintHeaderMode;
  customHeaderPages?: string;
  repeatTableHeader: boolean;
  signatureLastPageOnly: boolean;
  showPageNumbers: boolean;
  footerText?: string;
  companyName?: string;
  companySubtitle?: string;
  scaleMode: PrintScaleMode;
  customScalePct: number;
  manualBreaks?: number[];
}

export interface ProjectPrintConfig {
  defaultSetup: DocumentPageSetup;
  byDocument?: Record<string, Partial<DocumentPageSetup>>;
  templates?: { id: string; name: string; setup: DocumentPageSetup }[];
}

export interface VolumeParamDef {
  id: string;
  key: string;
  label: string;
  unit: string;
  defaultValue?: number;
}

export interface VolumeWorksheetPrefs {
  visibleCols?: string[];
  colOrder?: string[];
  colWidths?: Record<string, number>;
  colLabels?: Record<string, string>;
  colUnits?: Record<string, string>;
  customParams?: VolumeParamDef[];
  namedValues?: Record<string, number>;
}

export interface BbsRow {
  id: string; itemId: string; mark: string; diameter: number; shape: string;
  a: number; b: number; c: number; hook: number; lap: number; qty: number;
}
export interface ModelElement {
  id: number; cat: string; type: string; level: string; mark: string;
  x: number; y: number; z: number; dx: number; dy: number; dz: number; b: number; h: number; len: number;
  globalId?: string; material?: string;
}
export interface BimRuleOverride { id: string; enabled?: boolean; ahsp?: string; steelRatio?: number }
export interface BimState {
  source: "simulated" | "revit-json" | "ifc-step";
  revision: number; fileName?: string; elements?: ModelElement[]; rules?: BimRuleOverride[];
  snapshot?: { revision: number; signatures: Record<string, string>; takenAt: number };
  ifcEntities?: { id: string; type: string; name: string }[];
  lastSync?: number;
}
export type DepType = "FS" | "SS" | "FF" | "SF";
export interface Dependency { id: string; from: string; to: string; type: DepType; lag: number }
export interface ScheduleState {
  calendar?: { startDate: string; workdays: number[]; holidays: string[] };
  dependencies?: Dependency[];
  crew?: Record<string, number>;
  /** Revisi time schedule dibuka: jadwal pekerjaan yang sudah ditagih boleh diubah (nilai termin tetap terkunci). */
  revisi?: boolean;
  baseline?: { createdAt: number; total: number; sched: Record<string, {start:number;dur:number}>; prog: Record<string, number> };
}
export interface ActualEntry { id:string; week:number; activityId:string; category:string; amount:number; note:string }
export interface OpnameEntry { id:string; week:number; activityId:string; pct:number; note:string }
export interface TermEntry { id:string; name:string; week:number; gross:number; retention:number; downPayment:number; previous:number; net:number; /** Snapshot kontrak agen 2 (validasi): dasar opname terbeku per aktivitas saat termin diterbitkan. Opsional agar impor lama kompatibel; tanpa ini riwayat ambigu. */ basis?: Record<string, { pct: number; amount: number }> }
export interface PaymentEntry { id:string; week:number; termId:string; amount:number; note:string }
export interface CommercialState {
  retentionPct?: number; downPaymentPct?: number; actualEntries?: ActualEntry[]; opname?: OpnameEntry[];
  terms?: TermEntry[]; payments?: PaymentEntry[];
}

export interface Resource {
  id: string;
  /** ID unik permanen sumber daya (independen dari nama, harga, baris, atau lokasi geografis). */
  uid?: string;
  /** Kode sumber daya standar (mis. L.01, M.015, E.012). */
  stdCode?: string;
  kind: "upah" | "bahan" | "alat";
  name: string;
  /** Spesifikasi teknis sumber daya untuk membedakan varian sejenis. */
  spec?: string;
  /** Daftar alias pencocokan otomatis terkendali saat impor HSD Excel/CSV. */
  aliases?: string[];
  unit: string;
  /** Konversi satuan kompatibel: satuanAlternatif -> faktor pengali ke satuan kanonis (mis. zak: 50 -> 1 zak = 50 kg). */
  unitConversions?: Record<string, number>;
  price: number;
  /** Status harga: terverifikasi aktual vs simulasi demonstrasi. */
  priceStatus?: "terverifikasi-aktual" | "simulasi-demo";
  /** Metadata sumber pustaka (DTO N3); kosong untuk sumber proyek lama. */
  source?: string;
}

export interface Ahsp {
  /** ID unik permanen analisa AHSP (independen dari kode tampilan maupun urutan). */
  uid?: string;
  code: string;
  name: string;
  /** Spesifikasi pembeda untuk analisa dengan kode keluarga serupa. */
  spec?: string;
  /** Kelompok/divisi konstruksi (Umum, Tanah, Pondasi, Beton, Baja, Arsitektur, MEP, K3, Lanskap). */
  division?: string;
  unit: string;
  comps: [string, number][];
  /** Tarif internal AHSP (%) tersimpan (K1). Hidup hanya bila markup proyek 0; markup proyek >0 mematikannya tanpa menimpanya. Kosong = 0 (data lama). */
  overhead?: number;
  /** Konfigurasi persentase profit internal AHSP opsional. */
  profit?: number;
  /** Acuan regulasi/standar resmi dan versi referensi AHSP. */
  sourceRef?: string;
  version?: string;
  verifiedStatus?: "referensi-standar" | "kustom-proyek" | "simulasi-demo";
  /** Bulatkan komponen ke 2 desimal sebelum tarif (K3, properti AHSP — bukan rounding proyek). Default false. */
  roundComponents?: boolean;
}

export interface LogEntry {
  t: number;
  pid: string;
  label: string;
  itemId?: string;
}
