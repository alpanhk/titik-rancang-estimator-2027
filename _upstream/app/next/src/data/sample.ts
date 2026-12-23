// DATA PROVIDER — proyek contoh "Pembangunan Gedung Kantor 3 Lantai" (data sintetis).
// Seluruh volume berasal dari parameter dimensi (baris rincian) atau dari elemen model simulasi.
import { ruleFor, volRowsFor } from "@/domain/bim";
import { activities, compute } from "@/domain/compute";
import type { ElFilter, Measure, Project, ProjectInfo, VolKind, VolRow, WorkItem } from "@/domain/types";
import { TEMPLATE_BAB } from "./master";

export const SAMPLE_ID = "P-CONTOH";
type RT = [string, VolKind, number, number?, number?, number?, number?];

export const defaultInfo = (name: string, lokasi = ""): ProjectInfo => ({
  name,
  lokasi,
  tahun: 2026,
  pemilik: "",
  // Proyek baru biasa tidak membawa nama sumber simulasi/wilayah buku apa pun;
  // sumber harga diisi dari transaksi nyata per baris (label manual/katalog di panel harga).
  sumberHarga: "",
  acuan: "",
  overhead: 5,
  profit: 10,
  ppn: 11,
  durasi: 28,
  minggu: 0,
  luas: 0,
  lantai: 1,
});

