// Saran pemetaan volume eksternal -> pekerjaan RAB (agen 1, koreksi akhir-1).
// Sumber aturan: 16 entri ASLI PEMETAAN_REVIT (paket/src/lib/katalog.ts pada ZIP katalog,
// diekstrak statis oleh next/tools/extract-pemetaan-revit.py — bukan aturan sintetis P2 awal).
// Murni: tidak memutasi proyek/model, tidak mengganti volume manual, tidak menyimpan geometri.
// Keputusan dalam cakupan proyek+pekerjaan+elemen+versi+bukti+kuantitas: satu keputusan tidak
// menyembunyikan kandidat lain; data berubah menuntut tinjau ulang.
import type { Measure, Project } from "./types";

export interface PemetaanAsli {
  no: number;
  kategori: string;
  elemen: string;
  wbs: string;
  kuantitas: string;
  catatan: string;
}

/** 16 entri asli PEMETAAN_REVIT (verbatim istilah sumber; diekstrak statis, lihat tools). */
export const PEMETAAN_ASLI: PemetaanAsli[] = [
  { no: 1, kategori: "Walls", elemen: "Dinding bata / batako / beton ringan", wbs: "CK 3.6 Pasangan dinding", kuantitas: "Area bersih setelah bukaan, m2", catatan: "Plester, acian, dan cat adalah item terpisah; jangan digabung ke dinding" },
  { no: 2, kategori: "Walls", elemen: "Dinding beton / shear wall", wbs: "CK 2.2 — beton, penulangan dan bekisting", kuantitas: "Volume beton m3, tulangan kg dari BBS", catatan: "Satu elemen Revit menghasilkan tiga item AHSP" },
  { no: 3, kategori: "Structural Columns", elemen: "Kolom beton bertulang", wbs: "CK 2.2 — beton bertulang", kuantitas: "m3, kg, m2 bekisting", catatan: "Tinggi bersih antarlantai; perancah mengikuti item bekisting" },
  { no: 4, kategori: "Structural Framing", elemen: "Balok dan ring balk", wbs: "CK 2.2 — beton bertulang", kuantitas: "m3, kg, m2", catatan: "Koefisien pembesian balok berubah pada edisi 2026 — pastikan edisinya" },
  { no: 5, kategori: "Floors", elemen: "Pelat lantai", wbs: "CK 2.2 + 3.9 penutup lantai", kuantitas: "m3 beton, m2 finishing", catatan: "Floor type berlapis perlu dipecah per lapisan" },
  { no: 6, kategori: "Structural Foundation", elemen: "Pondasi telapak, sloof, batu kali", wbs: "CK 1.2 galian + 2.2 struktur bawah", kuantitas: "m3 galian terpisah dari m3 pondasi", catatan: "Galian tidak ada di model Revit; hitung dari dimensi pondasi dan aturan kerja" },
  { no: 7, kategori: "Roofs", elemen: "Rangka dan penutup atap", wbs: "CK 2.1 rangka atap baja ringan + 3.1 penutup atap", kuantitas: "m2 bidang miring, bukan proyeksi", catatan: "Bubungan, talang, dan lisplang per m'" },
  { no: 8, kategori: "Ceilings", elemen: "Plafon gypsum / GRC", wbs: "CK 3.5 Langit-langit", kuantitas: "m2", catatan: "Rangka hollow biasanya sudah termasuk di item plafon — periksa komponennya" },
  { no: 9, kategori: "Doors / Windows", elemen: "Kusen, daun pintu, jendela", wbs: "CK 3.11 Pintu dan jendela", kuantitas: "m3 kusen atau buah, sesuai item", catatan: "Engsel, kunci, dan kaca sering item sendiri" },
  { no: 10, kategori: "Pipes", elemen: "Pipa air bersih dan air kotor", wbs: "CK 6.4 Plumbing", kuantitas: "m' per diameter dan kelas pipa", catatan: "Divisi ini yang paling banyak berubah di 2026; aksesori kini lebih rinci" },
  { no: 11, kategori: "Plumbing Fixtures", elemen: "Kloset, wastafel, floor drain", wbs: "CK 3.18 Perlengkapan sanitair", kuantitas: "buah", catatan: "Item saniter ditandai berubah pada indeks lampiran" },
  { no: 12, kategori: "Ducts / Mechanical Equipment", elemen: "Ducting, AC, pompa", wbs: "CK 5.5 unit AC (lainnya perlu telaah)", kuantitas: "kg BJLS atau unit", catatan: "Unit AC dan pompa umumnya penawaran pabrikan, bukan koefisien standar" },
  { no: 13, kategori: "Electrical Fixtures / Conduits", elemen: "Kabel, konduit, armatur, panel", wbs: "CK 5.1 Elektrikal", kuantitas: "m' kabel, titik, unit", catatan: "Titik lampu dan kabel tidak boleh dihitung dua kali" },
  { no: 14, kategori: "Topography / Site", elemen: "Pembersihan, galian, timbunan, jalan kawasan", wbs: "CK 1.1-1.3 dan 7 / BM C", kuantitas: "m2, m3 dengan faktor pemampatan Lampiran II", catatan: "Volume lepas, asli, dan padat harus dinyatakan" },
  { no: 15, kategori: "Planting", elemen: "Pohon, semak, rumput", wbs: "CK 4.1 Penanaman", kuantitas: "buah per ukuran polybag, m2 rumput", catatan: "Harga tanaman wajib lokal dan termasuk pengiriman" },
  { no: 16, kategori: "Structural Framing (Steel)", elemen: "Profil baja, gording, bresing", wbs: "CK 2.3 Baja profil", kuantitas: "kg dari berat profil", catatan: "Berat profil belum ada di pustaka — lihat daftar kekosongan" },
];

