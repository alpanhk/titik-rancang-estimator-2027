// PROYEK DEMONSTRASI PROFESIONAL LENGKAP (Requirement 2)
// Lokasi: Kota Metro, Provinsi Lampung (Kode Wilayah BPS: 1872)
// Kompleks Pendidikan Terpadu Kota Metro — 7 Zona/Gedung, 18 Lembar RAB Disiplin Terpisah, 325+ Item Pekerjaan Bermakna.
// Membedakan secara transparan antara harga simulasi demonstrasi, harga terverifikasi aktual (referensi standar), dan harga manual terkunci.

import { EMBEDDED_DB_VERSION } from "./master";
import { lengkapiDemo } from "./demoSiklus";
import { evaluateExcelFormula } from "@/domain/excelFormulaEngine";
import { defaultPageSetup } from "@/domain/printLayout";
import type { MultiNode } from "@/domain/multiO";
import type { Ahsp, Project, ProjectInfo, VolKind, VolRow, WorkItem } from "@/domain/types";

export const DEMO_METRO_ID = "P-METRO-2027";

type VSpec = [ket: string, kind: VolKind, n: number, p?: number, l?: number, t?: number, x?: number];

interface ItemOpt {
  code?: string;
  qtyExpr?: string;
  lockedPrice?: boolean;
  altSpec?: string;
  priceStatus?: WorkItem["priceStatus"];
  source?: string;
  note?: string;
}

function makeSheetBuilder(sheetPrefix: string, baseInfo: ProjectInfo, priceOv: Record<string, number>, customAhsp: Ahsp[]) {
  let seq = 0;
  let lv = 0;
  const items: WorkItem[] = [];
  const sched: Project["sched"] = {};
  const notes: Record<string, string> = {};
  const nid = () => `${sheetPrefix}-${String(++seq).padStart(3, "0")}`;

  const G = (level: number, name: string, s?: [number, number]) => {
    const id = nid();
    items.push({ id, level, type: "group", name });
    lv = level + 1;
    if (s) sched[id] = { start: s[0], dur: s[1] };
    return id;
  };

  const I = (
    name: string,
    unit: string,
    ref: string | number,
    volSpec: VSpec[] | number,
    opt?: ItemOpt,
  ) => {
    const id = nid();
    const it: WorkItem = {
      id,
      level: lv,
      type: "item",
      name,
      unit,
      priceStatus: opt?.priceStatus ?? (typeof ref === "number" ? "manual-terkunci" : "simulasi-demo"),
      ...(opt?.code ? { code: opt.code } : {}),
      ...(opt?.lockedPrice ? { lockedPrice: true } : {}),
      ...(opt?.altSpec ? { altSpec: opt.altSpec } : {}),
      ...(opt?.source ? { source: opt.source } : {}),
    };
    if (typeof ref === "string") it.ahsp = ref;
    else it.price = ref;

    if (typeof volSpec === "number") {
      const v = opt?.qtyExpr ? evaluateExcelFormula(opt.qtyExpr).value : volSpec;
      if (v === null) throw new Error(`Rumus demo tidak sah: ${opt?.qtyExpr}`);
      it.qty = v;
      if (opt?.qtyExpr) it.qtyExpr = opt.qtyExpr;
    } else {
      it.vol = volSpec.map(([ket, kind, n, p, l, t, x], idx): VolRow => {
        const vr: VolRow = { id: `${id}-v${idx + 1}`, ket, kind, n };
        if (p !== undefined) vr.p = p;
        if (l !== undefined) vr.l = l;
        if (t !== undefined) vr.t = t;
        if (x !== undefined) {
          if (kind === "trap") vr.l2 = x;
          else vr.k = x;
        }
        return vr;
      });
    }
    if (opt?.note) notes[id] = opt.note;
    items.push(it);
    return id;
  };

  const build = (_sheetId: string, sheetTitle: string, luas: number, lantai: number): Project => ({
    id: DEMO_METRO_ID,
    info: {
      ...baseInfo,
      name: sheetTitle,
      luas,
      lantai,
    },
    items,
    notes,
    sched,
    prog: {},
    act: {},
    hasModel: false,
    sample: true,
    priceOv: { ...priceOv },
    lockedResources: { M06: true, M63: true },
    customAhsp: customAhsp.map((a) => ({ ...a, comps: a.comps.map((c) => [...c] as [string, number]) })),
    hsdMeta: {
      provinsi: "Lampung",
      kabupatenKota: "Kota Metro",
      tahun: 2027,
      periode: "Semester I 2027",
      sumberHarga: "Simulasi Demonstrasi · SSH/HSD Kota Metro, Provinsi Lampung TA 2027 (Harga Manual Khusus Ditandai Eksplisit)",
      versiDatabase: EMBEDDED_DB_VERSION,
      statusVerifikasi: "campuran",
    },
    printSettings: {
      defaultSetup: {
        ...defaultPageSetup(),
        paper: "A4",
        orient: "portrait",
        presetName: "book-binding",
        marginLeftMm: 35,
        marginRightMm: 20,
        marginTopMm: 25,
        marginBottomMm: 20,
        docHeaderMode: "first-page",
        repeatTableHeader: true,
        signatureLastPageOnly: true,
        companyName: "KONSULTAN PERENCANA TITIK RANCANG STUDIO",
        companySubtitle: "Pembangunan Kompleks Pendidikan Terpadu Kota Metro — Provinsi Lampung",
      },
    },
  });

  return { G, I, build };
}