export function buildSample(): Project {
  let seq = 0;
  let lv = 0;
  const items: WorkItem[] = [];
  const sched: Project["sched"] = {};
  const nid = () => `WI-${String(++seq).padStart(4, "0")}`;
  const G = (level: number, name: string, s?: [number, number]) => {
    const id = nid();
    items.push({ id, level, type: "group", name });
    lv = level + 1;
    if (s) sched[id] = { start: s[0], dur: s[1] };
  };
  const rows = (id: string, rs: RT[]): VolRow[] =>
    rs.map(([ket, kind, n, p, l, t, x], i) => {
      const r: VolRow = { id: `${id}-v${i + 1}`, ket, kind, n };
      if (p !== undefined) r.p = p;
      if (l !== undefined) r.l = l;
      if (t !== undefined) r.t = t;
      if (x !== undefined) {
        if (kind === "trap") r.l2 = x;
        else r.k = x;
      }
      return r;
    });
  /** ref: kode AHSP (string) atau harga langsung (number) atau null (belum ada). v: baris rincian atau volume langsung. */
  const I = (name: string, unit: string, ref: string | number | null, v: RT[] | number) => {
    const id = nid();
    const it: WorkItem = { id, level: lv, type: "item", name, unit };
    if (typeof ref === "string") it.ahsp = ref;
    else if (typeof ref === "number") it.price = ref;
    if (typeof v === "number") it.qty = v;
    else it.vol = rows(id, v);
    items.push(it);
  };
  const S = (name: string, unit: string, f: ElFilter, m: Measure) => {
    const id = nid();
    items.push({ id, level: lv, type: "item", name, unit, ahsp: ruleFor(f.cat, m)?.ahsp, el: f, measure: m, vol: volRowsFor(f, m, id) });
  };
  const trio = (nm: string, f: ElFilter) => {
    S(`Beton ${nm} fc' 25 MPa`, "m³", f, "beton");
    S(`Bekisting ${nm}`, "m²", f, "bekisting");
    S(`Pembesian ${nm}`, "kg", f, "besi");
  };

  G(0, "PEKERJAAN PERSIAPAN", [0, 2]);
  I("Pembersihan lapangan dan perataan", "m²", "T.01", [["Luas lahan kerja", "pl", 1, 30, 22]]);
  I("Pengukuran dan pemasangan bouwplank", "m'", "T.02", [["Sisi panjang (24 + 2×1 m)", "p", 2, 26], ["Sisi pendek (15 + 2×1 m)", "p", 2, 17]]);
  I("Pagar sementara seng gelombang t=2 m", "m'", "T.03", [["Sisi panjang lahan", "p", 2, 30], ["Sisi pendek lahan", "p", 2, 22], ["Dikurangi pintu proyek", "p", -1, 6]]);
  I("Direksi keet, gudang dan los kerja", "m²", 1450000, [["Direksi keet", "pl", 1, 6, 4], ["Gudang dan los kerja", "pl", 1, 8, 4]]);
  I("Papan nama proyek", "ls", 1250000, 1);
  I("Mobilisasi dan demobilisasi", "ls", 18500000, 1);
  I("Air kerja dan listrik kerja", "bln", 2750000, 7);

  G(0, "PEKERJAAN TANAH", [1, 3]);
  I("Galian tanah pondasi footplat", "m³", "T.05", [["Footplat F1 (1,6 m + 2×0,3 m ruang kerja)", "plt", 20, 2.2, 2.2, 1.5]]);
  I("Galian tanah sloof (penampang trapesium)", "m³", "T.04", [["Sloof arah X, bersih antar galian footplat", "trap", 16, 3.8, 0.65, 0.45, 0.45], ["Sloof arah Y, bersih antar galian footplat", "trap", 15, 2.8, 0.65, 0.45, 0.45]]);
  I("Urugan tanah kembali", "m³", "T.06", [["Volume galian footplat", "plt", 20, 2.2, 2.2, 1.5], ["Dikurangi beton footplat", "plt", -20, 1.6, 1.6, 0.4], ["Dikurangi pasir + lantai kerja", "plt", -20, 2.2, 2.2, 0.15], ["Dikurangi kolom pedestal", "plt", -20, 0.4, 0.4, 0.95]]);
  I("Urugan pasir bawah pondasi dan lantai", "m³", "T.07", [["Bawah footplat t=10 cm", "plt", 20, 2.2, 2.2, 0.1], ["Bawah lantai dasar t=5 cm", "plt", 1, 24, 15, 0.05]]);
  I("Urugan tanah peninggian lantai + pemadatan", "m³", "T.08", [["Peninggian lantai dasar t=40 cm", "plt", 1, 24, 15, 0.4]]);
  I("Pembuangan tanah sisa galian", "m³", "T.09", [["Setara volume beton + pasir footplat", "plt", 20, 2.2, 2.2, 0.55]]);

  G(0, "PEKERJAAN PONDASI");
  G(1, "Footplat F1 160×160×40", [3, 3]);
  I("Lantai kerja beton t=5 cm", "m³", "B.01", [["Bawah footplat (lebih 10 cm tiap sisi)", "plt", 20, 1.8, 1.8, 0.05]]);
  trio("Footplat F1", { cat: "Pondasi", type: "F1 160×160" });
  G(1, "Sloof S1 25×40", [5, 2]);
  trio("Sloof S1 25×40", { cat: "Sloof", type: "S1 25×40" });

  const lantai = [
    { bab: "PEKERJAAN STRUKTUR LANTAI 1", kol: "Lantai 1", top: "Lantai 2", elv: "+4,00", t0: 7 },
    { bab: "PEKERJAAN STRUKTUR LANTAI 2", kol: "Lantai 2", top: "Lantai 3", elv: "+7,60", t0: 11 },
    { bab: "PEKERJAAN STRUKTUR LANTAI 3", kol: "Lantai 3", top: "Atap", elv: "+11,20", t0: 15 },
  ];
  lantai.forEach((L, i) => {
    G(0, L.bab);
    G(1, `Kolom K1 40×40 ${L.kol}`, [L.t0, 2]);
    trio(`Kolom K1 40×40 ${L.kol}`, { cat: "Kolom", type: "K1 40×40", level: L.kol });
    G(1, `Balok ${L.top} (elv. ${L.elv})`, [L.t0 + 1, 3]);
    G(2, "Balok B1 30×50");
    trio("Balok B1 30×50", { cat: "Balok", type: "B1 30×50", level: L.top });
    G(2, "Balok B2 25×40");
    trio("Balok B2 25×40", { cat: "Balok", type: "B2 25×40", level: L.top });
    G(1, `Pelat ${L.top} t=12 cm`, [L.t0 + 2, 3]);
    trio(`Pelat ${L.top} t=12 cm`, { cat: "Pelat", level: L.top });
    if (i < 2) {
      G(1, `Tangga ${L.kol} – ${L.top}`, [L.t0 + 4, 1]);
      I("Beton tangga dan bordes fc' 25 MPa", "m³", "B.02", [["Pelat tangga miring", "plt", 2, 3.6, 1.4, 0.15], ["Bordes", "plt", 1, 3, 1.5, 0.15], ["Anak tangga (segitiga 30×18)", "faktor", 22, 1.4, 0.3, 0.18, 0.5]]);
      I("Bekisting tangga dan bordes", "m²", "B.07", [["Bawah pelat tangga", "pl", 2, 3.6, 1.4], ["Bawah bordes", "pl", 1, 3, 1.5], ["Sisi anak tangga", "pl", 22, 1.4, 0.18]]);
      I("Pembesian tangga dan bordes", "kg", "B.03", [["Pelat tangga (rasio 130 kg/m³)", "faktor", 2, 3.6, 1.4, 0.15, 130], ["Bordes (rasio 130 kg/m³)", "faktor", 1, 3, 1.5, 0.15, 130]]);
      if (i === 0) I("Railing tangga besi hollow 40×40", "m'", null, [["Sisi dalam tangga", "p", 2, 4.2]]);
    }
  });

  G(0, "PEKERJAAN DINDING DAN PLESTERAN");
  [3.5, 3.1, 3.1].forEach((h, i) => {
    G(1, `Dinding Lantai ${i + 1}`, [12 + i * 4 - (i === 2 ? 1 : 0), 4]);
    I("Pasangan dinding bata ringan t=10 cm", "m²", "D.01", [["Dinding luar keliling", "pl", 1, 78, h], ["Dinding dalam / partisi", "pl", 1, 64, h], ["Dikurangi bukaan jendela J1", "pl", -10, 1.8, 1.5], ["Dikurangi bukaan pintu P1", "pl", -6, 0.9, 2.1]]);
    I("Plesteran dinding t=15 mm (2 sisi)", "m²", "D.02", [["Dinding luar, 2 sisi", "pl", 2, 78, h], ["Dinding dalam, 2 sisi", "pl", 2, 64, h], ["Dikurangi bukaan jendela J1", "pl", -20, 1.8, 1.5], ["Dikurangi bukaan pintu P1", "pl", -12, 0.9, 2.1]]);
    I("Acian dinding (2 sisi)", "m²", "D.03", [["Dinding luar, 2 sisi", "pl", 2, 78, h], ["Dinding dalam, 2 sisi", "pl", 2, 64, h], ["Dikurangi bukaan jendela J1", "pl", -20, 1.8, 1.5], ["Dikurangi bukaan pintu P1", "pl", -12, 0.9, 2.1]]);
  });

  G(0, "PEKERJAAN LANTAI DAN PELAPIS DINDING", [20, 5]);
  I("Screed lantai t=3 cm Lantai 2 dan 3", "m²", "F.05", [["Luas lantai", "pl", 2, 24, 15], ["Dikurangi void tangga", "pl", -2, 3, 5]]);
  I("Lantai granit 60×60 Lantai 1", "m²", "F.01", [["Luas lantai", "pl", 1, 24, 15], ["Dikurangi KM/WC", "pl", -2, 2, 3]]);
  I("Lantai granit 60×60 Lantai 2", "m²", "F.01", [["Luas lantai", "pl", 1, 24, 15], ["Dikurangi KM/WC", "pl", -2, 2, 3], ["Dikurangi void tangga", "pl", -1, 3, 5]]);
  I("Lantai granit 60×60 Lantai 3", "m²", "F.01", [["Luas lantai", "pl", 1, 24, 15], ["Dikurangi KM/WC", "pl", -2, 2, 3], ["Dikurangi void tangga", "pl", -1, 3, 5]]);
  I("Lantai keramik 30×30 KM/WC", "m²", "F.02", [["KM/WC 2×3 m, 2 unit × 3 lantai", "pl", 6, 2, 3]]);
  I("Dinding keramik 30×60 KM/WC t=2,1 m", "m²", "F.03", [["Keliling KM/WC 10 m", "pl", 6, 10, 2.1], ["Dikurangi pintu P2", "pl", -6, 0.8, 2.1]]);
  I("Plint granit 10×60", "m'", "F.04", [["Keliling ruang per lantai", "p", 3, 180]]);

  G(0, "PEKERJAAN PLAFON", [19, 5]);
  [1, 2, 3].forEach((n) => I(`Plafon gypsum 9 mm rangka hollow Lantai ${n}`, "m²", "P.01", n < 3 ? [["Luas plafon", "pl", 1, 24, 15], ["Dikurangi KM/WC", "pl", -2, 2, 3], ["Dikurangi void tangga", "pl", -1, 3, 5]] : [["Luas plafon", "pl", 1, 24, 15], ["Dikurangi KM/WC", "pl", -2, 2, 3]]));
  I("Plafon gypsum tahan air KM/WC", "m²", "P.01", [["KM/WC 2×3 m", "pl", 6, 2, 3]]);
  I("List plafon gypsum", "m'", "P.02", [["Keliling ruang per lantai", "p", 3, 180]]);

  G(0, "PEKERJAAN PINTU DAN JENDELA", [18, 6]);
  I("Kusen aluminium 4\" pintu P1 90×210", "m'", "K.01", [["Tiga sisi kusen (0,9 + 2×2,1)", "p", 18, 5.1]]);
  I("Kusen aluminium 4\" jendela J1 180×150", "m'", "K.01", [["Keliling kusen 2×(1,8+1,5)", "p", 30, 6.6]]);
  I("Kusen aluminium pintu utama PJ1 300×240", "m'", "K.01", [["Keliling + tiang tengah", "p", 1, 13.2]]);
  I("Daun pintu engineering P1 + kunci", "unit", "K.03", [["Lantai 1", "n", 6], ["Lantai 2", "n", 6], ["Lantai 3", "n", 6]]);
  I("Pintu PVC KM/WC P2 lengkap", "unit", 1150000, 6);
  I("Kaca bening 6 mm jendela J1", "m²", "K.02", [["Bidang kaca 1,7×1,4", "pl", 30, 1.7, 1.4]]);
  I("Kaca tempered 10 mm pintu utama", "m²", 1250000, [["Bidang pintu utama", "pl", 1, 3, 2.4]]);
  I("Kanopi entrance kaca tempered", "m²", 1850000, 0);

  G(0, "PEKERJAAN PENGECATAN", [22, 5]);
  I("Pengecatan dinding interior", "m²", "C.01", [["Dinding dalam 2 sisi (tinggi total 9,7 m)", "pl", 2, 64, 9.7], ["Sisi dalam dinding luar", "pl", 1, 78, 9.7], ["Dikurangi bukaan", "pl", -30, 1.8, 1.5]]);
  I("Pengecatan dinding eksterior", "m²", "C.02", [["Keliling luar × tinggi 11,2 m", "pl", 1, 78, 11.2], ["Dikurangi jendela J1", "pl", -30, 1.8, 1.5]]);
  I("Pengecatan plafon", "m²", "C.03", [["Luas plafon 3 lantai", "pl", 3, 24, 15], ["Dikurangi void tangga", "pl", -2, 3, 5]]);

  G(0, "PEKERJAAN ATAP DAN WATERPROOFING", [19, 3]);
  I("Waterproofing membrane dak atap", "m²", "A.01", [["Luas dak", "pl", 1, 24, 15], ["Naikan parapet 30 cm", "pl", 1, 78, 0.3]]);
  I("Screed pelindung waterproofing", "m²", "F.05", [["Luas dak", "pl", 1, 24, 15]]);
  I("Rangka atap baja ringan (rumah tangga + kanopi)", "m²", "A.02", [["Luas datar × faktor miring 1,15", "faktor", 1, 8, 6, 1, 1.15]]);
  I("Penutup atap genteng metal pasir", "m²", "A.03", [["Luas datar × faktor miring 1,15", "faktor", 1, 8, 6, 1, 1.15]]);
  I("Pipa tegak air hujan PVC 4\"", "m'", "M.02", [["6 titik × tinggi 11,5 m", "p", 6, 11.5]]);

  G(0, "PEKERJAAN PLUMBING", [14, 10]);
  I("Instalasi pipa air bersih PVC 3/4\"", "m'", "M.01", [["Pipa tegak", "p", 2, 12.5], ["Distribusi per lantai", "p", 3, 40]]);
  I("Instalasi pipa air kotor PVC 4\"", "m'", "M.02", [["Pipa tegak", "p", 2, 12], ["Datar per lantai", "p", 3, 24]]);
  I("Kloset duduk lengkap", "unit", "M.03", [["2 unit × 3 lantai", "n", 6]]);
  I("Wastafel lengkap", "unit", "M.04", [["2 unit × 3 lantai", "n", 6]]);
  I("Kran air 1/2\"", "unit", "M.05", [["4 unit × 3 lantai", "n", 12]]);
  I("Floor drain stainless", "unit", "M.06", [["3 unit × 3 lantai", "n", 9]]);
  I("Septic tank biofilter 3 m³", "unit", 14500000, 1);
  I("Tangki air atas 2.000 L + pompa", "unit", 9800000, 1);

  G(0, "PEKERJAAN ELEKTRIKAL", [14, 11]);
  I("Instalasi titik lampu", "ttk", "E.01", [["Lantai 1", "n", 46], ["Lantai 2", "n", 44], ["Lantai 3", "n", 44]]);
  I("Instalasi titik stop kontak", "ttk", "E.02", [["Lantai 1", "n", 30], ["Lantai 2", "n", 32], ["Lantai 3", "n", 32]]);
  I("Lampu LED panel 18 W", "unit", "E.03", [["Lantai 1", "n", 46], ["Lantai 2", "n", 44], ["Lantai 3", "n", 44]]);
  I("Saklar tunggal / ganda", "unit", "E.04", [["14 unit × 3 lantai", "n", 42]]);
  I("Panel utama (MDP)", "unit", 28500000, 1);
  I("Panel lantai (SDP)", "unit", 7800000, 3);
  I("Kabel feeder NYY 4×16 mm²", "m'", 245000, [["MDP ke SDP tiap lantai", "p", 1, 85]]);
  I("Penangkal petir + grounding", "ls", 16500000, 1);

  G(0, "PEKERJAAN MEKANIKAL", [22, 4]);
  I("Unit AC split 1 PK inverter", "unit", "H.01", [["Lantai 1", "n", 6], ["Lantai 2", "n", 8], ["Lantai 3", "n", 8]]);
  I("Pipa refrigerant + drain", "m'", "H.02", [["Rata-rata 7,5 m per unit", "p", 22, 7.5]]);
  I("Exhaust fan KM/WC", "unit", 485000, 6);
  I("Pompa transfer air bersih 250 W", "unit", 3250000, 2);

  G(0, "PEKERJAAN LUAR", [24, 4]);
  I("Paving block halaman dan parkir", "m²", "L.01", [["Luas lahan", "pl", 1, 30, 22], ["Dikurangi bangunan", "pl", -1, 24, 15], ["Dikurangi taman", "pl", -1, 20, 2]]);
  I("Saluran keliling U-20 + tutup", "m'", 285000, [["Sisi panjang", "p", 2, 26], ["Sisi pendek", "p", 2, 17]]);
  I("Pagar depan besi hollow + kolom", "m'", 1350000, [["Sisi depan lahan", "p", 1, 30]]);
  I("Pekerjaan taman dan penghijauan", "m²", 125000, [["Jalur taman", "pl", 1, 20, 2]]);
  I("Pos jaga 2×2 m", "unit", 22500000, 1);

  const info: ProjectInfo = {
    ...defaultInfo("Pembangunan Gedung Kantor 3 Lantai", "Kota Semarang, Jawa Tengah"),
    // Contoh eksplisit: label simulasi hanya melekat pada proyek contoh ini.
    sumberHarga: "Survei harga simulasi Semester II 2026",
    acuan: "AHSP simulasi (struktur mengikuti pola AHSP Bidang Cipta Karya)",
    pemilik: "PT Contoh Karya Nusantara (data fiktif)",
    minggu: 14,
    luas: 1080,
    lantai: 3,
  };
  const base: Project = { id: SAMPLE_ID, info, items, notes: {}, sched, prog: {}, act: {}, hasModel: true, sample: true };
  // Progres & biaya aktual contoh (input simulasi lapangan pada minggu ke-14).
  const c = compute(base);
  const dev = [1, 0.9, 1.05, 0.8, 1];
  const cf = [1.02, 0.97, 1.05, 1];
  const prog: Project["prog"] = {};
  const act: Project["act"] = {};
  activities(base)
    .filter((a) => !a.summary)
    .forEach((a, i) => {
      const pr = a.plan >= 100 ? 100 : Math.min(100, Math.round(a.plan * dev[i % dev.length]));
      prog[a.id] = pr;
      act[a.id] = Math.round(((pr / 100) * (c.byId.get(a.id)?.totalDirect ?? 0) * cf[i % cf.length]) / 1000) * 1000;
    });
  const note = items.find((i) => i.el?.type === "B1 30×50" && i.measure === "beton");
  const leaves = activities(base).filter((a) => !a.summary);
  const dependencies = leaves.slice(1).map((a,i)=>({id:`DEP-${i+1}`,from:leaves[i].id,to:a.id,type:"FS" as const,lag:a.start-leaves[i].end}));
  const actualEntries = leaves.filter(a=>act[a.id]>0).map((a,i)=>({id:`AC-${i+1}`,week:Math.max(0,Math.min(13,Math.floor(a.end-1))),activityId:a.id,category:"Biaya lapangan",amount:act[a.id],note:"Rekap biaya contoh minggu status"}));
  const opname = leaves.filter(a=>prog[a.id]>0).map((a,i)=>({id:`OP-${i+1}`,week:14,activityId:a.id,pct:prog[a.id],note:"Opname bersama minggu 14 (simulasi)"}));
  const gross = leaves.reduce((s,a)=>s+a.row.total*(prog[a.id]??0)/100,0);
  const termGross = Math.round(gross*.72), retention = termGross*.05, dp = termGross*.1;
  const rebar = items.find(i=>i.el?.type==="B1 30×50"&&i.measure==="besi");
  return { ...base, prog, act:{}, notes: note ? { [note.id]: "Mutu beton mengikuti RKS pasal 7.2. Pengecoran balok bersamaan dengan pelat." } : {},
    schedule:{calendar:{startDate:"2026-08-03",workdays:[1,2,3,4,5,6],holidays:["2026-08-17"]},dependencies,crew:Object.fromEntries(leaves.map((a,i)=>[a.id,6+(i%5)*2])),baseline:{createdAt:Date.now()-86400000*70,total:c.total,sched:structuredClone(sched),prog:{}}},
    commercial:{retentionPct:5,downPaymentPct:10,actualEntries,opname,terms:[{id:"TRM-1",name:"Termin 1",week:12,gross:termGross,retention,downPayment:dp,previous:0,net:termGross-retention-dp}],payments:[{id:"PAY-1",week:13,termId:"TRM-1",amount:termGross-retention-dp,note:"Transfer bank contoh"}]},
    bim:{source:"simulated",revision:1},
    bbs:rebar?[{id:"BBS-1",itemId:rebar.id,mark:"BM-1",diameter:16,shape:"Lurus + kait",a:6,b:0,c:0,hook:.3,lap:0,qty:96},{id:"BBS-2",itemId:rebar.id,mark:"SK-1",diameter:8,shape:"Sengkang tertutup",a:.24,b:.44,c:.24,hook:.12,lap:0,qty:512}]:[],
  };
}

/** Pilihan awal & bab yang dilipat untuk proyek contoh — baris aktif dijamin terlihat pada tampilan pertama. */
export function sampleDefaults(p: Project): { sel: string | null; collapsed: Record<string, true> } {
  const target = p.items.find((i) => i.el?.type === "B1 30×50" && i.measure === "beton") ?? null;
  const collapsed: Record<string, true> = {};
  let keep = "";
  let curTop = "";
  for (const it of p.items) {
    if (it.level === 0 && it.type === "group") curTop = it.id;
    if (target && it.id === target.id) keep = curTop;
  }
  p.items.forEach((it) => {
    if (it.level === 0 && it.type === "group" && it.id !== keep) collapsed[it.id] = true;
  });
  return { sel: target?.id ?? null, collapsed };
}

export function emptyProject(id: string, name: string, lokasi: string, template: boolean): Project {
  const items: WorkItem[] = template ? TEMPLATE_BAB.map((n, i) => ({ id: `${id}-B${i + 1}`, level: 0, type: "group" as const, name: n })) : [];
  return { id, info: defaultInfo(name, lokasi), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false };
}