export interface ExternalQuantity {
  uid: string;
  category: string | null;
  typeName?: string | null;
  level?: string | null;
  material?: string | null;
  method: string;
  unit: string;
  /** null = Periksa (gagal baca) — tidak pernah menjadi 0. */
  quantity: number | null;
  /** Label asal: "simulasi" untuk model sintetis, selain itu sumber eksternal (mis. dokumen Revit). */
  source: string;
  /** Kunci bukti: key bacaan N5 / stempel model+elemen. */
  evidence: string;
  /** Versi data (stamp snapshot / revisi model); default diturunkan dari evidence. */
  version?: string;
  /** Basis volume bacaan (mis. lepas/asli/padat untuk site) bila dinyatakan sumber. */
  basis?: string | null;
  stale?: boolean;
}

export interface SuggestionRule {
  id: string;
  sumberNo: number;
  title: string;
  purpose: string;
  categories: string[];
  methods: string[];
  unit: string;
  measure: Measure | null;
  ahsp: string;
  criteria: string;
  materialKeywords?: string[];
  typeKeywords?: string[];
}

const WALL = ["Walls", "Dinding"];
const BETON_WALL_TYPE = ["beton", "shear"];

/** Aturan diturunkan dari 16 entri asli (tiap entri >= 1 aturan; satu elemen bisa menghasilkan >1 saran). */
export const SUGGESTION_RULES: SuggestionRule[] = [
  // Sumber 1 — Walls bata: badan dinding; plester/acian/cat item TERPISAH (catatan asli).
  { id: "PR-01", sumberNo: 1, title: "Pasangan dinding", purpose: "pasangan", categories: WALL, methods: ["area"], unit: "m²", measure: null, ahsp: "D.01", criteria: "Walls/Dinding bata + area bersih setelah bukaan (m²); plester/acian/cat adalah item terpisah" },
  { id: "PR-01-PL", sumberNo: 1, title: "Plesteran dinding", purpose: "plester", categories: WALL, methods: ["material_area"], unit: "m²", measure: null, ahsp: "D.02", criteria: "Material plester/mortar/render pada dinding — item terpisah dari pasangan", materialKeywords: ["plester", "mortar", "render"] },
  { id: "PR-01-AC", sumberNo: 1, title: "Acian dinding", purpose: "acian", categories: WALL, methods: ["material_area"], unit: "m²", measure: null, ahsp: "D.03", criteria: "Material acian/skim/plamir pada dinding — item terpisah dari pasangan", materialKeywords: ["acian", "skim", "plamir"] },
  { id: "PR-01-CA", sumberNo: 1, title: "Pengecatan dinding", purpose: "cat", categories: WALL, methods: ["material_area"], unit: "m²", measure: null, ahsp: "C.01", criteria: "Material cat/paint pada dinding — item terpisah dari pasangan", materialKeywords: ["cat", "paint"] },
  // Sumber 2 — Walls beton/shear: satu elemen menghasilkan tiga item.
  { id: "PR-02B", sumberNo: 2, title: "Beton dinding beton/shear wall", purpose: "beton", categories: WALL, methods: ["volume"], unit: "m³", measure: "beton", ahsp: "B.02", criteria: "Walls bertipe beton/shear + volume m³ (satu elemen -> tiga item)", typeKeywords: BETON_WALL_TYPE },
  { id: "PR-02K", sumberNo: 2, title: "Bekisting dinding beton/shear wall", purpose: "bekisting", categories: WALL, methods: ["exterior"], unit: "m²", measure: "bekisting", ahsp: "", criteria: "Walls bertipe beton/shear + exterior m²; kode bekisting dinding mengikuti AHSP proyek", typeKeywords: BETON_WALL_TYPE },
  { id: "PR-02T", sumberNo: 2, title: "Tulangan dinding beton (BBS)", purpose: "besi", categories: WALL, methods: ["weight"], unit: "kg", measure: "besi", ahsp: "B.03", criteria: "Walls bertipe beton/shear + weight kg dari BBS (catatan asli)", typeKeywords: BETON_WALL_TYPE },
  // Sumber 3 — Structural Columns.
  { id: "PR-03B", sumberNo: 3, title: "Beton kolom", purpose: "beton", categories: ["Structural Columns", "Kolom"], methods: ["volume"], unit: "m³", measure: "beton", ahsp: "B.02", criteria: "Kolom + volume m³; tinggi bersih antarlantai" },
  { id: "PR-03K", sumberNo: 3, title: "Bekisting kolom", purpose: "bekisting", categories: ["Structural Columns", "Kolom"], methods: ["exterior"], unit: "m²", measure: "bekisting", ahsp: "B.05", criteria: "Kolom + exterior m² (perancah mengikuti item bekisting)" },
  { id: "PR-03T", sumberNo: 3, title: "Pembesian kolom", purpose: "besi", categories: ["Structural Columns", "Kolom"], methods: ["weight"], unit: "kg", measure: "besi", ahsp: "B.03", criteria: "Kolom + weight kg" },
  // Sumber 4 — Structural Framing (balok, bukan baja).
  { id: "PR-04B", sumberNo: 4, title: "Beton balok & ring balk", purpose: "beton", categories: ["Structural Framing", "Balok"], methods: ["volume"], unit: "m³", measure: "beton", ahsp: "B.02", criteria: "Structural Framing/Balok + volume m³" },
  { id: "PR-04K", sumberNo: 4, title: "Bekisting balok", purpose: "bekisting", categories: ["Structural Framing", "Balok"], methods: ["exterior"], unit: "m²", measure: "bekisting", ahsp: "B.06", criteria: "Structural Framing/Balok + exterior m²" },
  { id: "PR-04T", sumberNo: 4, title: "Pembesian balok", purpose: "besi", categories: ["Structural Framing", "Balok"], methods: ["weight"], unit: "kg", measure: "besi", ahsp: "B.03", criteria: "Balok + weight kg; koefisien pembesian balok berubah edisi 2026 — pastikan edisi (catatan asli)" },
  // Sumber 5 — Floors: beton + finishing per lapisan.
  { id: "PR-05B", sumberNo: 5, title: "Beton pelat lantai", purpose: "beton", categories: ["Floors", "Pelat"], methods: ["volume"], unit: "m³", measure: "beton", ahsp: "B.02", criteria: "Floors/Pelat + volume m³" },
  { id: "PR-05L", sumberNo: 5, title: "Penutup lantai (finishing)", purpose: "penutup-lantai", categories: ["Floors", "Pelat"], methods: ["material_area"], unit: "m²", measure: null, ahsp: "", criteria: "Material penutup granit/keramik/finishing (m²) — floor type berlapis dipecah per lapisan; pilih AHSP lantaigranite/keramik proyek", materialKeywords: ["granit", "keramik", "penutup", "finishing"] },
  // Sumber 6 — Foundation: beton pondasi/sloof terpisah dari galian.
  { id: "PR-06G", sumberNo: 6, title: "Galian pondasi", purpose: "galian", categories: ["Structural Foundation", "Pondasi", "Sloof"], methods: ["volume"], unit: "m³", measure: null, ahsp: "T.04", criteria: "Volume galian m³ bertipe galian — dihitung dari dimensi pondasi (tidak ada di model Revit)", typeKeywords: ["galian", "excavat"] },
  { id: "PR-06B", sumberNo: 6, title: "Beton pondasi & sloof", purpose: "beton", categories: ["Structural Foundation", "Pondasi", "Sloof"], methods: ["volume"], unit: "m³", measure: "beton", ahsp: "B.02", criteria: "Pondasi telapak/sloof/batu kali + volume m³ pondasi (bukan galian)" },
  // Sumber 7 — Roofs: bidang miring, bukan proyeksi.
  { id: "PR-07R", sumberNo: 7, title: "Rangka atap", purpose: "rangka-atap", categories: ["Roofs", "Atap"], methods: ["area"], unit: "m²", measure: null, ahsp: "A.02", criteria: "Roofs bertipe rangka + bidang miring m² (bukan proyeksi)", typeKeywords: ["rangka"] },
  { id: "PR-07P", sumberNo: 7, title: "Penutup atap", purpose: "penutup-atap", categories: ["Roofs", "Atap"], methods: ["area"], unit: "m²", measure: null, ahsp: "A.03", criteria: "Roofs bertipe penutup/genteng + bidang miring m²; bubungan/talang/lisplang per m' terpisah", typeKeywords: ["penutup", "genteng"] },
  // Sumber 8 — Ceilings.
  { id: "PR-08", sumberNo: 8, title: "Plafon gypsum/GRC", purpose: "plafon", categories: ["Ceilings", "Plafon"], methods: ["area"], unit: "m²", measure: null, ahsp: "P.01", criteria: "Ceilings/Plafon + area m²; rangka hollow biasanya sudah di item — periksa komponen" },
  // Sumber 9 — Doors/Windows: kusen (m3 asli) dan daun (buah).
  { id: "PR-09K", sumberNo: 9, title: "Kusen", purpose: "kusen", categories: ["Doors / Windows", "Kusen", "Pintu", "Jendela"], methods: ["length"], unit: "m³", measure: null, ahsp: "K.01", criteria: "Kusen + length — kuantitas asli m3 kusen sesuai item (AHSP kusen proyek per m' perlu konversi sadar, tidak otomatis)" },
  { id: "PR-09D", sumberNo: 9, title: "Daun pintu/jendela", purpose: "daun", categories: ["Doors / Windows", "Kusen", "Pintu", "Jendela"], methods: ["count"], unit: "buah", measure: null, ahsp: "K.03", criteria: "Daun pintu/jendela + count buah; engsel/kunci/kaca sering item sendiri" },
  // Sumber 10 — Pipes per diameter.
  { id: "PR-10", sumberNo: 10, title: "Pipa air bersih/kotor", purpose: "pipa", categories: ["Pipes", "Pipa"], methods: ["length"], unit: "m'", measure: null, ahsp: "M.01", criteria: "Pipes/Pipa + length m' per diameter dan kelas pipa; sesuaikan AHSP diameter (M.01/M.02)" },
  // Sumber 11 — Plumbing fixtures per tipe.
  { id: "PR-11", sumberNo: 11, title: "Perlengkapan sanitair", purpose: "sanitair", categories: ["Plumbing Fixtures", "Sanitair"], methods: ["count"], unit: "buah", measure: null, ahsp: "", criteria: "Fixtures + count buah per tipe: kloset (M.03), wastafel (M.04), floor drain (M.06)", typeKeywords: ["kloset", "wastafel", "floor drain", "sanitair"] },
  // Sumber 12 — Ducts/Mechanical: AC per unit; ducting perlu telaah pabrikan.
  { id: "PR-12A", sumberNo: 12, title: "Unit AC", purpose: "ac", categories: ["Ducts / Mechanical Equipment"], methods: ["count"], unit: "unit", measure: null, ahsp: "H.01", criteria: "Ducts bertipe AC + count unit (penawaran pabrikan, bukan koefisien standar)", typeKeywords: ["ac"] },
  { id: "PR-12D", sumberNo: 12, title: "Ducting (perlu telaah)", purpose: "ducting", categories: ["Ducts / Mechanical Equipment"], methods: ["weight"], unit: "kg", measure: null, ahsp: "", criteria: "Ducts bertipe duct + weight kg BJLS — item lain selain AC perlu telaah (catatan asli)", typeKeywords: ["duct"] },
  // Sumber 13 — Electrical: kabel (m') terpisah dari titik — anti dobel.
  { id: "PR-13K", sumberNo: 13, title: "Kabel/konduit", purpose: "kabel", categories: ["Electrical Fixtures / Conduits", "Elektrikal"], methods: ["length"], unit: "m'", measure: null, ahsp: "", criteria: "Kabel/konduit + length m' — jangan dihitung dua kali dengan titik lampu (catatan asli)" },
  { id: "PR-13T", sumberNo: 13, title: "Titik lampu/armatur", purpose: "titik", categories: ["Electrical Fixtures / Conduits", "Elektrikal"], methods: ["count"], unit: "ttk", measure: null, ahsp: "E.01", criteria: "Armatur/titik + count ttk (titik lampu E.01 / stop kontak E.02 sesuai tipe)" },
  // Sumber 14 — Topography/Site: basis volume wajib dinyatakan.
  { id: "PR-14P", sumberNo: 14, title: "Pembersihan lahan site", purpose: "pembersihan", categories: ["Topography / Site", "Site"], methods: ["area"], unit: "m²", measure: null, ahsp: "T.01", criteria: "Site + area m² pembersihan lahan" },
  { id: "PR-14G", sumberNo: 14, title: "Galian/timbunan site", purpose: "galian-site", categories: ["Topography / Site", "Site"], methods: ["volume"], unit: "m³", measure: null, ahsp: "T.04", criteria: "Site + volume m³ dengan faktor pemampatan Lampiran II; basis lepas/asli/padat harus dinyatakan sumber", typeKeywords: ["galian", "timbunan", "urugan"] },
  // Sumber 15 — Planting: buah per polybag + rumput m².
  { id: "PR-15T", sumberNo: 15, title: "Tanaman per buah", purpose: "tanaman", categories: ["Planting", "Tanaman"], methods: ["count"], unit: "buah", measure: null, ahsp: "", criteria: "Planting + count buah per ukuran polybag; harga wajib lokal termasuk pengiriman" },
  { id: "PR-15R", sumberNo: 15, title: "Rumput", purpose: "rumput", categories: ["Planting", "Tanaman"], methods: ["area"], unit: "m²", measure: null, ahsp: "", criteria: "Planting bertipe rumput + area m²" },
  // Sumber 16 — Structural steel.
  { id: "PR-16", sumberNo: 16, title: "Baja profil/gording/bresing", purpose: "baja", categories: ["Structural Framing (Steel)", "Baja"], methods: ["weight"], unit: "kg", measure: null, ahsp: "", criteria: "Profil baja/gording/bresing + weight kg dari berat profil; berat profil belum ada di pustaka (catatan asli)", typeKeywords: ["profil", "baja", "gording", "bresing"] },
];