/** Bangun proyek demonstrasi Multi-RAB Kompleks Pendidikan Terpadu Kota Metro, Provinsi Lampung (325+ item pekerjaan). */
export function buildDemoMetroLampung(): Project {
  // Penyesuaian HSD realistis wilayah Kota Metro, Provinsi Lampung (simulasi demonstrasi TA 2027)
  // Catatan: M06 (Ready Mix K-300) & M63 (Baja WF SS400) dikunci manual sebagai contoh proteksi harga penawaran batching/distributor.
  const metroPriceOv: Record<string, number> = {
    L01: 112000,
    L02: 142000,
    L03: 142000,
    L04: 142000,
    L05: 138000,
    L06: 158000,
    L07: 168000,
    M01: 1460,
    M02: 295000,
    M03: 330000,
    M04: 275000,
    M05: 205000,
    M06: 1035000, // Terkunci manual (Penawaran Batching Plant Natar–Metro)
    M07: 12750,
    M13: 765000,
    M63: 17100,   // Terkunci manual (Penawaran Distributor Baja Lampung)
  };

  // AHSP Kustom Proyek khusus spesifikasi Kompleks Pendidikan Kota Metro
  const customAhsp: Ahsp[] = [
    {
      uid: "AHSP-CUS-MTR-01",
      code: "KUS.MTR.01",
      name: "Pekerjaan Fasad Kisi-Kisi Secondary Skin Aluminium Woodgrain (Kustom Metro)",
      spec: "Secondary skin aluminium profil 50×100 mm powder coating serat kayu + bracket galvanis",
      division: "Analisa Kustom Proyek",
      unit: "m²",
      sourceRef: "Analisa Kustom Konsultan · Proyek Pendidikan Kota Metro 2027",
      version: "1.0",
      verifiedStatus: "kustom-proyek",
      comps: [
        ["M40", 3.6],
        ["M80", 1.8],
        ["M49", 3.0],
        ["L10", 0.45],
        ["L01", 0.3],
        ["L06", 0.045],
        ["L07", 0.02],
        ["E06", 1.2],
      ],
    },
    {
      uid: "AHSP-CUS-MTR-02",
      code: "KUS.MTR.02",
      name: "Lantai Lapangan Multi-Sport Vinyl Cushion 6 mm (Kustom Aula Metro)",
      spec: "Sport vinyl indoor 6 mm EN-14904 + lem poliuretan + garis lapangan",
      division: "Analisa Kustom Proyek",
      unit: "m²",
      sourceRef: "Analisa Kustom Konsultan · Spesifikasi Aula Serbaguna Kota Metro",
      version: "1.0",
      verifiedStatus: "kustom-proyek",
      comps: [
        ["M72", 1.05],
        ["M49", 6.5],
        ["L02", 0.32],
        ["L01", 0.25],
        ["L06", 0.03],
        ["L07", 0.015],
      ],
    },
  ];

  const baseInfo: ProjectInfo = {
    schema: 7,
    name: "Pembangunan Kompleks Pendidikan Terpadu Kota Metro",
    lokasi: "Jl. Ki Hajar Dewantara, Kel. Iringmulyo, Kec. Metro Timur, Kota Metro, Provinsi Lampung",
    tahun: 2027,
    pemilik: "Pemerintah Provinsi Lampung / Dinas Pendidikan & Kebudayaan",
    sumberHarga: "Simulasi Demonstrasi · SSH/HSD Kota Metro, Provinsi Lampung TA 2027",
    acuan: "Permen PUPR / SE Bina Konstruksi · SNI Beton 2847 · SMKK Permen PUPR 10/2021",
    priceBookId: "MTR-LPG-2027-S1",
    overhead: 5,
    profit: 10,
    ppn: 11,
    rounding: 1000,
    roundDown: true,
    durasi: 36,
    minggu: 0,
    luas: 7450,
    lantai: 3,
  };

  // =========================================================================
  // 1. GEDUNG ADMINISTRASI UTAMA (3 LANTAI — 30×18 m = 1.620 m²)
  // =========================================================================
  const admStr = makeSheetBuilder("ADM-S", baseInfo, metroPriceOv, customAhsp);
  admStr.G(0, "PEKERJAAN PERSIAPAN & TANAH GEDUNG ADMINISTRASI", [0, 3]);
  admStr.I("Pembersihan lahan tapak Gedung Administrasi", "m²", "T.01", 680, { qtyExpr: "=34*20", altSpec: "Pembersihan manual + perataan" });
  admStr.I("Pengukuran & pemasangan bouwplank Gedung Administrasi", "m'", "T.02", [["Keliling tapak + 1 m tiap sisi", "p", 2, 32], ["Sisi pendek tapak", "p", 2, 20]]);
  admStr.I("Galian tanah pondasi pile cap & tie beam", "m³", "A.2.3.1.2", [["Pile cap P1 (24 titik)", "plt", 24, 2.2, 2.2, 1.8], ["Sloof/tie beam arah X & Y", "plt", 1, 210, 0.7, 0.85]]);
  admStr.I("Urugan pasir bawah pile cap & lantai dasar t=10 cm", "m³", "A.2.3.1.11", [["Bawah pile cap", "plt", 24, 2.2, 2.2, 0.1], ["Bawah lantai dasar", "plt", 1, 30, 18, 0.1]]);
  admStr.I("Urugan tanah kembali & pemadatan stamper", "m³", "A.2.3.1.9", [["Pengurugan sekitar pile cap & sloof", "plt", 1, 128, 1, 1]]);
  admStr.I("Urugan tanah peninggian peil lantai +0,60 m dipadatkan", "m³", "T.08", [["Peninggian peil lantai dasar", "plt", 1, 30, 18, 0.55]]);
  admStr.I("Pembuangan tanah sisa galian ke luar lokasi", "m³", "T.09", 95, { qtyExpr: "=(24*2.2*2.2*1.8)-114.28" });

  admStr.G(0, "PEKERJAAN PONDASI BORE PILE & PILE CAP", [2, 4]);
  admStr.I("Pengeboran tiang bor (Bore Pile) Ø 40 cm kedalaman 10 m", "m'", "A.3.2.2.2", [["48 titik bore pile × 10 m", "p", 48, 10]]);
  admStr.I("Beton cor tiang bor ready mix fc' 25 MPa pipa tremie", "m³", "A.3.2.2.5", [["48 titik × luas Ø0,4 m × 10 m", "faktor", 48, 0.4, 0.4, 10, 0.7854]]);
  admStr.I("Pembesian tulangan utama & spiral Bore Pile BjTS 420", "kg", "A.4.1.1.17b", [["48 titik × 10 m × 18,5 kg/m", "faktor", 48, 10, 1, 1, 18.5]]);
  admStr.I("Lantai kerja beton ready mix B0 t=7 cm bawah pile cap & sloof", "m³", "A.4.1.1.1R", [["Bawah pile cap P1", "plt", 24, 2.0, 2.0, 0.07], ["Bawah tie beam", "plt", 1, 210, 0.55, 0.07]]);
  admStr.I("Beton pile cap P1 (180×180×60) fc' 25 MPa", "m³", "A.4.1.1.9", [["Pile cap P1", "plt", 24, 1.8, 1.8, 0.6]]);
  admStr.I("Bekisting pile cap & pedestal (2× pakai)", "m²", "A.4.1.1.20", [["Keliling pile cap", "keliling", 24, 1.8, 1.8, 0.6]]);
  admStr.I("Pembesian pile cap & pedestal BjTS 420", "kg", "A.4.1.1.17b", [["Rasio tulangan pile cap 135 kg/m³", "faktor", 24, 1.8, 1.8, 0.6, 135]]);
  admStr.I("Beton tie beam / sloof TB1 30×50 fc' 25 MPa", "m³", "A.4.1.1.9", [["Sloof TB1 keliling & dalam", "plt", 1, 210, 0.3, 0.5]]);
  admStr.I("Bekisting sloof / tie beam TB1", "m²", "A.4.1.1.21", [["2 sisi sloof TB1", "sisi2", 1, 210, 0.3, 0.5]]);
  admStr.I("Pembesian sloof TB1 BjTS 420 + sengkang", "kg", "A.4.1.1.17b", [["Rasio tulangan sloof 150 kg/m³", "faktor", 1, 210, 0.3, 0.5, 150]]);

  admStr.G(0, "PEKERJAAN STRUKTUR BETON LANTAI 1, 2 & 3", [5, 10]);
  admStr.I("Beton kolom struktur K1 45×45 Lantai 1–3 fc' 25 MPa", "m³", "A.4.1.1.9", [["Lantai 1 (t=4,2 m)", "plt", 24, 0.45, 0.45, 4.2], ["Lantai 2 (t=3,8 m)", "plt", 24, 0.45, 0.45, 3.8], ["Lantai 3 (t=3,8 m)", "plt", 24, 0.45, 0.45, 3.8]]);
  admStr.I("Bekisting kolom struktur phenolic film (semi-ekspose)", "m²", "A.4.1.1.22b", [["Kolom K1 3 lantai", "keliling", 24, 0.45, 0.45, 11.8]], { altSpec: "Alternatif: Multiplek 12 mm biasa (A.4.1.1.22a)" });
  admStr.I("Pembesian kolom struktur K1 BjTS 420", "kg", "A.4.1.1.17b", [["Rasio tulangan kolom 185 kg/m³", "faktor", 24, 0.45, 0.45, 11.8, 185]]);
  admStr.I("Beton balok induk B1 35×60 & balok anak B2 25×45 Lantai 2, 3 & Dak", "m³", "A.4.1.1.9", [["Balok B1 3 elevasi", "plt", 3, 185, 0.35, 0.6], ["Balok B2 3 elevasi", "plt", 3, 145, 0.25, 0.45]]);
  admStr.I("Bekisting balok B1 & B2 perancah scaffolding", "m²", "A.4.1.1.23", [["Balok B1 3 sisi", "balok3", 3, 185, 0.35, 0.6], ["Balok B2 3 sisi", "balok3", 3, 145, 0.25, 0.45]]);
  admStr.I("Pembesian balok induk & balok anak BjTS 420", "kg", "A.4.1.1.17b", [["Balok B1 (165 kg/m³)", "faktor", 3, 185, 0.35, 0.6, 165], ["Balok B2 (145 kg/m³)", "faktor", 3, 145, 0.25, 0.45, 145]]);
  admStr.I("Beton pelat lantai t=13 cm & pelat atap dak t=12 cm fc' 25 MPa", "m³", "A.4.1.1.9", [["Pelat Lt.2 & Lt.3", "plt", 2, 30, 18, 0.13], ["Pelat dak atap", "plt", 1, 30, 18, 0.12], ["Dikurangi void tangga & lobby", "plt", -2, 6, 4.5, 0.13]]);
  admStr.I("Bekisting pelat lantai & dak perancah scaffolding", "m²", "A.4.1.1.24", [["Pelat 3 elevasi", "pl", 3, 30, 18], ["Dikurangi void tangga & lobby", "pl", -2, 6, 4.5]]);
  admStr.I("Pembesian pelat lantai & dak Wiremesh M8 2 lapis + stek", "kg", "A.4.1.1.18", [["Wiremesh M8 double layer (10,8 kg/m²)", "faktor", 3, 30, 18, 1, 10.8]]);
  admStr.I("Beton tangga utama, tangga darurat & bordes fc' 25 MPa", "m³", "A.4.1.1.9", [["Tangga utama & darurat 2 set × 2 lantai", "plt", 4, 4.2, 1.8, 0.18], ["Bordes tangga", "plt", 4, 3.8, 1.6, 0.16]]);
  admStr.I("Bekisting tangga beton bertulang", "m²", "A.4.1.1.26", [["Pelat miring & bordes", "pl", 4, 7.6, 1.8]]);
  admStr.I("Pembesian tangga & bordes BjTS 420", "kg", "A.4.1.1.17b", [["Rasio tangga 140 kg/m³", "faktor", 4, 4.8, 1.8, 0.18, 140]]);
  admStr.I("Pengujian mutu beton (slump, silinder tekan & hammer test independen)", "ls", 14500000, 1, { lockedPrice: true, priceStatus: "terverifikasi-aktual", note: "Tarif laboratorium uji beton Universitas Lampung / PU Metro" });

  // --- Gedung Administrasi: Arsitektur ---
  const admArs = makeSheetBuilder("ADM-A", baseInfo, metroPriceOv, customAhsp);
  admArs.G(0, "PEKERJAAN DINDING, PLESTERAN & ACIAN", [11, 6]);
  admArs.I("Pasangan dinding bata ringan AAC t=10 cm Lantai 1–3", "m²", "A.4.4.1.26", [["Dinding luar & partisi ruang", "pl", 3, 185, 3.6], ["Dikurangi bukaan jendela & pintu", "pl", -3, 62, 1.8]]);
  admArs.I("Pasangan dinding bata merah trasram 1SP:2PP area KM/WC", "m²", "A.4.4.1.7", [["Keliling area basah 3 lantai", "pl", 3, 42, 1.8]]);
  admArs.I("Kolom praktis beton 11×11 & balok latei 10×15", "m'", "A.4.1.1.29", [["Kolom praktis tiap 12 m² dinding", "p", 3, 145]]);
  admArs.I("Plesteran dinding mortar siap pakai t=15 mm (2 sisi)", "m²", "A.4.4.2.6", [["2 sisi dinding bersih", "pl", 6, 185, 3.6], ["Dikurangi bukaan 2 sisi", "pl", -6, 62, 1.8]]);
  admArs.I("Plesteran kedap air trasram 1SP:2PP KM/WC", "m²", "A.4.4.2.2", [["Area basah toilet", "pl", 3, 42, 1.8]]);
  admArs.I("Acian halus dinding interior & eksterior", "m²", "A.4.4.2.27", [["2 sisi dinding bersih", "pl", 6, 185, 3.6], ["Dikurangi bukaan 2 sisi", "pl", -6, 62, 1.8]]);

  admArs.G(0, "PEKERJAAN PENUTUP LANTAI, DINDING & FASAD", [15, 7]);
  admArs.I("Screed lantai perata t=3 cm", "m²", "F.05", [["3 lantai", "pl", 3, 30, 18], ["Dikurangi void", "pl", -2, 6, 4.5]]);
  admArs.I("Lantai Granit / Homogeneous Tile 60×60 Polished ruang kerja & lobi", "m²", "A.4.4.3.35a", [["Area ruang kerja 3 lantai", "pl", 3, 25, 14.5]]);
  admArs.I("Lantai Granit 60×60 Unpolished (anti-slip) selasar, tangga & teras", "m²", "A.4.4.3.35b", [["Selasar & teras", "pl", 3, 30, 3.5]]);
  admArs.I("Lantai keramik 30×30 anti-slip KM/WC", "m²", "A.4.4.3.37", [["6 unit toilet × 14 m²", "pl", 6, 4, 3.5]]);
  admArs.I("Dinding keramik 30×60 rectified KM/WC tinggi 2,4 m", "m²", "A.4.4.3.54", [["6 unit toilet keliling 15 m", "pl", 6, 15, 2.4]]);
  admArs.I("Plint granit 10×60 cm keliling ruangan", "m'", "F.04", [["Keliling ruang 3 lantai", "p", 3, 260]]);
  admArs.I("Step nosing granit anti-licin tangga utama & darurat", "m'", "A.4.4.3.40", [["88 anak tangga × 1,8 m", "p", 88, 1.8]]);
  admArs.I("Fasad eksterior Aluminium Composite Panel (ACP) 4 mm PVDF", "m²", "A.4.4.3.62", [["Fasad utama depan & samping", "pl", 1, 46, 8.5]]);
  admArs.I("Secondary skin kisi-kisi aluminium woodgrain fasad (AHSP Kustom Metro)", "m²", "KUS.MTR.01", [["Kisi-kisi peneduh barat & timur", "pl", 2, 16, 6.2]], { priceStatus: "simulasi-demo" });

  admArs.G(0, "PEKERJAAN PLAFON, PINTU, JENDELA, ATAP & PENGECATAN", [18, 9]);
  admArs.I("Plafon gypsum 9 mm rangka hollow ruang administrasi", "m²", "A.4.5.1.5", [["Ruang kerja & koridor", "pl", 3, 28, 15.5]]);
  admArs.I("Plafon akustik 60×120 ruang rapat pimpinan & ruang server", "m²", "A.4.5.1.8", [["Ruang rapat & aula kecil", "pl", 1, 14, 9]]);
  admArs.I("Plafon kalsiboard tahan lembab 6 mm KM/WC & overstek luar", "m²", "A.4.5.1.6", [["Toilet & tritisan", "pl", 3, 18, 3.2]]);
  admArs.I("Kusen aluminium 4\" powder coating pintu & jendela", "m'", "A.4.6.2.2", [["Kusen jendela & pintu aluminium", "p", 3, 165]]);
  admArs.I("Daun jendela casement aluminium + kaca bening 6 mm", "m²", "A.4.6.2.5", [["Jendela J1 & J2 3 lantai", "pl", 48, 1.8, 1.5]]);
  admArs.I("Kaca fasad penolak panas Stopsol 8 mm lobi utama", "m²", "A.4.6.2.9", [["Curtain wall lobi", "pl", 1, 14, 6.8]]);
  admArs.I("Pintu utama kaca tempered 10 mm frameless + floor hinge", "unit", "A.4.6.2.7", 4);
  admArs.I("Pintu ruang kantor engineering door HPL + kunci mortise", "unit", "A.4.6.2.12", 26);
  admArs.I("Pintu ganda ruang rapat utama engineering door HPL", "unit", "A.4.6.2.13", 3);
  admArs.I("Pintu UPVC kamar mandi lengkap", "unit", "A.4.6.2.15", 12);
  admArs.I("Railing tangga & void pipa stainless steel SUS 304", "m'", "A.4.2.1.16", [["Railing tangga & void 3 lantai", "p", 1, 68]]);
  admArs.I("Waterproofing membrane bakar 3 mm dak beton atap", "m²", "A.4.5.2.39", [["Luas dak + parapet", "pl", 1, 30, 18], ["Parapet keliling", "pl", 1, 96, 0.4]]);
  admArs.I("Waterproofing coating semen-polimer lantai KM/WC", "m²", "A.4.5.2.38", [["6 toilet", "pl", 6, 4, 3.5]]);
  admArs.I("Pengecatan dinding interior (plamir, sealer, 2× finish)", "m²", "A.4.7.1.10", [["Dinding dalam 3 lantai", "pl", 3, 245, 3.4]]);
  admArs.I("Pengecatan dinding eksterior weathershield", "m²", "A.4.7.1.11", [["Keliling dinding luar", "pl", 1, 96, 11.8], ["Dikurangi area ACP & kaca", "pl", -1, 48, 8.2]]);
  admArs.I("Pengecatan plafon gypsum & kalsiboard", "m²", "A.4.7.1.12", [["Total plafon", "pl", 3, 28, 16.5]]);
  admArs.I("Huruf timbul stainless LED Signage Gedung Administrasi Utama", "ls", 18500000, 1, { lockedPrice: true, note: "Harga paket pabrikan signage custom" });

  // --- Gedung Administrasi: MEP & Fire ---
  const admMep = makeSheetBuilder("ADM-M", baseInfo, metroPriceOv, customAhsp);
  admMep.G(0, "PEKERJAAN PLAMBING & SANITAIR", [14, 10]);
  admMep.I("Instalasi pipa air bersih PVC AW Ø 1\" riser & header", "m'", "A.5.1.1.20", [["Riser & header", "p", 2, 48]]);
  admMep.I("Instalasi pipa air bersih PVC AW Ø 3/4\" distribusi lantai", "m'", "A.5.1.1.19", [["Distribusi 3 lantai", "p", 3, 62]]);
  admMep.I("Instalasi pipa air bekas PVC D Ø 3\"", "m'", "A.5.1.1.26", [["Air bekas wastafel & FD", "p", 3, 46]]);
  admMep.I("Instalasi pipa air kotor & air hujan PVC D Ø 4\"", "m'", "A.5.1.1.27", [["Riser & datar air kotor/hujan", "p", 1, 185]]);
  admMep.I("Kloset duduk porselen dual flush + jet shower", "unit", "A.5.1.1.1", 12);
  admMep.I("Urinoir porselen + flush valve + sekat", "unit", "A.5.1.1.4", 6);
  admMep.I("Wastafel porselen meja + cermin + kran", "unit", "A.5.1.1.5", 9);
  admMep.I("Floor drain stainless SUS 304", "unit", "M.06", 15);
  admMep.I("Roof tank FRP 5.000 L + dudukan baja & pompa booster", "unit", "A.5.1.1.32", 1);

  admMep.G(0, "PEKERJAAN ELEKTRIKAL, TATA UDARA & PROTEKSI KEBAKARAN", [16, 11]);
  admMep.I("Panel distribusi utama Gedung Administrasi (SDP-ADM) + MCCB", "unit", 32500000, 1, { lockedPrice: true });
  admMep.I("Sub-panel penerangan & daya per lantai (PP/LP Lt.1–3)", "unit", 9200000, 3, { lockedPrice: true });
  admMep.I("Kabel feeder NYY 4×16 mm² antar panel lantai", "m'", "A.8.4.6.10", [["Feeder Lt.1–3", "p", 1, 110]]);
  admMep.I("Instalasi titik lampu NYM 3×2,5 mm² dalam conduit", "ttk", "A.8.4.6.1", 168);
  admMep.I("Instalasi titik stop kontak daya & komputer", "ttk", "A.8.4.6.2", 118);
  admMep.I("Lampu LED panel 18 W koridor & ruang staf", "unit", "A.8.4.6.5", 112);
  admMep.I("Lampu LED batten/louvre 2×18 W ruang kerja & rapat", "unit", "A.8.4.6.6", 56);
  admMep.I("Saklar seri & tunggal standar SNI", "unit", "E.04", 54);
  admMep.I("Unit AC Split Inverter 1 PK ruang kerja staf", "unit", "A.8.3.1.1", 18);
  admMep.I("Unit AC Ceiling Cassette 4 PK ruang rapat utama & lobi", "unit", "A.8.3.1.3", 4);
  admMep.I("Instalasi pemipaan refrigerant + insulasi + drain AC", "m'", "A.8.3.1.5", [["22 unit AC rata-rata 9,5 m", "p", 22, 9.5]]);
  admMep.I("Instalasi pipa tegak hydrant Black Steel Sch.40 Ø 2,5\"", "m'", "FP.02", [["Riser hydrant 3 lantai", "p", 2, 16]]);
  admMep.I("Indoor Hydrant Box (IHB) Tipe B lengkap selang 30 m", "unit", "FP.03", 3);
  admMep.I("Instalasi titik detektor kebakaran kabel tahan api FRC", "ttk", "FP.05", 42);
  admMep.I("Smoke / Heat Detector addressable terkalibrasi", "unit", "FP.06", 42);
  admMep.I("Master Control Fire Alarm (MCFA) 10 Zone + Bell + Manual Call Point", "set", 24800000, 1, { lockedPrice: true });
  admMep.I("APAR Dry Chemical Powder 6 kg bersertifikat Damkar", "unit", "FP.07", 9);
  admMep.I("Penangkal petir elektrostatis radius 85 m + grounding < 2 Ohm", "set", 22500000, 1, { lockedPrice: true });
  admMep.I("Instalasi jaringan LAN Fiber Optik, CCTV IP 16 Ch & Tata Suara", "ls", 46500000, 1, { lockedPrice: true });

  // =========================================================================
  // 2. ASRAMA SISWA (2 BLOK, 3 LANTAI — TOTAL 2.400 m²)
  // =========================================================================
  const sisStr = makeSheetBuilder("SIS-S", baseInfo, metroPriceOv, customAhsp);
  sisStr.G(0, "PEKERJAAN TANAH & PONDASI ASRAMA SISWA (2 BLOK)", [1, 5]);
  sisStr.I("Pembersihan lahan tapak Asrama Siswa Blok A & B", "m²", "T.01", [["Blok Putra & Putri", "pl", 2, 34, 16]]);
  sisStr.I("Pengukuran & bouwplank Asrama Siswa", "m'", "T.02", [["2 blok asrama", "p", 2, 96]]);
  sisStr.I("Galian tanah pondasi footplat & sloof Blok A & B", "m³", "A.2.3.1.2", [["Footplat F1 (64 titik)", "plt", 64, 2.0, 2.0, 1.6], ["Galian sloof", "plt", 2, 185, 0.65, 0.75]]);
  sisStr.I("Urugan pasir bawah pondasi & lantai dasar", "m³", "A.2.3.1.11", [["Bawah footplat & lantai 2 blok", "plt", 2, 32, 12.5, 0.1]]);
  sisStr.I("Urugan tanah kembali dipadatkan", "m³", "A.2.3.1.9", 365);
  sisStr.I("Urugan tanah peninggian lantai dasar Asrama", "m³", "T.08", [["2 blok t=45 cm", "plt", 2, 32, 12.5, 0.45]]);
  sisStr.I("Lantai kerja beton fc' 7,4 MPa bawah footplat & sloof", "m³", "A.4.1.1.1", [["64 footplat t=5 cm", "plt", 64, 1.8, 1.8, 0.05], ["Bawah sloof", "plt", 2, 185, 0.5, 0.05]]);
  sisStr.I("Beton footplat F1 160×160×45 fc' 25 MPa", "m³", "A.4.1.1.9", [["64 titik footplat", "plt", 64, 1.6, 1.6, 0.45]]);
  sisStr.I("Bekisting footplat & sloof Asrama Siswa", "m²", "A.4.1.1.20", [["Keliling footplat", "keliling", 64, 1.6, 1.6, 0.45], ["Sisi sloof", "sisi2", 2, 185, 0.25, 0.45]]);
  sisStr.I("Pembesian footplat & sloof BjTS 420", "kg", "A.4.1.1.17b", [["Footplat (125 kg/m³)", "faktor", 64, 1.6, 1.6, 0.45, 125], ["Sloof (140 kg/m³)", "faktor", 2, 185, 0.25, 0.45, 140]]);
  sisStr.I("Beton sloof S1 25×45 fc' 25 MPa", "m³", "A.4.1.1.9", [["2 blok asrama", "plt", 2, 185, 0.25, 0.45]]);

  sisStr.G(0, "PEKERJAAN STRUKTUR ATAS ASRAMA SISWA (LANTAI 1–3)", [6, 12]);
  sisStr.I("Beton kolom K1 40×40 Lantai 1–3 fc' 25 MPa", "m³", "A.4.1.1.9", [["64 kolom × tinggi 10,8 m", "plt", 64, 0.4, 0.4, 10.8]]);
  sisStr.I("Bekisting kolom K1 multiplek 12 mm (2× pakai)", "m²", "A.4.1.1.22a", [["64 kolom keliling", "keliling", 64, 0.4, 0.4, 10.8]]);
  sisStr.I("Pembesian kolom struktur K1 BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 170 kg/m³", "faktor", 64, 0.4, 0.4, 10.8, 170]]);
  sisStr.I("Beton balok B1 30×50 & ring balok fc' 25 MPa", "m³", "A.4.1.1.9", [["2 blok × 3 elevasi", "plt", 6, 185, 0.3, 0.5]]);
  sisStr.I("Bekisting balok perancah scaffolding", "m²", "A.4.1.1.23", [["Balok 3 sisi", "balok3", 6, 185, 0.3, 0.5]]);
  sisStr.I("Pembesian balok induk & ring balok BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 155 kg/m³", "faktor", 6, 185, 0.3, 0.5, 155]]);
  sisStr.I("Beton pelat lantai 2 & 3 t=12 cm fc' 25 MPa", "m³", "A.4.1.1.9", [["2 blok × 2 lantai", "plt", 4, 32, 12.5, 0.12]]);
  sisStr.I("Bekisting pelat lantai perancah scaffolding", "m²", "A.4.1.1.24", [["2 blok × 2 lantai", "pl", 4, 32, 12.5]]);
  sisStr.I("Pembesian pelat lantai Wiremesh M8 2 lapis", "kg", "A.4.1.1.18", [["10,8 kg/m²", "faktor", 4, 32, 12.5, 1, 10.8]]);
  sisStr.I("Beton, bekisting & pembesian tangga Asrama (4 unit tangga)", "m³", "A.4.1.1.9", [["4 unit tangga 3 lantai", "plt", 8, 3.8, 1.5, 0.16]]);
  sisStr.I("Pembesian tangga Asrama Siswa BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 135 kg/m³", "faktor", 8, 3.8, 1.5, 0.16, 135]]);
  sisStr.I("Rangka atap baja ringan C75.0,75 + reng R30 Asrama Blok A & B", "m²", "A.4.2.1.20", [["Luas proyeksi miring (×1,22)", "faktor", 2, 34, 14.5, 1, 1.22]]);
  sisStr.I("Penutup atap genteng metal berpasir t=0,35 mm", "m²", "A.03", [["2 blok atap miring", "faktor", 2, 34, 14.5, 1, 1.22]]);
  sisStr.I("Nok / bubungan & flashing zincalume", "m'", "A.4.5.2.35", [["Bubungan & jurai 2 blok", "p", 2, 86]]);

  // --- Asrama Siswa: Arsitektur ---
  const sisArs = makeSheetBuilder("SIS-A", baseInfo, metroPriceOv, customAhsp);
  sisArs.G(0, "PEKERJAAN DINDING, LANTAI, PLAFON & FINISHING ASRAMA SISWA", [14, 11]);
  sisArs.I("Pasangan dinding bata ringan AAC t=10 cm (48 kamar asrama + koridor)", "m²", "A.4.4.1.26", [["2 blok × 3 lantai", "pl", 6, 168, 3.3], ["Dikurangi bukaan pintu & jendela", "pl", -6, 42, 1.6]]);
  sisArs.I("Pasangan dinding bata merah trasram kamar mandi bersama", "m²", "A.4.4.1.7", [["Area basah 2 blok × 3 lantai", "pl", 6, 36, 1.8]]);
  sisArs.I("Kolom praktis beton 11×11 & balok latei", "m'", "A.4.1.1.29", [["6 lantai × 135 m", "p", 6, 135]]);
  sisArs.I("Plesteran dinding 1SP:4PP t=15 mm (2 sisi)", "m²", "A.4.4.2.4", [["2 sisi dinding bersih", "pl", 12, 168, 3.3], ["Dikurangi bukaan 2 sisi", "pl", -12, 42, 1.6]]);
  sisArs.I("Acian halus dinding interior & eksterior", "m²", "A.4.4.2.27", [["2 sisi dinding bersih", "pl", 12, 168, 3.3], ["Dikurangi bukaan 2 sisi", "pl", -12, 42, 1.6]]);
  sisArs.I("Lantai keramik 40×40 cm kamar tidur siswa", "m²", "A.4.4.3.36", [["48 kamar × 32 m²", "pl", 48, 8, 4]]);
  sisArs.I("Lantai granit 60×60 unpolished selasar & ruang belajar bersama", "m²", "A.4.4.3.35b", [["Selasar & ruang bersama 6 lantai", "pl", 6, 32, 3.2]]);
  sisArs.I("Lantai keramik 30×30 anti-slip KM/WC & ruang jemur", "m²", "A.4.4.3.37", [["Area basah 6 lantai", "pl", 6, 12, 3.5]]);
  sisArs.I("Dinding keramik 30×60 KM/WC t=2,1 m", "m²", "A.4.4.3.54", [["6 zona KM keliling 44 m", "pl", 6, 44, 2.1]]);
  sisArs.I("Waterproofing coating 2 lapis lantai KM/WC & balkon", "m²", "A.4.5.2.38", [["Area basah 6 lantai", "pl", 6, 14, 3.5]]);
  sisArs.I("Plafon gypsum 9 mm rangka hollow kamar & koridor", "m²", "A.4.5.1.5", [["2 blok × 3 lantai", "pl", 6, 30, 11]]);
  sisArs.I("Plafon kalsiboard 6 mm KM/WC & tritisan luar", "m²", "A.4.5.1.6", [["Area lembab & overstek", "pl", 6, 32, 2.8]]);
  sisArs.I("Kusen aluminium 4\" pintu & jendela Asrama", "m'", "A.4.6.2.2", [["6 lantai × 148 m", "p", 6, 148]]);
  sisArs.I("Daun jendela casement aluminium + kaca 6 mm + tralis pengaman", "m²", "A.4.6.2.5", [["96 bukaan jendela kamar", "pl", 96, 1.4, 1.3]]);
  sisArs.I("Pintu kamar tidur siswa engineering door HPL + kunci", "unit", "A.4.6.2.12", 54);
  sisArs.I("Pintu UPVC bilik KM/WC tahan air", "unit", "A.4.6.2.15", 48);
  sisArs.I("Railing selasar & tangga besi hollow galvanis fin. cat duco", "m'", "A.4.2.1.15", [["Balkon & tangga 2 blok", "p", 2, 118]]);
  sisArs.I("Pengecatan dinding interior 2 lapis", "m²", "A.4.7.1.10", [["Dinding dalam 6 lantai", "pl", 6, 260, 3.2]]);
  sisArs.I("Pengecatan dinding eksterior weathershield", "m²", "A.4.7.1.11", [["Dinding luar 2 blok", "pl", 2, 89, 10.8]]);
  sisArs.I("Pengecatan plafon seluruh lantai", "m²", "A.4.7.1.12", [["Total plafon 6 lantai", "pl", 6, 32, 12.2]]);

  // --- Asrama Siswa: MEP ---
  const sisMep = makeSheetBuilder("SIS-M", baseInfo, metroPriceOv, customAhsp);
  sisMep.G(0, "PEKERJAAN PLAMBING, ELEKTRIKAL & K3 ASRAMA SISWA", [18, 12]);
  sisMep.I("Instalasi pipa air bersih PPR PN-10 Ø 32 mm higienis", "m'", "A.5.1.1.25", [["Riser & distribusi utama 2 blok", "p", 2, 145]]);
  sisMep.I("Instalasi pipa cabang air bersih PVC AW Ø 3/4\"", "m'", "A.5.1.1.19", [["Cabang ke 48 bilik KM", "p", 6, 58]]);
  sisMep.I("Instalasi pipa air bekas PVC D Ø 3\"", "m'", "A.5.1.1.26", [["6 lantai × 52 m", "p", 6, 52]]);
  sisMep.I("Instalasi pipa air kotor & air hujan PVC D Ø 4\"", "m'", "A.5.1.1.27", [["Riser & datar 2 blok", "p", 2, 165]]);
  sisMep.I("Kloset jongkok porselen KM siswa", "unit", "A.5.1.1.2", 36);
  sisMep.I("Kloset duduk porselen KM difabel & pengawas", "unit", "A.5.1.1.1", 12);
  sisMep.I("Wastafel komunal & kran wudhu stainless", "unit", "A.5.1.1.5", 18);
  sisMep.I("Kran air kuningan 1/2\" + shower dinding", "unit", "M.05", 60);
  sisMep.I("Floor drain stainless SUS 304", "unit", "M.06", 54);
  sisMep.I("Tangki air atas (Roof Tank) FRP 5.000 L (1 unit per blok)", "unit", "A.5.1.1.32", 2);
  sisMep.I("Panel distribusi listrik Asrama Putra & Putri (SDP-SIS)", "unit", 18500000, 2, { lockedPrice: true });
  sisMep.I("Kabel feeder NYY 4×16 mm² ke panel tiap lantai", "m'", "A.8.4.6.10", [["2 blok × 75 m", "p", 2, 75]]);
  sisMep.I("Instalasi titik lampu penerangan kamar & selasar", "ttk", "A.8.4.6.1", 264);
  sisMep.I("Instalasi titik stop kontak kamar siswa & ruang belajar", "ttk", "A.8.4.6.2", 192);
  sisMep.I("Lampu LED panel 18 W", "unit", "A.8.4.6.5", 264);
  sisMep.I("Saklar tunggal / seri", "unit", "E.04", 96);
  sisMep.I("Kipas angin dinding industri 18\" & exhaust fan KM (paket pengadaan)", "unit", 685000, 108, { lockedPrice: true });
  sisMep.I("Instalasi pipa hydrant Ø 2,5\" & Indoor Hydrant Box Asrama", "unit", "FP.03", 6);
  sisMep.I("Instalasi detektor asap & panas tiap kamar asrama", "ttk", "FP.05", 64);
  sisMep.I("Smoke Detector addressable ruang tidur", "unit", "FP.06", 64);
  sisMep.I("APAR 6 kg koridor Asrama (2 unit per lantai)", "unit", "FP.07", 12);

  // =========================================================================
  // 3. ASRAMA GURU & PEMBINA (2 LANTAI — 28×12 m = 672 m²)
  // =========================================================================
  const gurStr = makeSheetBuilder("GUR-S", baseInfo, metroPriceOv, customAhsp);
  gurStr.G(0, "PEKERJAAN TANAH, PONDASI & STRUKTUR ASRAMA GURU", [4, 10]);
  gurStr.I("Pembersihan lahan & bouwplank Asrama Guru", "m²", "T.01", 420, { qtyExpr: "=30*14" });
  gurStr.I("Galian tanah pondasi batu belah & footplat", "m³", "A.2.3.1.2", [["24 footplat F2", "plt", 24, 1.6, 1.6, 1.3], ["Pondasi menerus batu kali", "plt", 1, 132, 0.75, 0.85]]);
  gurStr.I("Pasangan batu kosong (aanstamping) bawah pondasi batu belah", "m³", "A.3.2.1.9", [["Pondasi menerus", "plt", 1, 132, 0.75, 0.2]]);
  gurStr.I("Pasangan pondasi batu belah 1SP:4PP", "m³", "A.3.2.1.2", [["Penampang trapesium (0,35+0,65)/2 × 0,7", "trap", 1, 132, 0.35, 0.7, 0.65]]);
  gurStr.I("Urugan pasir & peninggian tanah peil lantai +0,50 m", "m³", "T.08", [["Lantai dasar Asrama Guru", "plt", 1, 28, 12, 0.45]]);
  gurStr.I("Beton footplat & sloof fc' 21,7 MPa (K-250) ready mix", "m³", "A.4.1.1.7b", [["24 footplat 1,3×1,3×0,35", "plt", 24, 1.3, 1.3, 0.35], ["Sloof 20×35", "plt", 1, 132, 0.2, 0.35]]);
  gurStr.I("Bekisting pondasi & sloof", "m²", "A.4.1.1.21", [["Sisi sloof & footplat", "sisi2", 1, 132, 0.2, 0.35]]);
  gurStr.I("Pembesian pondasi & sloof BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 130 kg/m³", "faktor", 1, 23.4, 1, 1, 130]]);
  gurStr.I("Beton kolom K2 30×30 Lantai 1 & 2 fc' 21,7 MPa (K-250)", "m³", "A.4.1.1.7b", [["24 kolom × 7,2 m", "plt", 24, 0.3, 0.3, 7.2]]);
  gurStr.I("Bekisting kolom K2 multiplek 12 mm", "m²", "A.4.1.1.22a", [["24 kolom keliling", "keliling", 24, 0.3, 0.3, 7.2]]);
  gurStr.I("Pembesian kolom K2 BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 160 kg/m³", "faktor", 24, 0.3, 0.3, 7.2, 160]]);
  gurStr.I("Beton balok B1 25×40 & pelat lantai 2 t=12 cm K-250", "m³", "A.4.1.1.7b", [["Balok Lt.2 & Ring", "plt", 2, 132, 0.25, 0.4], ["Pelat lantai 2", "plt", 1, 28, 12, 0.12]]);
  gurStr.I("Bekisting balok & pelat lantai 2", "m²", "A.4.1.1.24", [["Pelat lantai 2", "pl", 1, 28, 12], ["Balok 3 sisi", "balok3", 2, 132, 0.25, 0.4]]);
  gurStr.I("Pembesian balok & pelat lantai 2 BjTS 420", "kg", "A.4.1.1.17b", [["Balok 145 kg/m³ + Pelat 110 kg/m³", "faktor", 1, 66.7, 1, 1, 125]]);
  gurStr.I("Rangka atap baja ringan C75.0,75 & penutup genteng metal pasir", "m²", "A.4.2.1.20", [["Atap miring 1,22×", "faktor", 1, 30, 14, 1, 1.22]]);
  gurStr.I("Penutup atap genteng metal berpasir Asrama Guru", "m²", "A.03", [["Atap miring", "faktor", 1, 30, 14, 1, 1.22]]);

  const gurArs = makeSheetBuilder("GUR-A", baseInfo, metroPriceOv, customAhsp);
  gurArs.G(0, "PEKERJAAN ARSITEKTUR & FINISHING ASRAMA GURU (12 UNIT HUNIAN)", [13, 9]);
  gurArs.I("Pasangan dinding bata ringan AAC t=10 cm", "m²", "A.4.4.1.26", [["2 lantai hunian guru", "pl", 2, 152, 3.4], ["Dikurangi bukaan", "pl", -2, 36, 1.6]]);
  gurArs.I("Plesteran mortar instan t=15 mm (2 sisi)", "m²", "A.4.4.2.6", [["2 sisi dinding bersih", "pl", 4, 152, 3.4], ["Dikurangi bukaan 2 sisi", "pl", -4, 36, 1.6]]);
  gurArs.I("Acian dinding halus", "m²", "A.4.4.2.27", [["2 sisi dinding bersih", "pl", 4, 152, 3.4], ["Dikurangi bukaan 2 sisi", "pl", -4, 36, 1.6]]);
  gurArs.I("Lantai granit 60×60 polished ruang hunian guru", "m²", "A.4.4.3.35a", [["12 unit hunian", "pl", 12, 6.5, 6]]);
  gurArs.I("Lantai granit 60×60 unpolished teras & selasar", "m²", "A.4.4.3.35b", [["Selasar 2 lantai", "pl", 2, 28, 2.5]]);
  gurArs.I("Lantai & dinding keramik KM/WC unit guru", "m²", "A.4.4.3.54", [["12 KM keliling 8,4 m × 2,1 m", "pl", 12, 8.4, 2.1]]);
  gurArs.I("Plafon gypsum 9 mm rangka hollow", "m²", "A.4.5.1.5", [["2 lantai hunian", "pl", 2, 28, 10]]);
  gurArs.I("Plafon PVC 8 mm motif kayu teras & tritisan luar", "m²", "A.4.5.1.9", [["Overstek & teras", "pl", 2, 30, 2.4]]);
  gurArs.I("Kusen aluminium 4\" + jendela casement kaca 6 mm", "m'", "A.4.6.2.2", [["12 unit hunian", "p", 12, 22]]);
  gurArs.I("Daun jendela casement aluminium", "m²", "A.4.6.2.5", [["36 jendela hunian", "pl", 36, 1.5, 1.4]]);
  gurArs.I("Pintu hunian engineering door HPL + kunci", "unit", "A.4.6.2.12", 24);
  gurArs.I("Pintu UPVC kamar mandi unit guru", "unit", "A.4.6.2.15", 12);
  gurArs.I("Pengecatan dinding interior, eksterior & plafon", "m²", "A.4.7.1.10", [["Interior + plafon", "pl", 2, 310, 3.3]]);
  gurArs.I("Pengecatan dinding luar weathershield", "m²", "A.4.7.1.11", [["Keliling luar 2 lantai", "pl", 1, 80, 7.6]]);

  const gurMep = makeSheetBuilder("GUR-M", baseInfo, metroPriceOv, customAhsp);
  gurMep.G(0, "PEKERJAAN MEP ASRAMA GURU", [16, 8]);
  gurMep.I("Instalasi pipa air bersih PVC AW Ø 3/4\" & 1/2\"", "m'", "A.5.1.1.19", [["12 unit hunian", "p", 12, 18]]);
  gurMep.I("Instalasi pipa air bekas & air kotor PVC D Ø 3\" & 4\"", "m'", "A.5.1.1.27", [["12 unit hunian", "p", 12, 16]]);
  gurMep.I("Kloset duduk porselen + wastafel + kran + FD (12 unit)", "unit", "A.5.1.1.1", 12);
  gurMep.I("Wastafel porselen unit guru", "unit", "A.5.1.1.5", 12);
  gurMep.I("Panel SDP Asrama Guru + MCB tiap unit hunian", "unit", 14200000, 1, { lockedPrice: true });
  gurMep.I("Instalasi titik lampu & armatur LED 18 W", "ttk", "A.8.4.6.1", 96);
  gurMep.I("Lampu LED panel 18 W", "unit", "A.8.4.6.5", 96);
  gurMep.I("Instalasi titik stop kontak daya & AC", "ttk", "A.8.4.6.2", 72);
  gurMep.I("Unit AC Split 1 PK Inverter kamar guru", "unit", "A.8.3.1.1", 12);
  gurMep.I("Pipa refrigerant + drain AC", "m'", "A.8.3.1.5", [["12 unit × 7 m", "p", 12, 7]]);
  gurMep.I("APAR 6 kg per lantai", "unit", "FP.07", 4);

  // =========================================================================
  // 4. AULA SERBAGUNA BENTANG LEBAR (24×36 m = 864 m² + PANGGUNG & LOBI)
  // =========================================================================
  const aulStr = makeSheetBuilder("AUL-S", baseInfo, metroPriceOv, customAhsp);
  aulStr.G(0, "PEKERJAAN PONDASI & STRUKTUR BETON AULA SERBAGUNA", [3, 7]);
  aulStr.I("Pembersihan lahan & stake-out Total Station tapak Aula", "m²", "A.2.2.1.4", 1150, { qtyExpr: "=40*28.75" });
  aulStr.I("Galian tanah pile cap & tie beam Aula bentang lebar", "m³", "A.2.3.1.8", [["18 pile cap kolom utama", "plt", 18, 2.4, 2.4, 1.8], ["Sloof keliling", "plt", 1, 148, 0.7, 0.85]]);
  aulStr.I("Pengeboran Bore Pile Ø 40 cm kedalaman 12 m (36 titik)", "m'", "A.3.2.2.2", [["36 titik × 12 m", "p", 36, 12]]);
  aulStr.I("Beton tiang bor ready mix fc' 25 MPa pipa tremie", "m³", "A.3.2.2.5", [["36 titik Ø40×12 m", "faktor", 36, 0.4, 0.4, 12, 0.7854]]);
  aulStr.I("Pembesian Bore Pile BjTS 420", "kg", "A.4.1.1.17b", [["19 kg/m", "faktor", 36, 12, 1, 1, 19]]);
  aulStr.I("Beton pile cap, pedestal & sloof fc' 30 MPa (K-350) ready mix", "m³", "A.4.1.1.11", [["18 pile cap 2×2×0,65", "plt", 18, 2.0, 2.0, 0.65], ["Pedestal & sloof", "plt", 1, 148, 0.35, 0.55]]);
  aulStr.I("Bekisting pile cap, pedestal & sloof Aula", "m²", "A.4.1.1.20", [["Keliling 18 pile cap", "keliling", 18, 2.0, 2.0, 0.65], ["Sisi sloof", "sisi2", 1, 148, 0.35, 0.55]]);
  aulStr.I("Pembesian pile cap, pedestal & sloof BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 155 kg/m³", "faktor", 1, 75.3, 1, 1, 155]]);
  aulStr.I("Beton kolom beton perimeter & panggung fc' 25 MPa", "m³", "A.4.1.1.9", [["18 kolom keliling 50×50×8,5 m", "plt", 18, 0.5, 0.5, 8.5]]);
  aulStr.I("Bekisting kolom perimeter Aula phenolic film", "m²", "A.4.1.1.22b", [["18 kolom keliling", "keliling", 18, 0.5, 0.5, 8.5]]);
  aulStr.I("Pembesian kolom perimeter Aula BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 180 kg/m³", "faktor", 18, 0.5, 0.5, 8.5, 180]]);
  aulStr.I("Beton pelat lantai dasar rigid slab t=15 cm fc' 30 MPa (K-350)", "m³", "A.4.1.1.11", [["Lantai utama aula 24×36 m", "plt", 1, 36, 24, 0.15]]);
  aulStr.I("Pembesian lantai rigid slab Wiremesh M8 2 lapis", "kg", "A.4.1.1.18", [["10,8 kg/m²", "faktor", 1, 36, 24, 1, 10.8]]);

  aulStr.G(0, "PEKERJAAN STRUKTUR BAJA BENTANG LEBAR (24 m)", [9, 7]);
  aulStr.I("Pabrikasi & ereksi kuda-kuda baja WF 350×175×7×11 SS400 (7 portal)", "kg", "A.4.2.1.1", [["7 portal × bentang miring 25,8 m × 49,6 kg/m", "faktor", 7, 25.8, 1, 1, 49.6], ["Kolom baja atas & balok ikat WF 250", "faktor", 14, 6.2, 1, 1, 29.6]]);
  aulStr.I("Pemasangan gording baja kanal CNP 150×65×20×2,3", "kg", "A.4.2.1.2", [["20 lajur gording × 38 m × 7,5 kg/m", "faktor", 20, 38, 1, 1, 7.5]]);
  aulStr.I("Pelat sambung base plate, end plate, haunch & stiffener t=12–16 mm", "kg", "A.4.2.1.3", [["12% berat struktur utama", "faktor", 1, 1720, 1, 1, 1]]);
  aulStr.I("Pemasangan baut mutu tinggi HTB A325 M20", "bh", "A.4.2.1.4", 448);
  aulStr.I("Pemasangan angkur baut M22 L=60 cm + grouting non-shrink", "bh", "A.4.2.1.5", 112);
  aulStr.I("Ikatan angin & trekstang baja bulat Ø 16 mm + turnbuckle", "kg", "A.4.2.1.6", 980);
  aulStr.I("Pengecatan anti-karat zinc chromate + 2 lapis synthetic enamel seluruh baja", "kg", "A.4.2.1.12", 19850);

  const aulArs = makeSheetBuilder("AUL-A", baseInfo, metroPriceOv, customAhsp);
  aulArs.G(0, "PEKERJAAN ATAP, AKUSTIK, LANTAI & ARSITEKTUR AULA", [15, 10]);
  aulArs.I("Penutup atap spandek zincalume AZ150 t=0,45 mm", "m²", "A.4.5.2.30", [["Luas miring atap aula", "pl", 1, 39, 26.8]]);
  aulArs.I("Insulasi termal & peredam suara atap aluminium foil + glasswool + wiremesh", "m²", "A.4.5.2.32", [["Bawah spandek aula", "pl", 1, 39, 26.8]]);
  aulArs.I("Nok / bubungan & talang jurai zincalume tebal", "m'", "A.4.5.2.35", 114);
  aulArs.I("Pasangan dinding bata ringan t=10 cm dinding keliling tinggi 8 m", "m²", "A.4.4.1.26", [["Keliling 120 m × 7,6 m", "pl", 1, 120, 7.6], ["Dikurangi bukaan pintu & kaca atas", "pl", -1, 46, 2.4]]);
  aulArs.I("Plesteran & acian dinding Aula (2 sisi)", "m²", "A.4.4.2.6", [["2 sisi keliling", "pl", 2, 120, 7.6], ["Dikurangi bukaan", "pl", -2, 46, 2.4]]);
  aulArs.I("Acian dinding Aula", "m²", "A.4.4.2.27", [["2 sisi keliling", "pl", 2, 120, 7.6], ["Dikurangi bukaan", "pl", -2, 46, 2.4]]);
  aulArs.I("Dinding panel peredam akustik perforasi + rockwool ruang utama", "m²", "A.4.5.1.12", [["Sisi kiri & kanan aula", "pl", 2, 32, 4.5]]);
  aulArs.I("Plafon akustik mineral fiber 60×120 rangka exposed T-bar", "m²", "A.4.5.1.8", [["Langit-langit utama aula", "pl", 1, 36, 24]]);
  aulArs.I("Floor hardener 5 kg/m² + trowel finish lantai dasar sebelum vinyl", "m²", "A.4.4.3.65", [["Lantai utama aula", "pl", 1, 36, 24]]);
  aulArs.I("Lantai lapangan multi-sport vinyl cushion 6 mm (AHSP Kustom Metro)", "m²", "KUS.MTR.02", [["Arena bulu tangkis & basket indoor", "pl", 1, 30, 20]]);
  aulArs.I("Pengecatan garis lapangan olahraga multi-sport epoxy", "m'", "A.4.7.1.16", 285);
  aulArs.I("Pintu utama kaca tempered 10 mm frameless lobi Aula", "unit", "A.4.6.2.7", 6);
  aulArs.I("Pintu darurat besi tahan api (Steel Fire Door) + panic exit bar", "unit", "A.4.6.2.18", 4);
  aulArs.I("Pengecatan dinding interior & eksterior weathershield Aula", "m²", "A.4.7.1.11", [["Dinding luar aula", "pl", 1, 120, 8.2]]);
  aulArs.I("Panggung permanen, backdrop akustik kayu & tirai motorized panggung", "ls", 68000000, 1, { lockedPrice: true });

  const aulMep = makeSheetBuilder("AUL-M", baseInfo, metroPriceOv, customAhsp);
  aulMep.G(0, "PEKERJAAN MEP, TATA SUARA & PROTEKSI KEBAKARAN AULA", [20, 9]);
  aulMep.I("Panel distribusi listrik Aula Serbaguna (SDP-AUL)", "unit", 24500000, 1, { lockedPrice: true });
  aulMep.I("Lampu Highbay LED Industrial 150 W bentang tinggi IP65", "unit", "A.8.4.6.8", 28);
  aulMep.I("Instalasi titik lampu & stop kontak panggung + area penonton", "ttk", "A.8.4.6.1", 64);
  aulMep.I("Instalasi stop kontak daya tata suara & proyektor", "ttk", "A.8.4.6.2", 32);
  aulMep.I("Unit AC Ceiling Cassette 4 PK Inverter + standing floor area utama", "unit", "A.8.3.1.3", 8);
  aulMep.I("Pipa refrigerant + drain AC Aula", "m'", "A.8.3.1.5", [["8 unit × 14 m", "p", 8, 14]]);
  aulMep.I("Instalasi pipa hydrant Black Steel Sch.40 Ø 4\" & 2,5\"", "m'", "FP.01", 64);
  aulMep.I("Indoor Hydrant Box (IHB) Tipe B Aula", "unit", "FP.03", 2);
  aulMep.I("Detektor asap/panas & titik kabel FRC", "ttk", "FP.05", 24);
  aulMep.I("Smoke / Heat Detector addressable Aula", "unit", "FP.06", 24);
  aulMep.I("APAR 6 kg ruang utama & panggung", "unit", "FP.07", 6);
  aulMep.I("Sistem tata suara auditorium (Line Array, Mixer 24 Ch, Mic Wireless) & Proyektor Laser", "ls", 115000000, 1, { lockedPrice: true, note: "Penawaran vendor AV profesional" });

  // =========================================================================
  // 5. FASILITAS PENUNJANG (KANTIN, MUSHOLA, POS JAGA & RUMAH POMPA/GWT)
  // =========================================================================
  const pen1 = makeSheetBuilder("PNJ-1", baseInfo, metroPriceOv, customAhsp);
  pen1.G(0, "BANGUNAN KANTIN TERPADU & MUSHOLA KAWASAN (480 m²)", [10, 12]);
  pen1.I("Galian tanah pondasi & sloof Kantin + Mushola", "m³", "A.2.3.1.1", [["Pondasi menerus & setempat", "plt", 1, 165, 0.7, 0.8]]);
  pen1.I("Pasangan pondasi batu belah 1SP:4PP", "m³", "A.3.2.1.2", [["Kantin & Mushola", "trap", 1, 165, 0.3, 0.65, 0.6]]);
  pen1.I("Beton struktur kolom, balok & sloof fc' 21,7 MPa (K-250)", "m³", "A.4.1.1.7b", [["Struktur 1 lantai bentang 12 m", "plt", 1, 46, 1, 1]]);
  pen1.I("Bekisting struktur beton Kantin & Mushola", "m²", "A.4.1.1.22a", 248);
  pen1.I("Pembesian struktur beton BjTS 420", "kg", "A.4.1.1.17b", [["Rasio 135 kg/m³", "faktor", 1, 46, 1, 1, 135]]);
  pen1.I("Rangka atap baja ringan C75 + penutup genteng metal pasir", "m²", "A.4.2.1.20", [["Atap Kantin & Mushola (×1,25)", "faktor", 1, 480, 1, 1, 1.25]]);
  pen1.I("Penutup atap genteng metal berpasir", "m²", "A.03", [["Atap Kantin & Mushola", "faktor", 1, 480, 1, 1, 1.25]]);
  pen1.I("Pasangan dinding bata ringan t=10 cm + plester & aci", "m²", "A.4.4.1.26", [["Kantin + Mushola", "pl", 1, 125, 3.6]]);
  pen1.I("Plesteran dinding 1SP:4PP (2 sisi)", "m²", "A.4.4.2.4", [["2 sisi", "pl", 2, 125, 3.6]]);
  pen1.I("Acian dinding", "m²", "A.4.4.2.27", [["2 sisi", "pl", 2, 125, 3.6]]);
  pen1.I("Lantai granit 60×60 ruang ibadah Mushola & ruang makan Kantin", "m²", "A.4.4.3.35a", 390);
  pen1.I("Lantai keramik 30×30 anti-slip tempat wudhu, dapur & toilet", "m²", "A.4.4.3.37", 90);
  pen1.I("Plafon PVC motif kayu Mushola & gypsum Kantin", "m²", "A.4.5.1.9", 480);
  pen1.I("Kusen aluminium, jendela & pintu lengkap", "m'", "A.4.6.2.2", 142);
  pen1.I("Pengecatan interior & eksterior", "m²", "A.4.7.1.10", 860);
  pen1.I("Instalasi plambing tempat wudhu (16 kran), grease trap dapur & sanitair", "unit", "M.05", 24);
  pen1.I("Instalasi listrik penerangan & stop kontak Kantin + Mushola", "ttk", "A.8.4.6.1", 58);
  pen1.I("Kubah enamel Mushola Ø 3,5 m + ornamen kaligrafi mihrab", "ls", 38500000, 1, { lockedPrice: true });

  const pen2 = makeSheetBuilder("PNJ-2", baseInfo, metroPriceOv, customAhsp);
  pen2.G(0, "POS JAGA GERBANG, RUMAH POMPA, GENSET & GROUND WATER TANK (60 m³)", [14, 10]);
  pen2.I("Galian tanah Ground Water Tank (GWT) 60 m³ kedalaman 3 m", "m³", "A.2.3.1.8", [["GWT 6×5×2,6 m + ruang kerja", "plt", 1, 7.2, 6.2, 2.8]]);
  pen2.I("Beton kedap air GWT (fc' 30 MPa + integral waterproofing)", "m³", "A.4.1.1.11", [["Lantai, dinding & tutup GWT t=25 cm", "plt", 1, 34.5, 1, 1]]);
  pen2.I("Pembesian struktur GWT BjTS 420 rapat", "kg", "A.4.1.1.17b", [["Rasio 175 kg/m³", "faktor", 1, 34.5, 1, 1, 175]]);
  pen2.I("Bekisting dinding & tutup GWT", "m²", "A.4.1.1.22b", 136);
  pen2.I("Waterproofing coating dalam GWT food-grade 2 lapis", "m²", "A.4.5.2.38", 118);
  pen2.I("Konstruksi Rumah Pompa, Ruang Genset & Pos Jaga Utama (96 m²)", "m²", "A.4.4.1.9", [["Dinding bata merah akustik ruang genset", "pl", 1, 48, 3.5]]);
  pen2.I("Plesteran & acian Rumah Pompa & Pos Jaga", "m²", "A.4.4.2.4", [["2 sisi", "pl", 2, 48, 3.5]]);
  pen2.I("Paket Pompa Hydrant (Electric 500 GPM + Diesel 500 GPM + Jockey + Panel)", "set", 245000000, 1, { lockedPrice: true, note: "Standar SNI 03-1745 / NFPA 20" });
  pen2.I("Generator Set Silent Type 250 kVA + Panel AMF/ATS + tangki harian", "unit", 385000000, 1, { lockedPrice: true, note: "Cadangan daya penuh seluruh kompleks pendidikan" });
  pen2.I("Pompa distribusi air bersih duplex inverter + pressure tank 500 L", "set", 36500000, 1, { lockedPrice: true });

  // =========================================================================
  // 6. INFRASTRUKTUR EKSTERNAL KAWASAN (JALAN, PARKIR, PAGAR & DRAINASE)
  // =========================================================================
  const inf1 = makeSheetBuilder("INF-1", baseInfo, metroPriceOv, customAhsp);
  inf1.G(0, "PEKERJAAN JALAN LINGKUNGAN, AREA PARKIR & PAGAR KELILING", [18, 12]);
  inf1.I("Galian & pembentukan badan jalan lingkungan mekanis", "m³", "A.2.3.1.8", [["Jalan lingkar 420 m × lebar 6 m × 0,35 m", "plt", 1, 420, 6, 0.35], ["Area parkir & lapangan upacara", "plt", 1, 45, 28, 0.3]]);
  inf1.I("Pemadatan tanah dasar subgrade Vibratory Roller 8 ton", "m³", "A.2.3.1.16", [["Jalan & parkir t=30 cm", "plt", 1, 3780, 1, 0.3]]);
  inf1.I("Lapis pondasi bawah Sirtu padat t=20 cm", "m³", "A.2.3.1.14", [["Jalan & parkir", "plt", 1, 3780, 1, 0.2]]);
  inf1.I("Lapis pondasi atas Agregat Kelas A t=15 cm (CBR ≥ 90%)", "m³", "A.2.3.1.15", [["Jalan & parkir", "plt", 1, 3780, 1, 0.15]]);
  inf1.I("Perkerasan jalan & parkir Paving Block K-350 tebal 8 cm", "m²", "INF.01", [["Jalan lingkar", "pl", 1, 420, 6], ["Parkir bus & mobil", "pl", 1, 45, 28]]);
  inf1.I("Perkerasan pedestrian & selasar antar gedung Paving Block K-300 t=6 cm", "m²", "L.01", [["Trotoar & plaza penghubung", "pl", 1, 520, 2.2]]);
  inf1.I("Pemasangan kanstin beton pracetak 15×25×40 cm pengunci jalan", "m'", "INF.02", [["2 sisi jalan + pulau parkir", "p", 2, 465]]);
  inf1.I("Pagar keliling kawasan BRC Hot Dip Galvanis t=190 cm + pondasi batu kali", "m'", "INF.06", [["Sisi belakang, kiri & kanan kawasan", "p", 1, 485]]);
  inf1.I("Pondasi batu belah pagar keliling kawasan", "m³", "A.3.2.1.3", [["485 m × penampang 0,32 m²", "faktor", 1, 485, 1, 1, 0.32]]);
  inf1.I("Gerbang utama monumental, gapura identitas & portal otomatis", "ls", 85000000, 1, { lockedPrice: true });

  const inf2 = makeSheetBuilder("INF-2", baseInfo, metroPriceOv, customAhsp);
  inf2.G(0, "PEKERJAAN DRAINASE KAWASAN, SUMUR RESAPAN & IPAL KOMUNAL", [16, 10]);
  inf2.I("Galian tanah saluran drainase kawasan dengan Excavator", "m³", "A.2.3.1.8", [["Saluran utama 540 m × 0,85×0,95 m", "plt", 1, 540, 0.85, 0.95]]);
  inf2.I("Urugan pasir alas bawah U-Ditch t=10 cm", "m³", "A.2.3.1.11", [["540 m × 0,85 × 0,1", "plt", 1, 540, 0.85, 0.1]]);
  inf2.I("Pemasangan saluran beton pracetak U-Ditch 40×60×120 cm K-350", "m'", "INF.03", 540);
  inf2.I("Pemasangan tutup saluran Cover U-Ditch 40 cm Heavy Duty", "m'", "INF.04", [["Area perlintasan jalan & trotoar", "p", 1, 240]]);
  inf2.I("Pembuatan sumur resapan air hujan buis beton Ø 80 cm kedalaman 3 m", "unit", "INF.05", 16);
  inf2.I("Pemasangan IPAL Biofilter aerob-anaerob komunal kapasitas 15 m³ (baku mutu LHK)", "unit", "A.5.1.1.35", 2);
  inf2.I("Pipa jaringan air limbah komunal PVC D Ø 4\" antar gedung ke IPAL", "m'", "A.5.1.1.27", 310);
  inf2.I("Bak kontrol beton bertulang + tutup besi cor tiap 20 m", "unit", 2850000, 16, { lockedPrice: true });

  // =========================================================================
  // 7. LANSKAP, UTILITAS KAWASAN & PENERAPAN SMKK / K3
  // =========================================================================
  const lsk = makeSheetBuilder("LSK-1", baseInfo, metroPriceOv, customAhsp);
  lsk.G(0, "PEKERJAAN LANSKAP, PENGHIJAUAN & UTILITAS KAWASAN", [25, 10]);
  lsk.I("Penghamparan tanah subur (topsoil) + pupuk kandang t=20 cm", "m²", "LSK.01", [["Area ruang terbuka hijau kawasan", "pl", 1, 68, 32]]);
  lsk.I("Penanaman rumput gajah mini (Axonopus) + perawatan awal", "m²", "LSK.02", [["Taman tengah, depan & sekitar asrama", "pl", 1, 68, 32]]);
  lsk.I("Penanaman pohon peneduh Ketapang Kencana & Tabebuya t ≥ 2,5 m", "btg", "LSK.03", 65);
  lsk.I("Penarikan kabel feeder tanah utama NYFGbY 4×35 mm² antar gedung", "m'", "A.8.4.6.11", 460);
  lsk.I("Pemasangan lampu PJU kawasan LED 60 W + tiang oktagonal galvanis 7 m", "unit", "A.8.4.6.15", 26);
  lsk.I("Jaringan pipa hydrant halaman Black Steel Sch.40 Ø 4\" ring kawasan", "m'", "FP.01", 340);
  lsk.I("Hydrant Pillar Two-Way + Outdoor Hydrant Box halaman kawasan", "unit", "FP.04", 5);
  lsk.I("Jaringan pipa induk air bersih kawasan PVC AW Ø 2\"", "m'", "A.5.1.1.22", 385);
  lsk.I("Pengeboran sumur dalam (Deep Well) 90 m + pompa submersible 3 HP + izin SIPA", "unit", 78500000, 1, { lockedPrice: true });
  lsk.I("Biaya penyambungan daya PLN 197 kVA + Gardu Trafo + SLO [NONPPN]", "ls", 245000000, 1, {
    lockedPrice: true,
    priceStatus: "terverifikasi-aktual",
    source: "[NONPPN]",
    note: "Biaya penyambungan resmi PLN di luar objek PPN — ditandai [NONPPN] kanonis",
  });

  const smkk = makeSheetBuilder("SMK-1", baseInfo, metroPriceOv, customAhsp);
  smkk.G(0, "PEKERJAAN PERSIAPAN KAWASAN & PENERAPAN SMKK / K3 (PERMEN PUPR 10/2021)", [0, 36]);
  smkk.I("Pengukuran topografi detail & pematokan batas kawasan (Total Station)", "m²", "A.2.2.1.4", 12500, { qtyExpr: "=125*100" });
  smkk.I("Pembuatan kantor proyek (Direksi Keet) & ruang rapat lapangan", "m²", "A.2.2.1.5", [["Direksi keet 12×6 m", "pl", 1, 12, 6]]);
  smkk.I("Pembuatan gudang material, los besi & los kayu", "m²", "A.2.2.1.6", [["Gudang + los kerja", "pl", 1, 18, 6]]);
  smkk.I("Pembuatan bedeng pekerja & MCK sementara", "m²", "A.2.2.1.7", [["Bedeng & sanitasi proyek", "pl", 1, 16, 5]]);
  smkk.I("Pagar pengaman proyek rangka hollow + spandek t=2,4 m sisi jalan utama", "m'", "A.2.2.1.12", 145);
  smkk.I("Penyiapan dokumen RKK, RMPK, RKPPL & prosedur tanggap darurat", "set", "SMKK.01", 1);
  smkk.I("Sosialisasi, safety induction, safety morning talk, spanduk & rambu K3 kawasan", "ls", "SMKK.02", 1);
  smkk.I("Alat Pelindung Kerja (APK): jaring pengaman jatuh, safety line & railing tepi", "ls", "SMKK.03", 1);
  smkk.I("Alat Pelindung Diri (APD) lengkap pekerja (helm SNI, rompi, sepatu safety, body harness)", "set", "SMKK.04", 120);
  smkk.I("Personel Keselamatan Konstruksi (Ahli Muda K3 & Petugas K3 Lapangan 9 bulan)", "bln", "SMKK.05", 9);
  smkk.I("Fasilitas sarana kesehatan proyek: ruang P3K, kotak P3K tipe C, tandu & APAR proyek", "ls", "SMKK.06", 1);
  smkk.I("Asuransi BPJS Ketenagakerjaan Jasa Konstruksi & izin lingkungan (retribusi resmi)", "ls", 42500000, 1, { lockedPrice: true, priceStatus: "terverifikasi-aktual" });
  smkk.I("Pembersihan akhir kawasan & perapihan sebelum serah terima (PHO)", "m²", "A.2.2.1.9", 7450);

  // =========================================================================
  // SUSUN POHON MULTI-RAB HIERARKIS (1 LOKASI -> 7 GEDUNG/ZONA -> 18 LEMBAR RAB)
  // =========================================================================
  const nodes: MultiNode[] = [
    { id: "LOC-METRO", parentId: null, kind: "lokasi", name: "Kompleks Pendidikan Terpadu Kota Metro (Lampung)", area: "1872" },

    { id: "BLD-ADM", parentId: "LOC-METRO", kind: "gedung", name: "Gedung Administrasi Utama (3 Lantai)" },
    { id: "RAB-ADM-STR", parentId: "BLD-ADM", kind: "rab", name: "Struktur", mode: "terhubung" },
    { id: "RAB-ADM-ARS", parentId: "BLD-ADM", kind: "rab", name: "Arsitektur", mode: "terhubung" },
    { id: "RAB-ADM-MEP", parentId: "BLD-ADM", kind: "rab", name: "MEP & Fire", mode: "terhubung" },

    { id: "BLD-SIS", parentId: "LOC-METRO", kind: "gedung", name: "Asrama Siswa (2 Blok · 3 Lantai)" },
    { id: "RAB-SIS-STR", parentId: "BLD-SIS", kind: "rab", name: "Struktur", mode: "terhubung" },
    { id: "RAB-SIS-ARS", parentId: "BLD-SIS", kind: "rab", name: "Arsitektur", mode: "terhubung" },
    { id: "RAB-SIS-MEP", parentId: "BLD-SIS", kind: "rab", name: "MEP", mode: "terhubung" },

    { id: "BLD-GUR", parentId: "LOC-METRO", kind: "gedung", name: "Asrama Guru & Pembina (2 Lantai)" },
    { id: "RAB-GUR-STR", parentId: "BLD-GUR", kind: "rab", name: "Struktur", mode: "terhubung" },
    { id: "RAB-GUR-ARS", parentId: "BLD-GUR", kind: "rab", name: "Arsitektur", mode: "terhubung" },
    { id: "RAB-GUR-MEP", parentId: "BLD-GUR", kind: "rab", name: "MEP", mode: "terhubung" },

    { id: "BLD-AUL", parentId: "LOC-METRO", kind: "gedung", name: "Aula Serbaguna (Bentang Lebar 24×36 m)" },
    { id: "RAB-AUL-STR", parentId: "BLD-AUL", kind: "rab", name: "Struktur Beton & Baja WF", mode: "terhubung" },
    { id: "RAB-AUL-ARS", parentId: "BLD-AUL", kind: "rab", name: "Arsitektur & Akustik", mode: "terhubung" },
    { id: "RAB-AUL-MEP", parentId: "BLD-AUL", kind: "rab", name: "MEP & Proteksi Kebakaran", mode: "terhubung" },

    { id: "BLD-PNJ", parentId: "LOC-METRO", kind: "gedung", name: "Fasilitas Penunjang (Kantin, Mushola, Pos & GWT)" },
    { id: "RAB-PNJ-1", parentId: "BLD-PNJ", kind: "rab", name: "Kantin & Mushola", mode: "terhubung" },
    { id: "RAB-PNJ-2", parentId: "BLD-PNJ", kind: "rab", name: "Pos Jaga, Genset & GWT", mode: "terhubung" },

    { id: "BLD-INF", parentId: "LOC-METRO", kind: "gedung", name: "Infrastruktur Eksternal Kawasan" },
    { id: "RAB-INF-1", parentId: "BLD-INF", kind: "rab", name: "Jalan, Parkir & Pagar", mode: "terhubung" },
    { id: "RAB-INF-2", parentId: "BLD-INF", kind: "rab", name: "Drainase & IPAL Komunal", mode: "terhubung" },

    { id: "BLD-LSK", parentId: "LOC-METRO", kind: "gedung", name: "Lanskap, Utilitas & SMKK / K3" },
    { id: "RAB-LSK-1", parentId: "BLD-LSK", kind: "rab", name: "Lanskap & Utilitas Kawasan", mode: "terhubung" },
    { id: "RAB-SMK-1", parentId: "BLD-LSK", kind: "rab", name: "Persiapan & SMKK / K3", mode: "terhubung" },
  ];

  // Bangun seluruh sheet RAB; sheet aktif pertama adalah RAB-ADM-STR (Gedung Administrasi Utama — Struktur)
  const rootSheet = admStr.build(DEMO_METRO_ID, "Pembangunan Kompleks Pendidikan Terpadu Kota Metro", 1620, 3);
  const inactiveSheets: Record<string, Project> = {
    "RAB-ADM-ARS": admArs.build("RAB-ADM-ARS", "Gedung Administrasi — Arsitektur", 1620, 3),
    "RAB-ADM-MEP": admMep.build("RAB-ADM-MEP", "Gedung Administrasi — MEP & Fire", 1620, 3),
    "RAB-SIS-STR": sisStr.build("RAB-SIS-STR", "Asrama Siswa — Struktur", 2400, 3),
    "RAB-SIS-ARS": sisArs.build("RAB-SIS-ARS", "Asrama Siswa — Arsitektur", 2400, 3),
    "RAB-SIS-MEP": sisMep.build("RAB-SIS-MEP", "Asrama Siswa — MEP", 2400, 3),
    "RAB-GUR-STR": gurStr.build("RAB-GUR-STR", "Asrama Guru — Struktur", 672, 2),
    "RAB-GUR-ARS": gurArs.build("RAB-GUR-ARS", "Asrama Guru — Arsitektur", 672, 2),
    "RAB-GUR-MEP": gurMep.build("RAB-GUR-MEP", "Asrama Guru — MEP", 672, 2),
    "RAB-AUL-STR": aulStr.build("RAB-AUL-STR", "Aula Serbaguna — Struktur Beton & Baja", 864, 1),
    "RAB-AUL-ARS": aulArs.build("RAB-AUL-ARS", "Aula Serbaguna — Arsitektur & Akustik", 864, 1),
    "RAB-AUL-MEP": aulMep.build("RAB-AUL-MEP", "Aula Serbaguna — MEP & Fire", 864, 1),
    "RAB-PNJ-1": pen1.build("RAB-PNJ-1", "Fasilitas Penunjang — Kantin & Mushola", 480, 1),
    "RAB-PNJ-2": pen2.build("RAB-PNJ-2", "Fasilitas Penunjang — Pos Jaga, Genset & GWT", 96, 1),
    "RAB-INF-1": inf1.build("RAB-INF-1", "Infrastruktur — Jalan, Parkir & Pagar", 3780, 1),
    "RAB-INF-2": inf2.build("RAB-INF-2", "Infrastruktur — Drainase & IPAL Komunal", 540, 1),
    "RAB-LSK-1": lsk.build("RAB-LSK-1", "Lanskap & Utilitas Kawasan", 2176, 1),
    "RAB-SMK-1": smkk.build("RAB-SMK-1", "Persiapan Kawasan & SMKK / K3", 7450, 1),
  };

  return lengkapiDemo({
    ...rootSheet,
    id: DEMO_METRO_ID,
    info: {
      ...baseInfo,
      name: "Kompleks Pendidikan Terpadu Kota Metro (Lampung)",
    },
    multiRab: {
      version: 1,
      activeId: "RAB-ADM-STR",
      nodes,
      sheets: inactiveSheets,
    },
  });
}