export type SuggestionStatus = "saran" | "periksa" | "tolak-unit" | "duplikat" | "massa-ganda" | "stale";

export interface MappingSuggestion {
  id: string;
  ruleId: string;
  sumberNo: number;
  wbs: string;
  title: string;
  purpose: string;
  projectId: string;
  itemId?: string;
  uid: string;
  version: string;
  ahsp: string;
  quantity: number | null;
  unit: string;
  expectedUnit: string;
  origin: string;
  criteria: string;
  reason: string;
  evidence: string;
  evidenceKey: string;
  scopeKey: string;
  status: SuggestionStatus;
  readingUids: string[];
}

export interface SuggestionDecision {
  suggestionId: string;
  ruleId: string;
  projectId: string;
  itemId: string | null;
  uid: string;
  version: string;
  evidenceKey: string;
  /** Kuantitas yang diputuskan; berubahnya kuantitas -> tinjau ulang (cakupan baru). */
  quantity: number | null;
  choice: "pilih" | "tolak";
  at: string;
}

const qtyKey = (q: number | null) => (q === null ? "periksa" : String(Math.round(q * 1000) / 1000));

/** Cakupan keputusan: proyek + pekerjaan + elemen + aturan + versi + bukti + kuantitas. */
export function suggestionScopeKey(d: {
  projectId: string; itemId?: string | null; uid: string; ruleId: string;
  version: string; evidenceKey: string; quantity: number | null;
}): string {
  return [d.projectId, d.itemId ?? "baru", d.uid, d.ruleId, d.version, d.evidenceKey, qtyKey(d.quantity)].join("|");
}

export function applySuggestionDecision(decisions: SuggestionDecision[], d: SuggestionDecision): SuggestionDecision[] {
  const key = suggestionScopeKey(d);
  return [...decisions.filter((x) => suggestionScopeKey(x) !== key), d];
}

export function normalizeUnit(unit: string): string {
  return unit.trim().toLowerCase().replace(/\s+/g, "").replace(/m\^3/g, "m³").replace(/m3/g, "m³").replace(/m\^2/g, "m²").replace(/m2/g, "m²");
}

const normCat = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const catMatches = (text: string | null | undefined, cats: string[]) =>
  !!text && cats.some((c) => normCat(c) === normCat(text));

function ruleMatches(rule: SuggestionRule, input: ExternalQuantity): boolean {
  if (!catMatches(input.category, rule.categories)) return false;
  if (!rule.methods.includes(input.method)) return false;
  if (rule.materialKeywords) {
    const m = (input.material ?? "").toLowerCase();
    if (!m || !rule.materialKeywords.some((k) => m.includes(k))) return false;
  }
  if (rule.typeKeywords) {
    const t = (input.typeName ?? "").toLowerCase();
    if (!t || !rule.typeKeywords.some((k) => t.includes(k))) return false;
  }
  return true;
}

const typePrefix = (type?: string | null) => (type?.trim().split(/\s+/)[0] ?? "").toUpperCase();

function candidatesFor(p: Project, input: ExternalQuantity, rule: SuggestionRule) {
  return p.items.filter((it) => {
    if (it.type !== "item" || !it.el) return false;
    if (!catMatches(it.el.cat, rule.categories)) return false;
    if (rule.measure && it.measure && it.measure !== rule.measure) return false;
    if (it.el.type && input.typeName && it.el.type !== input.typeName && typePrefix(it.el.type) !== typePrefix(input.typeName)) return false;
    if (it.el.level && input.level && it.el.level !== input.level) return false;
    return true;
  });
}

const versionOf = (input: ExternalQuantity) => input.version?.trim() || input.evidence.split(":")[0] || input.source;

export function buildMappingSuggestions(
  inputs: ExternalQuantity[],
  p: Project,
  decisions: SuggestionDecision[] = [],
): MappingSuggestion[] {
  const decided = new Set(decisions.map((d) => suggestionScopeKey(d)));
  const out: MappingSuggestion[] = [];
  const claimed = new Set<string>();
  const seenUidCount = new Map<string, number>();

  for (const input of inputs) {
    const occurrence = (seenUidCount.get(input.uid) ?? 0) + 1;
    seenUidCount.set(input.uid, occurrence);
    const duplicateInput = occurrence > 1;
    const version = versionOf(input);
    for (const rule of SUGGESTION_RULES) {
      if (!ruleMatches(rule, input)) continue;
      const evidenceKey = `${input.evidence}|${input.method}|${normalizeUnit(input.unit)}|${input.category ?? ""}|${input.typeName ?? ""}|${input.level ?? ""}|${input.material ?? ""}|${input.basis ?? ""}`;
      const origin = input.source === "simulasi"
        ? `Simulasi (${input.evidence})`
        : `Eksternal: ${input.source} (${input.evidence})`;
      const targets = candidatesFor(p, input, rule);
      const expanded = targets.length ? targets : [undefined];
      for (const target of expanded) {
        const scope = suggestionScopeKey({ projectId: p.id, itemId: target?.id ?? null, uid: input.uid, ruleId: rule.id, version, evidenceKey, quantity: input.quantity });
        if (decided.has(scope)) continue;
        let status: SuggestionStatus;
        let reason: string;
        if (duplicateInput) {
          status = "duplikat";
          reason = "Bacaan duplikat (uid sama muncul lagi) — hanya kemunculan pertama yang dipakai";
        } else if (input.stale) {
          status = "stale";
          reason = "Bacaan stale (data lama) — tidak disarankan";
        } else if (input.quantity === null) {
          status = "periksa";
          reason = "Kuantitas bacaan Periksa (null) — menunggu pilihan/perbaikan sumber, tidak menjadi 0";
        } else if (normalizeUnit(input.unit) !== normalizeUnit(rule.unit)) {
          status = "tolak-unit";
          reason = `Satuan ${input.unit} tidak kompatibel — aturan meminta ${rule.unit} (${rule.criteria})`;
        } else if (claimed.has(input.uid)) {
          status = "massa-ganda";
          reason = "Bacaan yang sama sudah diklaim saran lain — tidak dihitung ganda";
        } else {
          status = "saran";
          claimed.add(input.uid);
          reason = target
            ? `Cocok dengan pekerjaan “${target.name}” (${target.id})`
            : `Tidak ada pekerjaan cocok — calon pekerjaan baru “${rule.title}” (dibuat hanya lewat sinkronisasi terpisah)`;
        }
        out.push({
          id: `${rule.id}:${input.uid}:${target?.id ?? "baru"}`,
          ruleId: rule.id,
          sumberNo: rule.sumberNo,
          wbs: PEMETAAN_ASLI.find((x) => x.no === rule.sumberNo)?.wbs ?? "",
          title: rule.title,
          purpose: rule.purpose,
          projectId: p.id,
          itemId: target?.id,
          uid: input.uid,
          version,
          ahsp: rule.ahsp,
          quantity: input.quantity,
          unit: input.unit,
          expectedUnit: rule.unit,
          origin,
          criteria: rule.criteria,
          reason,
          evidence: input.evidence,
          evidenceKey,
          scopeKey: scope,
          status,
          readingUids: [input.uid],
        });
      }
    }
  }
  return out;
}

/** Adaptor longgar bacaan snapshot N5 (struktural) -> ExternalQuantity, tanpa dependensi adapter. */
export function externalFromSnapshotReading(r: {
  key: string; uid: string; category: string | null; type_name: string | null;
  level: string | null; material: string | null; method: string; unit: string;
  quantity: number | null; source?: string | null; stale?: boolean; basis?: string | null;
}): ExternalQuantity {
  const modelId = r.key.split("/")[0] ?? "";
  return {
    uid: r.uid,
    category: r.category,
    typeName: r.type_name,
    level: r.level,
    material: r.material,
    method: r.method,
    unit: r.unit,
    quantity: r.quantity,
    source: "revit-json",
    evidence: r.key,
    version: modelId || undefined,
    basis: r.basis ?? null,
    stale: r.stale === true,
  };
}
