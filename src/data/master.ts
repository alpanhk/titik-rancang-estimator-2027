// DATA PROVIDER — Database Master Terpusat (Sumber Daya Upah/Bahan/Alat, HSD Wilayah & Pustaka AHSP Tertanam Offline).
// Mempertahankan 100% ID dan kode lama (L01..L10, M01..M52, E01..E08, T01, T.01..TST.01, SMG-2026-S2) demi kompatibilitas proyek lama,
// sekaligus menanamkan dataset lengkap konstruksi Indonesia (acuan koefisien Permen PUPR / SE Bina Konstruksi / SNI) & wilayah Kota Metro, Lampung.
import type { Ahsp, Resource } from "@/domain/types";

type RT = [
  id: string,
  name: string,
  unit: string,
  price: number,
  spec?: string,
  aliases?: string[],
  unitConversions?: Record<string, number>,
  priceStatus?: "terverifikasi-aktual" | "simulasi-demo",
];

const mk = (kind: Resource["kind"], prefix: string, rows: RT[]): Resource[] =>
  rows.map(([id, name, unit, price, spec, aliases, unitConversions, priceStatus], idx) => ({
    id,
    uid: `RES-UID-${prefix}-${String(idx + 1).padStart(4, "0")}-${id}`,
    stdCode: id.includes(".") ? id : `${id.slice(0, 1)}.${id.slice(1)}`,
    kind,
    name,
    spec: spec ?? name,
    aliases: aliases ?? [],
    unit,
    ...(unitConversions ? { unitConversions } : {}),
    price,
    priceStatus: priceStatus ?? "simulasi-demo",
    source: priceStatus === "terverifikasi-aktual" ? "Referensi Standar Terverifikasi" : "Simulasi Demonstrasi Offline",
  }));

export const PRICE_SOURCE = "Basis Harga Demonstrasi · Kota Metro, Provinsi Lampung · TA 2027 (kompatibel buku master)";
export const EMBEDDED_DB_VERSION = "TR-DB-2027.1-OFFLINE";
export const EMBEDDED_AHSP_SOURCE_REF = "Acuan Koefisien Teknis Permen PUPR / SE Dirjen Bina Konstruksi & SNI Konstruksi Indonesia";

export const RESOURCES: Resource[] = [
  ...mk("upah", "L", [
    ["L01", "Pekerja", "OH", 110000, "Pekerja konstruksi umum (8 jam kerja/hari)", ["pekerja terampil", "laden", "buruh"], { jam: 0.125, hari: 1 }],
    ["L02", "Tukang batu", "OH", 140000, "Tukang pasangan batu, plesteran, acian, keramik", ["tukang pasang batu", "tukang keramik"], { jam: 0.125, hari: 1 }],
    ["L03", "Tukang kayu", "OH", 140000, "Tukang kayu bekisting, kusen, plafon & atap", ["tukang bekisting", "tukang plafon"], { jam: 0.125, hari: 1 }],
    ["L04", "Tukang besi", "OH", 140000, "Tukang pembesian beton tulangan polos/ulir", ["tukang tulangan", "pembesian"], { jam: 0.125, hari: 1 }],
    ["L05", "Tukang cat", "OH", 135000, "Tukang pengecatan tembok, kayu, besi & coating", ["tukang finishing cat"], { jam: 0.125, hari: 1 }],
    ["L06", "Kepala tukang", "OH", 155000, "Kepala tukang pengawas mutu kelompok kerja", ["kepala grup tukang"], { jam: 0.125, hari: 1 }],
    ["L07", "Mandor", "OH", 165000, "Mandor lapangan pengendali tenaga & produksi", ["mandor proyek"], { jam: 0.125, hari: 1 }],
    ["L08", "Tukang listrik", "OH", 150000, "Instalatur listrik arus kuat & arus lemah bersertifikat", ["instalatur listrik", "teknisi listrik"], { jam: 0.125, hari: 1 }],
    ["L09", "Tukang pipa", "OH", 145000, "Tukang plambing air bersih, air kotor & sanitair", ["tukang plambing", "plumber"], { jam: 0.125, hari: 1 }],
    ["L10", "Tukang aluminium", "OH", 150000, "Tukang kusen aluminium, kaca & ACP fasad", ["tukang kaca", "aplikator aluminium"], { jam: 0.125, hari: 1 }],
    ["L11", "Tukang las konstruksi", "OH", 165000, "Juru las listrik konstruksi baja bersertifikat", ["welder", "tukang las baja"], { jam: 0.125, hari: 1 }],
    ["L12", "Tukang erector baja", "OH", 160000, "Tukang perakitan & ereksi baja profil WF/rangka ruang", ["tukang konstruksi baja", "rigger"], { jam: 0.125, hari: 1 }],
    ["L13", "Operator alat berat", "OH", 185000, "Operator excavator, crane, bore pile & roller (SIO)", ["operator crane", "operator excavator"], { jam: 0.125, hari: 1 }],
    ["L14", "Pembantu operator", "OH", 125000, "Pembantu operator alat berat / helper mekanik", ["helper alat berat", "kenek operator"], { jam: 0.125, hari: 1 }],
    ["L15", "Mekanik alat", "OH", 170000, "Mekanik pemeliharaan peralatan konstruksi", ["teknisi alat"], { jam: 0.125, hari: 1 }],
    ["L16", "Juru ukur (Surveyor)", "OH", 195000, "Surveyor pengukuran topografi & stake-out gedung", ["surveyor", "juru ukur tanah"], { jam: 0.125, hari: 1 }],
    ["L17", "Pembantu juru ukur", "OH", 120000, "Asisten juru ukur pemegang rambu/prisma", ["asisten surveyor"], { jam: 0.125, hari: 1 }],
    ["L18", "Petugas K3 konstruksi", "OH", 175000, "Petugas Keselamatan Konstruksi harian lapangan", ["safety officer", "inspektor k3"], { jam: 0.125, hari: 1 }],
    ["L19", "Ahli Muda K3 konstruksi", "OB", 6500000, "Ahli Muda K3 Konstruksi bersertifikat BNSP/LPJK", ["ahli smkk", "koordinator k3"], { OH: 0.04 }],
    ["L20", "Tukang taman & lanskap", "OH", 135000, "Tukang penanaman pohon, rumput & tata hijau", ["tukang kebun", "tukang lanskap"], { jam: 0.125, hari: 1 }],
    ["L21", "Tukang waterproofing", "OH", 150000, "Aplikator waterproofing membrane bakar & coating", ["aplikator waterproofing"], { jam: 0.125, hari: 1 }],
    ["L22", "Teknisi proteksi kebakaran", "OH", 170000, "Teknisi instalasi hydrant, sprinkler & fire alarm", ["teknisi hydrant", "teknisi fire alarm"], { jam: 0.125, hari: 1 }],
    ["L23", "Teknisi tata udara (HVAC)", "OH", 165000, "Teknisi pemasangan & commissioning AC split/cassette", ["teknisi ac", "teknisi hvac"], { jam: 0.125, hari: 1 }],
    ["L24", "Sopir / pengemudi proyek", "OH", 140000, "Pengemudi kendaraan operasional & angkutan material", ["driver", "sopir dump truck"], { jam: 0.125, hari: 1 }],
  ]),
  ...mk("bahan", "M", [
    ["M01", "Semen Portland", "kg", 1500, "Semen Portland Tipe I / PCC SNI 2049", ["pc", "semen pc", "semen portland tipe 1"], { zak50: 50, zak40: 40, zak: 50, ton: 1000 }],
    ["M02", "Pasir beton", "m³", 320000, "Agregat halus beton kadar lumpur < 5% SNI", ["pasir cor", "agregat halus"], { kg: 0.000714 }],
    ["M03", "Kerikil / split 2–3 cm", "m³", 345000, "Agregat kasar batu pecah mesin 20–30 mm", ["batu pecah 2/3", "split cor", "koral beton"], { kg: 0.000667 }],
    ["M04", "Pasir pasang", "m³", 290000, "Pasir pasang pasangan bata & plesteran bersih", ["pasir plester", "pasir pasangan"]],
    ["M05", "Pasir urug", "m³", 215000, "Pasir urug bawah pondasi, lantai & paving", ["pasir alas"]],
    ["M06", "Beton ready mix fc' 25 MPa", "m³", 1050000, "Beton siap pakai mutu fc' 25 MPa (setara K-300) slump 12±2 cm", ["readymix k300", "beton k-300", "ready mix fc 25"]],
    ["M07", "Besi beton ulir BjTS 420", "kg", 12500, "Baja tulangan beton sirip/ulir BjTS 420B SNI 2052", ["besi ulir", "baja tulangan ulir", "deformed bar"], { ton: 1000 }],
    ["M08", "Kawat beton", "kg", 22000, "Kawat bendrat pengikat tulangan Ø 1 mm", ["kawat bendrat", "bendrat"], { rol20: 20 }],
    ["M09", "Multiplek 12 mm", "lbr", 185000, "Kayu lapis bekisting tebal 12 mm ukuran 122×244 cm", ["plywood 12mm", "triplek 12 mm"]],
    ["M10", "Kayu kaso 5/7", "m³", 3800000, "Kayu kelas III meranti/setara ukuran 5×7 cm bekisting", ["kaso 5/7", "kayu bekisting kelas iii"]],
    ["M11", "Paku 5–12 cm", "kg", 20000, "Paku kayu biasa campuran ukuran 5 cm s/d 12 cm", ["paku biasa", "paku kayu"]],
    ["M12", "Minyak bekisting", "L", 15000, "Pelumas cetakan beton (form oil / mould release)", ["oli bekisting", "form oil"]],
    ["M13", "Bata ringan AAC t=10 cm", "m³", 780000, "Bata ringan autoclaved aerated concrete 60×20×10 cm", ["hebel 10 cm", "bata ringan 10cm"], { bh: 0.012 }],
    ["M14", "Mortar perekat bata ringan", "kg", 2400, "Semen instan thinbed perekat bata ringan", ["thinbed", "lem hebel", "mu-380"], { zak40: 40 }],
    ["M15", "Mortar plester", "kg", 1900, "Semen instan plesteran dinding", ["mortar utama plester", "mu-100"], { zak40: 40 }],
    ["M16", "Mortar acian", "kg", 3200, "Semen instan acian halus interior/eksterior", ["acian instan", "mu-200"], { zak40: 40 }],
    ["M17", "Granit 60×60 polished", "m²", 185000, "Homogeneous tile / granit lantai 60×60 cm kilap KW1", ["ht 60x60 polished", "granit tile 60x60"], { dus1_44: 1.44 }],
    ["M18", "Keramik lantai 30×30 anti-slip", "m²", 85000, "Keramik lantai kamar mandi tekstur kasar 30×30 cm KW1", ["keramik km 30x30", "keramik unpolished 30x30"], { dus: 0.99 }],
    ["M19", "Keramik dinding 30×60", "m²", 115000, "Keramik dinding kamar mandi/dapur 30×60 cm rectified", ["keramik dinding toilet"], { dus: 1.08 }],
    ["M20", "Semen nat", "kg", 12000, "Pengisi nat keramik/granit tahan jamur", ["tile grout", "semen warna nat"]],
    ["M21", "Rangka hollow galvalum 40×40", "m'", 14500, "Besi hollow zincalume plafon 40×40×0,35 mm", ["hollow 4x4 galvalum"], { btg4m: 4 }],
    ["M22", "Gypsum board 9 mm", "lbr", 72000, "Papan gypsum standar tebal 9 mm ukuran 120×240 cm", ["papan gipsum 9mm"]],
    ["M23", "Compound gypsum", "kg", 9000, "Cornice adhesive / kompon sambungan plafon gypsum", ["kompon gipsum"], { zak20: 20 }],
    ["M24", "Cat tembok interior", "kg", 48000, "Cat tembok akrilik emulsi interior low-VOC standar", ["cat dalam", "emulsion paint interior"], { pail25: 25, galon5: 5 }],
    ["M25", "Cat tembok eksterior", "kg", 82000, "Cat tembok eksterior weathershield tahan cuaca & UV", ["cat luar weathershield"], { pail25: 25, galon5: 5 }],
    ["M26", "Plamir tembok", "kg", 18000, "Wall filler / plamir pendempul permukaan dinding dalam", ["wall putty"]],
    ["M27", "Cat dasar alkali sealer", "kg", 42000, "Alkali resisting primer sealer dinding baru", ["alkali primer", "undercoat tembok"]],
    ["M28", "Waterproofing membrane bakar 3 mm", "m²", 98000, "Torch-on bitumen membrane tebal 3 mm dak beton", ["membran bakar 3mm"]],
    ["M29", "Baja ringan kanal C75", "m'", 22000, "Profil kanal C75.0,75 G550 AZ100 SNI 8399", ["truss c75", "kanal c baja ringan"], { btg6m: 6 }],
    ["M30", "Reng baja ringan", "m'", 11000, "Profil reng asimetris R30.0,45 G550 AZ100", ["reng galvalum"], { btg6m: 6 }],
    ["M31", "Genteng metal pasir", "m²", 68000, "Penutup atap genteng metal berpasir t=0,35 mm", ["atap metal pasir"]],
    ["M32", "Pipa PVC AW 3/4\"", "m'", 9500, "Pipa PVC kelas AW tekanan kerja 10 kg/cm² Ø 3/4 inci", ["pipa air bersih 3/4"], { btg4m: 4 }],
    ["M33", "Pipa PVC D 4\"", "m'", 42000, "Pipa PVC kelas D air buangan/hujan Ø 4 inci", ["pipa pembuangan 4 inch"], { btg4m: 4 }],
    ["M34", "Kloset duduk + aksesoris", "unit", 2350000, "Kloset duduk porselen dual flush + jet shower + stop valve", ["closet duduk monoblok"]],
    ["M35", "Wastafel + kran", "unit", 950000, "Wastafel gantung/meja porselen + kran dingin + sifon + cermin", ["lavatory lengkap"]],
    ["M36", "Kabel NYM 3×2,5 mm²", "m'", 16500, "Kabel instalasi tembaga berisolasi PVC 3×2,5 mm² SNI/LMK", ["nym 3x2.5"], { rol50: 50, rol100: 100 }],
    ["M37", "Pipa conduit 20 mm", "m'", 6000, "Pipa pelindung kabel high impact PVC conduit Ø 20 mm", ["conduit 20mm"], { btg3m: 3 }],
    ["M38", "Lampu LED panel 18 W", "unit", 165000, "Armatur lampu downlight/panel LED 18 Watt daylight 6500K", ["downlight led 18w"]],
    ["M39", "Stop kontak / saklar", "unit", 38000, "Saklar seri/tunggal atau stop kontak arde tanam CP", ["saklar tanam", "stop kontak arde"]],
    ["M40", "Profil kusen aluminium 4\"", "m'", 135000, "Profil kusen aluminium ekstrusi 4 inci anodized/powder coating", ["kusen alexindo 4 inch"], { btg6m: 6 }],
    ["M41", "Kaca bening 6 mm", "m²", 175000, "Kaca lembaran float bening tebal 6 mm SNI", ["clear glass 6mm"]],
    ["M42", "Daun pintu engineering door", "unit", 1650000, "Daun pintu solid engineering core fin. HPL ukuran 90×210 cm", ["pintu hpl", "daun pintu kayu engineering"]],
    ["M43", "Paving block K-300 t=6 cm", "m²", 95000, "Bata beton terkunci mutu K-300 tebal 6 cm natural", ["conblock 6cm"]],
    ["M44", "Tanah urug", "m³", 165000, "Tanah urug pilihan bebas humus untuk peninggian peil", ["tanah timbunan pilihan"]],
    ["M45", "Seng gelombang BJLS 20", "lbr", 62000, "Seng gelombang galvanis BJLS 20 pagar proyek ukuran 80×180 cm", ["seng pagar proyek"]],
    ["M46", "Kayu dolken D 8–10 cm", "btg", 18000, "Kayu dolken galam/gelam Ø 8–10 cm panjang 4 m", ["kayu galam", "cerucuk dolken"]],
    ["M47", "Unit AC split 1 PK inverter", "unit", 4200000, "Unit AC wall mounted split inverter 9.000 BTU/h R32 hemat energi", ["ac 1 pk inverter"]],
    ["M48", "Pipa refrigerant + insulasi", "m'", 85000, "Pipa tembaga AC set 1/4\"+3/8\" ASTM B280 + armaflex", ["pipa ac tembaga"]],
    ["M49", "Aksesoris / fitting / sekrup", "set", 10000, "Material bantu sambungan, fitting, lem, sekrup & sealant", ["alat bantu pasang"]],
    ["M50", "Kran air 1/2\"", "unit", 65000, "Kran tembok kuningan lapis krom Ø 1/2 inci", ["faucet 1/2 inch"]],
    ["M51", "Floor drain stainless", "unit", 55000, "Saringan air lantai stainless steel SUS 304 anti-bau", ["saringan got km"]],
    ["M52", "Kunci tanam + engsel", "set", 385000, "Lever handle mortise lock cylinder + 3 bh engsel stainless 4\"", ["hardware pintu lengkap"]],
    // --- Perluasan Sumber Daya Konstruksi Nasional & Kota Metro Lampung (M53..M122) ---
    ["M53", "Batu belah / batu kali 15/20 cm", "m³", 285000, "Batu belah gunung keras hitam untuk pondasi & talud", ["batu kali", "batu gunung 15/20"]],
    ["M54", "Sirtu padat / agregat kelas B", "m³", 245000, "Pasir batu lapis pondasi bawah jalan & halaman", ["sirtu", "lpb kelas b"]],
    ["M55", "Agregat lapis pondasi kelas A", "m³", 335000, "Batu pecah bergradasi lapis pondasi atas jalan", ["lpa kelas a", "base course a"]],
    ["M56", "Beton ready mix fc' 10 MPa (B0/Lantai Kerja)", "m³", 865000, "Beton siap pakai mutu rendah lantai kerja & screed tebal", ["readymix b0", "beton k-125"]],
    ["M57", "Beton ready mix fc' 21,7 MPa (K-250)", "m³", 985000, "Beton siap pakai struktural mutu K-250 slump 12±2 cm", ["readymix k250", "beton fc 21.7"]],
    ["M58", "Beton ready mix fc' 30 MPa (K-350)", "m³", 1145000, "Beton siap pakai mutu tinggi K-350 bore pile, aula & jalan", ["readymix k350", "beton fc 30"]],
    ["M59", "Besi beton polos BjTP 280", "kg", 11900, "Baja tulangan beton polos BjTP 280 sengkang/begel SNI 2052", ["besi polos"], { ton: 1000 }],
    ["M60", "Wiremesh baja las M8", "kg", 14200, "Jaringan kawat baja las M8 ukuran lembar 2,1×5,4 m (61,3 kg/lbr)", ["wiremesh m8"], { lbr: 61.3 }],
    ["M61", "Multiplek phenolic film 12 mm", "lbr", 265000, "Phenolic film-faced plywood bekisting beton ekspose/berulang", ["phenolic 12mm", "tegofilm"]],
    ["M62", "Kayu balok meranti 8/12", "m³", 4650000, "Kayu balok penyangga perancah & kusen kayu", ["balok kayu 8/12"]],
    ["M63", "Baja profil WF / IWF SS400", "kg", 16800, "Baja profil Wide Flange JIS G3101 SS400 / Bj 37 kuda-kuda & kolom", ["besi wf", "baja iwf"], { ton: 1000 }],
    ["M64", "Baja profil kanal CNP / Lipped Channel", "kg", 16200, "Profil gording baja CNP 125/150 SS400", ["gording cnp", "besi cnp"]],
    ["M65", "Pelat baja sambung & stiffener", "kg", 16500, "Pelat baja hitam SS400 tebal 8–16 mm end-plate & gusset", ["plat simpul", "base plate baja"]],
    ["M66", "Baut mutu tinggi HTB A325 + mur ring", "bh", 14500, "High Tension Bolt ASTM A325 M16/M20 lengkap mur & washer", ["baut htb", "baut struktur baja"]],
    ["M67", "Angkur baut baja M22 L=60 cm", "bh", 68000, "Anchor bolt baja ulir M22 lengkap double nut & washer", ["angkur m22", "anchor bolt"]],
    ["M68", "Kawat las listrik E7016/E6013", "kg", 36000, "Elektroda las busur listrik konstruksi baja struktural", ["elektroda las", "kawat las"]],
    ["M69", "Cat dasar besi zinc chromate", "kg", 54000, "Primer anti-karat struktur baja zinc chromate alkyd", ["meni besi", "cat anti karat"]],
    ["M70", "Cat finish besi synthetic enamel", "kg", 68000, "Cat akhir permukaan baja & pagar besi gloss/semi-gloss", ["cat minyak besi"]],
    ["M71", "Bata merah press bakar", "bh", 950, "Bata merah pejal tanah liat bakar lokal Lampung ukuran 20×10×5 cm", ["batu bata merah"]],
    ["M72", "Granit 60×60 unpolished / matte", "m²", 192000, "Homogeneous tile 60×60 cm permukaan anti-slip koridor/selasar", ["granit matte 60x60", "ht unpolished"]],
    ["M73", "Keramik lantai 40×40", "m²", 78000, "Keramik lantai ruang utilitas/gudang/kamar asrama ekonomis KW1", ["keramik 40x40 putih/motif"]],
    ["M74", "Step nosing granit 10×60", "bh", 28000, "Granit alur anti-licin hidung anak tangga 10×60 cm", ["stepnosing tangga"]],
    ["M75", "Kalsiboard / papan silikat 6 mm", "lbr", 92000, "Papan kalsium silikat bebas asbes tahan lembab KM & tritisan", ["calsiboard 6mm", "grc board 6mm"]],
    ["M76", "Panel plafon akustik 60×120 cm", "lbr", 86000, "Acoustic mineral fiber tile 15 mm NRC≥0.55 aula & ruang rapat", ["gypsum akustik", "armstrong tile"]],
    ["M77", "Rangka main tee & cross tee akustik", "m'", 16500, "Sistem rangka exposed grid T-bar galvanis putih", ["rangka t-bar akustik"]],
    ["M78", "Plafon PVC 8 mm motif kayu", "m²", 96000, "Lembaran plafon PVC tahan rayap & lembab selasar/tritisan", ["pvc ceiling"]],
    ["M79", "Panel Aluminium Composite (ACP) 4 mm PVDF", "m²", 295000, "Lembaran ACP tebal 4 mm coating PVDF 0.30 eksterior fasad", ["acp pvdf eksterior", "seven/alucopan"]],
    ["M80", "Rangka hollow besi galvanis 40×40×1,2 mm", "m'", 28500, "Besi hollow galvanis rangka ACP, pagar & railing tangga", ["hollow galvanis 4x4 tebal"]],
    ["M81", "Pipa stainless steel SUS 304 Ø 2\"", "m'", 118000, "Handrail tangga & ramp disabilitas stainless hairline", ["handrail stainless"]],
    ["M82", "Kaca tempered 10 mm", "m²", 465000, "Kaca pengaman tempered bening tebal 10 mm pintu utama & lobi", ["tempered glass 10mm"]],
    ["M83", "Kaca stopsol / reflektif 8 mm", "m²", 310000, "Kaca penolak panas fasad gedung administrasi tebal 8 mm", ["kaca rayban/stopsol 8mm"]],
    ["M84", "Pintu besi tahan api (Fire Door) + panic bar", "unit", 6850000, "Pintu darurat baja fire-rated 2 jam ukuran 100×215 cm lengkap panic exit", ["pintu darurat aula", "steel fire door"]],
    ["M85", "Pintu UPVC kamar mandi lengkap", "unit", 1350000, "Set kusen + daun pintu UPVC tahan air ukuran 80×210 cm + handle", ["pintu upvc toilet"]],
    ["M86", "Floor hinge + patch fitting set", "set", 1950000, "Engsel tanam lantai pintu kaca tempered Dorma/setara", ["engsel lantai pintu kaca"]],
    ["M87", "Atap spandek zincalume t=0,45 mm", "m²", 89000, "Penutup atap gelombang galvalum AZ150 tebal 0,45 mm bentang aula", ["atap galvalum 0.45", "zincalume spandek"]],
    ["M88", "Insulasi atap aluminium foil + glasswool", "m²", 42000, "Peredam panas & suara atap aula bubble/glasswool + wiremesh", ["peredam panas atap"]],
    ["M89", "Nok / bubungan & flashing zincalume", "m'", 54000, "Penutup bubungan atap & flashing dinding galvalum t=0,45 mm", ["nok atap metal"]],
    ["M90", "Waterproofing coating acrylic 2 komponen", "kg", 46000, "Pelapis kedap air semen-polimer lantai kamar mandi & talang", ["sika top 107", "waterproofing toilet"]],
    ["M91", "Pipa PVC AW 1/2\"", "m'", 6800, "Pipa distribusi air bersih cabang sanitair Ø 1/2 inci", ["pvc aw 1/2"]],
    ["M92", "Pipa PVC AW 1\"", "m'", 14500, "Pipa distribusi utama air bersih gedung Ø 1 inci", ["pvc aw 1 inch"]],
    ["M93", "Pipa PVC AW 2\"", "m'", 36000, "Pipa header & riser air bersih kawasan Ø 2 inci", ["pvc aw 2 inch"]],
    ["M94", "Pipa PVC D 3\"", "m'", 29500, "Pipa air bekas wastafel & floor drain Ø 3 inci", ["pvc d 3 inch"]],
    ["M95", "Pipa PPR PN-10 Ø 32 mm", "m'", 34000, "Pipa Polypropylene Random higienis distribusi air bersih asrama", ["pipa ppr 1 inch"]],
    ["M96", "Kloset jongkok porselen", "unit", 485000, "Kloset jongkok keramik porselen putih standar asrama", ["closet jongkok"]],
    ["M97", "Urinoir porselen + flush valve", "unit", 1950000, "Urinoir dinding keramik lengkap kran tekan & sekat", ["urinal lengkap"]],
    ["M98", "Tangki air FRP / Stainless 5.000 L", "unit", 14800000, "Roof tank penampung air bersih kapasitas 5 m³ lengkap pelampung", ["toren 5000 liter"]],
    ["M99", "IPAL Biofilter aerob-anaerob 15 m³", "unit", 48500000, "Instalasi Pengolahan Air Limbah komunal asrama baku mutu LHK", ["bioseptictank komunal 15m3"]],
    ["M100", "Kabel feeder NYY 4×16 mm²", "m'", 198000, "Kabel tenaga bawah tanah/tray tembaga NYY 4×16 mm²", ["nyy 4x16"]],
    ["M101", "Kabel feeder NYFGbY 4×35 mm²", "m'", 415000, "Kabel tanah berperisai baja utama antar gedung 4×35 mm²", ["kabel tanah 4x35"]],
    ["M102", "Kabel NYM 2×1,5 mm²", "m'", 10500, "Kabel instalasi penerangan & saklar 2×1,5 mm² SNI", ["nym 2x1.5"]],
    ["M103", "Kabel tahan api FRC 2×1,5 mm²", "m'", 28000, "Fire Resistant Cable instalasi detektor & sirine fire alarm", ["kabel fire alarm frc"]],
    ["M104", "Lampu LED batten / TL 2×18 W", "unit", 215000, "Armatur lampu LED louvre/balk 36W ruang kelas & administrasi", ["lampu rmi 2x18w led"]],
    ["M105", "Lampu Highbay LED Industrial 150 W", "unit", 1450000, "Lampu gantung bentang tinggi aula serbaguna IP65 150 Watt", ["highbay aula 150w"]],
    ["M106", "Lampu PJU LED 60 W + tiang oktagonal 7 m", "unit", 6450000, "Lampu penerangan jalan kawasan sekolah lengkap tiang galvanis & angkur", ["pju kawasan 7m"]],
    ["M107", "Unit AC Cassette 4 PK Inverter", "unit", 18500000, "Unit AC ceiling cassette 36.000 BTU/h ruang rapat utama & aula", ["ac cassette 4pk"]],
    ["M108", "Pipa baja hitam Black Steel Sch.40 Ø 4\"", "m'", 245000, "Pipa jaringan utama pemadam kebakaran hydrant ASTM A53 Sch.40", ["pipa hydrant 4 inch"]],
    ["M109", "Pipa baja hitam Black Steel Sch.40 Ø 2,5\"", "m'", 148000, "Pipa cabang tegak hydrant gedung Sch.40 Ø 2,5 inci", ["pipa hydrant 2.5 inch"]],
    ["M110", "Box Hydrant Indoor Tipe B lengkap", "unit", 4650000, "Indoor hydrant box plat 1,2 mm + fire hose 1,5\"×30m + nozzle + valve", ["ihb lengkap"]],
    ["M111", "Hydrant Pillar Two-Way + Box Outdoor", "unit", 7250000, "Pilar hidran halaman 2 keluaran Machino 2,5\" + outdoor hose box", ["pilar hidran halaman"]],
    ["M112", "Detektor asap/panas (Smoke/Heat Detector)", "unit", 385000, "Photoelectric smoke detector / rate-of-rise heat detector addressable", ["smoke detector"]],
    ["M113", "APAR Dry Chemical Powder 6 kg", "unit", 780000, "Alat Pemadam Api Ringan serbuk kimia ABC 6 kg bersertifikat Damkar", ["apar 6 kg"]],
    ["M114", "Paving block K-350 t=8 cm", "m²", 122000, "Paving block mutu tinggi K-350 tebal 8 cm jalan lingkungan & bus", ["paving jalan 8cm"]],
    ["M115", "Kanstin beton pracetak 15×25×40 cm", "bh", 42000, "Kanstin pembatas jalan & trotoar beton pracetak K-300", ["kerb beton"]],
    ["M116", "Saluran pracetak U-Ditch 40×60×120 cm", "bh", 565000, "Beton pracetak saluran drainase K-350 ukuran 400×600×1200 mm", ["uditch 40x60"]],
    ["M117", "Tutup Cover U-Ditch 40 cm Heavy Duty", "bh", 235000, "Tutup saluran beton pracetak K-350 tahan beban kendaraan", ["cover uditch 40"]],
    ["M118", "Buis beton bertulang Ø 80 cm L=50 cm", "bh", 265000, "Cincin sumur resapan air hujan beton pracetak Ø 80 cm", ["gorong-gorong d80", "cincin sumur resapan"]],
    ["M119", "Pagar BRC Hot Dip Galvanis t=190 cm", "lbr", 520000, "Panel pagar BRC Ø 6 mm lebar 240 cm tinggi 190 cm + tiang & klem", ["panel brc 190"]],
    ["M120", "Rumput gajah mini (Axonopus)", "m²", 28000, "Lempengan rumput gajah mini hijau segar penutup taman", ["rumput taman"]],
    ["M121", "Pohon peneduh Ketapang Kencana / Tabebuya t=2,5 m", "btg", 325000, "Bibit pohon peneduh kawasan tinggi ≥2,5 m Ø batang ≥5 cm", ["pohon ketapang kencana", "pohon tabebuya"]],
    ["M122", "Tanah subur (Topsoil) + pupuk kandang", "m³", 210000, "Media tanam campuran tanah pucuk subur & kompos matang", ["tanah taman", "media tanam"]],
  ]),
  ...mk("alat", "E", [
    ["E01", "Concrete pump", "jam", 550000, "Pompa beton long-boom / standar pengecoran gedung bertingkat", ["pompa beton"]],
    ["E02", "Concrete vibrator", "jam", 45000, "Jarum penggetar pemadat pengecoran beton", ["vibrator beton"]],
    ["E03", "Stamper", "jam", 60000, "Tamping rammer / plate compactor pemadat urugan tanah & paving", ["stamper kuda", "stamper kodok"]],
    ["E05", "Dump truck 5 m³", "jam", 320000, "Truk jungkit kapasitas 5–6 m³ pengangkut tanah galian", ["truk tanah"]],
    ["E06", "Scaffolding (sewa)", "set-hr", 3500, "Sewa perancah pipa baja main frame + cross brace + joint pin", ["perancah besi"]],
    ["E07", "Bar cutter & bender", "jam", 55000, "Mesin potong & tekuk tulangan baja elektrik", ["alat potong tekuk besi"]],
    ["E08", "Molen 0,35 m³", "jam", 70000, "Concrete mixer kapasitas aduk 0,35 m³", ["mesin molen beton"]],
    ["E09", "Excavator 0,8 m³", "jam", 525000, "Hydraulic excavator bucket 0,8 m³ galian tanah & saluran", ["beko", "excavator pc200"]],
    ["E10", "Vibratory roller 8 ton", "jam", 460000, "Mesin gilas getar pemadatan badan jalan & lapangan kawasan", ["vibro roller"]],
    ["E11", "Mesin bor tiang (Mini Crane Bore Pile)", "jam", 485000, "Mesin bor pondasi tiang bor Ø 30–60 cm lengkap pipa tremie", ["rig bore pile"]],
    ["E12", "Mobile crane 15 ton", "jam", 650000, "Crane angkat ereksi kuda-kuda baja WF & material berat", ["crane 15t"]],
    ["E13", "Mesin las listrik 250 A", "jam", 48000, "Trafo/inverter las listrik sambungan baja & pipa hydrant", ["welding machine"]],
    ["E14", "Theodolite / Total Station", "hari", 275000, "Alat ukur optik/elektronik stake-out as bangunan & elevasi", ["total station"]],
    ["E15", "Genset kerja proyek 25 kVA", "jam", 95000, "Generator set catu daya peralatan las & kerja lapangan", ["genset lapangan"]],
    ["E16", "Water tanker 4.000 L", "jam", 240000, "Truk tangki penyiram pemadatan jalan & perawatan tanaman", ["mobil tangki air"]],
  ]),
  ...mk("alat", "T", [
    ["T01", "Sumber daya uji T01 (data pengujian)", "unit", 1000000, "Sumber daya sintetis khusus pengujian regresi otomatis", ["test resource t01"]],
  ]),
];

export const RES_MAP = new Map(RESOURCES.map((r) => [r.id, r]));

// Pembuat AHSP terstruktur dengan ID unik permanen, divisi, spesifikasi, dan acuan referensi.
let ahspSeq = 0;
const A = (
  code: string,
  name: string,
  unit: string,
  c: string,
  division = "Umum & Gedung",
  spec?: string,
  sourceRef = EMBEDDED_AHSP_SOURCE_REF,
): Ahsp => ({
  uid: `AHSP-UID-${String(++ahspSeq).padStart(4, "0")}-${code.replace(/[^A-Za-z0-9]/g, "_")}`,
  code,
  name,
  spec: spec ?? `${name} (${unit})`,
  division,
  unit,
  sourceRef,
  version: EMBEDDED_DB_VERSION,
  verifiedStatus: code === "TST.01" ? "simulasi-demo" : "referensi-standar",
  comps: c.split(",").map((s) => {
    const [id, k] = s.trim().split(/\s+/);
    return [id, Number(k)] as [string, number];
  }),
});

export const AHSP_LIST: Ahsp[] = [
  // ==================== 49 KODE LAMA (DIPERTAHANKAN 100% UNTUK KOMPATIBILITAS PROYEK & TES) ====================
  A("T.01", "Pembersihan lapangan dan perataan", "m²", "L01 0.05, L07 0.005", "Persiapan & Tanah"),
  A("T.02", "Pengukuran dan pemasangan bouwplank", "m'", "L03 0.1, L01 0.1, L06 0.01, L07 0.005, M10 0.012, M11 0.02", "Persiapan & Tanah"),
  A("T.03", "Pagar sementara seng gelombang t=2 m", "m'", "L03 0.2, L01 0.4, L06 0.02, L07 0.02, M46 1.25, M45 1.2, M10 0.01, M11 0.06", "Persiapan & Tanah"),
  A("T.04", "Galian tanah biasa kedalaman ≤ 1 m", "m³", "L01 0.75, L07 0.025", "Pekerjaan Tanah"),
  A("T.05", "Galian tanah biasa kedalaman 1–2 m", "m³", "L01 0.9, L07 0.045", "Pekerjaan Tanah"),
  A("T.06", "Urugan tanah kembali", "m³", "L01 0.5, L07 0.05", "Pekerjaan Tanah"),
  A("T.07", "Urugan pasir", "m³", "M05 1.2, L01 0.3, L07 0.01", "Pekerjaan Tanah"),
  A("T.08", "Urugan tanah + pemadatan per 20 cm", "m³", "M44 1.2, L01 0.3, L07 0.01, E03 0.05", "Pekerjaan Tanah"),
  A("T.09", "Pembuangan tanah sisa (≤ 5 km)", "m³", "L01 0.2, L07 0.01, E05 0.08", "Pekerjaan Tanah"),
  A("B.01", "Lantai kerja beton fc' 7,4 MPa", "m³", "M01 230, M02 0.56, M03 0.73, L01 1.2, L02 0.2, L06 0.02, L07 0.06, E08 0.25", "Struktur Beton"),
  A("B.02", "Beton ready mix fc' 25 MPa (K-300)", "m³", "M06 1.02, L01 1, L02 0.25, L06 0.025, L07 0.1, E01 0.12, E02 0.4", "Struktur Beton"),
  A("B.03", "Pembesian besi beton ulir", "kg", "M07 1.05, M08 0.015, L01 0.007, L04 0.007, L06 0.0007, L07 0.0004, E07 0.002", "Pembesian"),
  A("B.04", "Bekisting pondasi dan sloof", "m²", "M09 0.2, M10 0.012, M11 0.3, M12 0.1, L01 0.52, L03 0.26, L06 0.026, L07 0.026", "Bekisting"),
  A("B.05", "Bekisting kolom (2× pakai)", "m²", "M09 0.35, M10 0.015, M11 0.4, M12 0.2, L01 0.66, L03 0.33, L06 0.033, L07 0.033, E06 1.5", "Bekisting"),
  A("B.06", "Bekisting balok (2× pakai)", "m²", "M09 0.35, M10 0.018, M11 0.4, M12 0.2, L01 0.66, L03 0.33, L06 0.033, L07 0.033, E06 2", "Bekisting"),
  A("B.07", "Bekisting pelat lantai (2× pakai)", "m²", "M09 0.35, M10 0.015, M11 0.4, M12 0.2, L01 0.66, L03 0.33, L06 0.033, L07 0.033, E06 2.5", "Bekisting"),
  A("D.01", "Pasangan dinding bata ringan t=10 cm", "m²", "M13 0.105, M14 3.5, L01 0.3, L02 0.1, L06 0.01, L07 0.015", "Pasangan & Plesteran"),
  A("D.02", "Plesteran mortar t=15 mm", "m²", "M15 22, L01 0.3, L02 0.15, L06 0.015, L07 0.015", "Pasangan & Plesteran"),
  A("D.03", "Acian dinding", "m²", "M16 3, L01 0.2, L02 0.1, L06 0.01, L07 0.01", "Pasangan & Plesteran"),
  A("F.01", "Pasangan lantai granit 60×60", "m²", "M17 1.05, M01 10, M04 0.045, M20 0.15, L01 0.35, L02 0.35, L06 0.035, L07 0.035", "Finishing Lantai & Dinding"),
  A("F.02", "Pasangan lantai keramik 30×30", "m²", "M18 1.05, M01 10, M04 0.045, M20 0.3, L01 0.35, L02 0.35, L06 0.035, L07 0.035", "Finishing Lantai & Dinding"),
  A("F.03", "Pasangan dinding keramik 30×60", "m²", "M19 1.05, M01 9.3, M04 0.018, M20 0.2, L01 0.45, L02 0.45, L06 0.045, L07 0.045", "Finishing Lantai & Dinding"),
  A("F.04", "Pasangan plint granit 10×60", "m'", "M17 0.11, M01 1.14, M04 0.003, L01 0.09, L02 0.09, L06 0.009, L07 0.009", "Finishing Lantai & Dinding"),
  A("F.05", "Screed lantai t=3 cm", "m²", "M01 9, M04 0.03, L01 0.2, L02 0.1, L06 0.01, L07 0.01", "Finishing Lantai & Dinding"),
  A("P.01", "Plafon gypsum 9 mm rangka hollow", "m²", "M21 4.2, M22 0.37, M23 0.3, M49 0.5, L01 0.1, L03 0.15, L06 0.015, L07 0.005", "Plafon"),
  A("P.02", "List plafon gypsum", "m'", "M23 0.1, M49 1.2, L03 0.05, L01 0.05, L07 0.003", "Plafon"),
  A("C.01", "Pengecatan dinding interior (plamir, sealer, 2× cat)", "m²", "M26 0.1, M27 0.1, M24 0.26, L01 0.02, L05 0.063, L06 0.0063, L07 0.003", "Pengecatan"),
  A("C.02", "Pengecatan dinding eksterior (sealer, 2× cat)", "m²", "M27 0.12, M25 0.3, L01 0.028, L05 0.07, L06 0.007, L07 0.003, E06 0.5", "Pengecatan"),
  A("C.03", "Pengecatan plafon", "m²", "M26 0.1, M24 0.26, L01 0.025, L05 0.07, L06 0.007, L07 0.003", "Pengecatan"),
  A("A.01", "Waterproofing membrane bakar", "m²", "M28 1.15, L01 0.1, L02 0.1, L07 0.01", "Atap & Waterproofing"),
  A("A.02", "Rangka atap baja ringan", "m²", "M29 4.5, M30 5.2, M49 1.5, L01 0.25, L03 0.25, L06 0.025, L07 0.0125", "Atap & Waterproofing"),
  A("A.03", "Penutup atap genteng metal pasir", "m²", "M31 1.1, M49 0.6, L01 0.1, L03 0.1, L07 0.005", "Atap & Waterproofing"),
  A("K.01", "Kusen aluminium 4\"", "m'", "M40 1.1, M49 1.2, L10 0.043, L01 0.043, L06 0.0043, L07 0.002", "Pintu, Jendela & Kaca"),
  A("K.02", "Pemasangan kaca bening 6 mm", "m²", "M41 1.1, M49 1, L10 0.15, L01 0.015, L07 0.001", "Pintu, Jendela & Kaca"),
  A("K.03", "Daun pintu engineering + kunci", "unit", "M42 1, M52 1, L03 1, L01 0.5, L06 0.1, L07 0.025", "Pintu, Jendela & Kaca"),
  A("M.01", "Instalasi pipa PVC 3/4\"", "m'", "M32 1.2, M49 0.35, L09 0.054, L01 0.036, L06 0.0054, L07 0.0018", "Plambing & Sanitair"),
  A("M.02", "Instalasi pipa PVC 4\"", "m'", "M33 1.2, M49 1.4, L09 0.135, L01 0.081, L06 0.0135, L07 0.004", "Plambing & Sanitair"),
  A("M.03", "Pemasangan kloset duduk", "unit", "M34 1, M49 5, L09 1.5, L01 1, L06 0.15, L07 0.16", "Plambing & Sanitair"),
  A("M.04", "Pemasangan wastafel", "unit", "M35 1, M49 4, L09 1.2, L01 0.6, L06 0.12, L07 0.1", "Plambing & Sanitair"),
  A("M.05", "Pemasangan kran air 1/2\"", "unit", "M50 1, L09 0.1, L01 0.01", "Plambing & Sanitair"),
  A("M.06", "Pemasangan floor drain", "unit", "M51 1, L09 0.1, L01 0.01", "Plambing & Sanitair"),
  A("E.01", "Instalasi titik lampu", "ttk", "M36 12, M37 8, M49 2.5, L08 0.5, L01 0.3, L06 0.05, L07 0.015", "Elektrikal"),
  A("E.02", "Instalasi titik stop kontak", "ttk", "M36 10, M37 7, M39 1, M49 2, L08 0.5, L01 0.3, L06 0.05, L07 0.015", "Elektrikal"),
  A("E.03", "Pemasangan lampu LED panel 18 W", "unit", "M38 1, L08 0.1, L01 0.05", "Elektrikal"),
  A("E.04", "Pemasangan saklar", "unit", "M39 1, L08 0.08", "Elektrikal"),
  A("H.01", "Pemasangan AC split 1 PK", "unit", "M47 1, M49 25, L08 1, L01 1, L06 0.1, L07 0.05", "Mekanikal & HVAC"),
  A("H.02", "Instalasi pipa refrigerant", "m'", "M48 1.05, L09 0.1, L01 0.1, L07 0.005", "Mekanikal & HVAC"),
  A("L.01", "Pasangan paving block t=6 cm", "m²", "M43 1.01, M05 0.06, L01 0.25, L02 0.25, L06 0.025, L07 0.0125, E03 0.02", "Infrastruktur Kawasan"),
  A("TST.01", "AHSP Uji Regresi (1 × sumber daya uji T01 — untuk pengujian, bukan harga pasar)", "unit", "T01 1", "Pengujian"),

  // ==================== PUSTAKA AHSP TERTANAM LENGKAP KONSTRUKSI INDONESIA (A.2.2 s/d SMKK & LANSKAP) ====================
  // --- Divisi 1: Persiapan, Pengukuran & Direksi Keet ---
  A("A.2.2.1.4", "Pengukuran kembali & pematokan topografi kawasan (Total Station)", "m²", "L16 0.004, L17 0.008, L07 0.001, E14 0.002, M10 0.0008, M11 0.005", "Persiapan & Tanah", "Pengukuran topografi & stake-out digital"),
  A("A.2.2.1.5", "Pembuatan kantor sementara / direksi keet lantai plesteran", "m²", "L03 1.2, L02 0.8, L01 1.8, L06 0.2, L07 0.08, M10 0.18, M09 0.85, M45 1.4, M01 28, M04 0.12, M11 0.45, M41 0.15", "Persiapan & Tanah"),
  A("A.2.2.1.6", "Pembuatan gudang semen, material & peralatan proyek", "m²", "L03 1.0, L01 1.5, L06 0.1, L07 0.05, M46 1.7, M10 0.14, M45 1.5, M09 0.5, M01 18, M04 0.08, M11 0.35", "Persiapan & Tanah"),
  A("A.2.2.1.7", "Pembuatan bedeng pekerja & fasilitas sanitasi sementara", "m²", "L03 0.9, L01 1.4, L06 0.09, L07 0.05, M46 1.5, M10 0.12, M45 1.45, M09 0.6, M11 0.3", "Persiapan & Tanah"),
  A("A.2.2.1.9", "Pembersihan akhir lapangan & perapihan pasca-konstruksi", "m²", "L01 0.06, L07 0.006, E05 0.005", "Persiapan & Tanah"),
  A("A.2.2.1.12", "Pagar pengaman proyek rangka hollow + spandek t=2,4 m", "m'", "L11 0.15, L01 0.35, L06 0.02, L07 0.015, M80 2.6, M87 2.4, M01 12, M02 0.03, M03 0.04, E13 0.1", "Persiapan & Tanah"),

  // --- Divisi 2: Pekerjaan Tanah & Pematangan Lahan ---
  A("A.2.3.1.1", "Galian tanah biasa kedalaman ≤ 1 m (manual)", "m³", "L01 0.75, L07 0.025", "Pekerjaan Tanah", "Galian manual tanah biasa d ≤ 1,0 m"),
  A("A.2.3.1.2", "Galian tanah biasa kedalaman > 1 m s/d 2 m (manual)", "m³", "L01 0.90, L07 0.045", "Pekerjaan Tanah", "Galian manual tanah biasa 1,0 < d ≤ 2,0 m"),
  A("A.2.3.1.3", "Galian tanah biasa kedalaman > 2 m s/d 3 m (manual)", "m³", "L01 1.05, L07 0.067", "Pekerjaan Tanah", "Galian manual tanah biasa 2,0 < d ≤ 3,0 m"),
  A("A.2.3.1.4", "Galian tanah keras kedalaman ≤ 1 m", "m³", "L01 1.00, L07 0.032", "Pekerjaan Tanah", "Galian tanah keras/cadas lunak d ≤ 1,0 m"),
  A("A.2.3.1.8", "Galian tanah mekanis dengan Excavator + muat ke Dump Truck", "m³", "L01 0.08, L13 0.025, L14 0.025, L07 0.008, E09 0.038, E05 0.085", "Pekerjaan Tanah", "Galian mekanis alat berat Excavator 0,8 m³"),
  A("A.2.3.1.9", "Urugan kembali tanah galian dipadatkan", "m³", "L01 0.50, L07 0.050, E03 0.025", "Pekerjaan Tanah"),
  A("A.2.3.1.11", "Urugan pasir bawah pondasi/lantai dipadatkan air", "m³", "M05 1.20, L01 0.30, L07 0.010", "Pekerjaan Tanah"),
  A("A.2.3.1.14", "Urugan sirtu padat untuk peninggian halaman & jalan", "m³", "M54 1.20, L01 0.25, L07 0.025, E10 0.018, E16 0.015", "Pekerjaan Tanah"),
  A("A.2.3.1.15", "Lapis pondasi agregat kelas A dipadatkan mekanis (CBR ≥ 90%)", "m³", "M55 1.22, L01 0.18, L13 0.02, L07 0.018, E10 0.032, E16 0.022", "Pekerjaan Tanah"),
  A("A.2.3.1.16", "Pemadatan tanah badan jalan per 20 cm dengan Vibratory Roller", "m³", "L01 0.08, L13 0.015, L07 0.008, E10 0.025, E16 0.012", "Pekerjaan Tanah"),

  // --- Divisi 3: Pekerjaan Pondasi Dangkal & Dalam ---
  A("A.3.2.1.1", "Pasangan pondasi batu belah campuran 1SP : 3PP", "m³", "M53 1.20, M01 202, M04 0.485, L01 1.50, L02 0.75, L06 0.075, L07 0.075", "Pondasi", "Pondasi batu belah 1SP:3PP kedap air"),
  A("A.3.2.1.2", "Pasangan pondasi batu belah campuran 1SP : 4PP", "m³", "M53 1.20, M01 163, M04 0.520, L01 1.50, L02 0.75, L06 0.075, L07 0.075", "Pondasi", "Pondasi batu belah 1SP:4PP standar"),
  A("A.3.2.1.3", "Pasangan pondasi batu belah campuran 1SP : 5PP", "m³", "M53 1.20, M01 136, M04 0.544, L01 1.50, L02 0.75, L06 0.075, L07 0.075", "Pondasi", "Pondasi batu belah 1SP:5PP saluran/pagar"),
  A("A.3.2.1.9", "Pasangan batu kosong (aanstamping) bawah pondasi", "m³", "M53 1.20, M05 0.432, L01 0.78, L02 0.39, L06 0.039, L07 0.039", "Pondasi"),
  A("A.3.2.2.1", "Pengeboran tiang bor (Bore Pile) Ø 30 cm tanah lempung/pasir", "m'", "L13 0.18, L14 0.36, L01 0.45, L07 0.045, E11 0.22, E05 0.04", "Pondasi", "Bore pile mini crane Ø 300 mm"),
  A("A.3.2.2.2", "Pengeboran tiang bor (Bore Pile) Ø 40 cm struktur gedung/aula", "m'", "L13 0.24, L14 0.48, L01 0.60, L07 0.060, E11 0.30, E05 0.06", "Pondasi", "Bore pile mini crane Ø 400 mm"),
  A("A.3.2.2.5", "Beton cor tiang bor (Bore Pile) ready mix fc' 25 MPa pipa tremie", "m³", "M06 1.08, L01 1.15, L02 0.25, L06 0.025, L07 0.08, E01 0.14, E02 0.35", "Pondasi"),
  A("A.3.2.2.8", "Cerucuk kayu dolken Ø 8–10 cm panjang 4 m tanah lunak", "btg", "M46 1.05, L01 0.12, L03 0.04, L07 0.008", "Pondasi"),

  // --- Divisi 4: Beton Bertulang, Pembesian & Bekisting (Termasuk Varian Spesifikasi Kode Serupa) ---
  A("A.4.1.1.1", "Membuat beton tumbuk / lantai kerja fc' 7,4 MPa (K-100) site-mix", "m³", "M01 247, M02 0.621, M03 0.74, L01 1.65, L02 0.275, L06 0.028, L07 0.083, E08 0.25", "Struktur Beton", "Beton site-mix K-100 molen"),
  A("A.4.1.1.1R", "Beton lantai kerja ready mix fc' 10 MPa (B0)", "m³", "M56 1.02, L01 0.85, L02 0.18, L06 0.018, L07 0.05, E02 0.2", "Struktur Beton", "Beton ready-mix B0 / fc' 10 MPa"),
  A("A.4.1.1.7a", "Beton struktural fc' 21,7 MPa (K-250) site-mix molen", "m³", "M01 384, M02 0.494, M03 0.77, L01 1.65, L02 0.275, L06 0.028, L07 0.083, E08 0.30, E02 0.35", "Struktur Beton", "Beton K-250 aduk lapangan (site-mix)"),
  A("A.4.1.1.7b", "Beton struktural fc' 21,7 MPa (K-250) ready mix + concrete pump", "m³", "M57 1.02, L01 0.95, L02 0.22, L06 0.022, L07 0.08, E01 0.12, E02 0.35", "Struktur Beton", "Beton K-250 siap pakai (ready-mix + pompa)"),
  A("A.4.1.1.9", "Beton struktural fc' 25 MPa (K-300) ready mix + concrete pump", "m³", "M06 1.02, L01 1.00, L02 0.25, L06 0.025, L07 0.10, E01 0.12, E02 0.40", "Struktur Beton", "Beton K-300 siap pakai struktural utama"),
  A("A.4.1.1.11", "Beton mutu tinggi fc' 30 MPa (K-350) ready mix + concrete pump", "m³", "M58 1.02, L01 1.05, L02 0.25, L06 0.025, L07 0.10, E01 0.14, E02 0.45", "Struktur Beton", "Beton K-350 siap pakai struktur bentang lebar & rigid"),
  A("A.4.1.1.17a", "Pembesian baja tulangan polos BjTP 280", "kg", "M59 1.05, M08 0.015, L01 0.007, L04 0.007, L06 0.0007, L07 0.0004, E07 0.002", "Pembesian", "Tulangan polos sengkang/pelat praktis BjTP 280"),
  A("A.4.1.1.17b", "Pembesian baja tulangan sirip/ulir BjTS 420B", "kg", "M07 1.05, M08 0.015, L01 0.007, L04 0.007, L06 0.0007, L07 0.0004, E07 0.002", "Pembesian", "Tulangan utama ulir struktural BjTS 420B"),
  A("A.4.1.1.18", "Pemasangan jaring kawat baja las (Wiremesh M8)", "kg", "M60 1.03, M08 0.005, L01 0.0025, L04 0.0025, L06 0.00025, L07 0.0001", "Pembesian"),
  A("A.4.1.1.20", "Bekisting pondasi telapak & pedestal (2× pakai)", "m²", "M09 0.20, M10 0.014, M11 0.30, M12 0.10, L01 0.52, L03 0.26, L06 0.026, L07 0.026", "Bekisting"),
  A("A.4.1.1.21", "Bekisting sloof / tie beam beton (2× pakai)", "m²", "M09 0.22, M10 0.015, M11 0.30, M12 0.10, L01 0.52, L03 0.26, L06 0.026, L07 0.026", "Bekisting"),
  A("A.4.1.1.22a", "Bekisting kolom beton multiplek 12 mm (2× pakai)", "m²", "M09 0.35, M10 0.016, M62 0.008, M11 0.40, M12 0.20, L01 0.66, L03 0.33, L06 0.033, L07 0.033, E06 1.5", "Bekisting", "Bekisting kolom konvensional multiplek 12 mm"),
  A("A.4.1.1.22b", "Bekisting kolom beton ekspose phenolic film 12 mm (3× pakai)", "m²", "M61 0.28, M10 0.015, M62 0.008, M11 0.35, M12 0.18, L01 0.66, L03 0.35, L06 0.035, L07 0.033, E06 1.5", "Bekisting", "Bekisting kolom semi-ekspose phenolic film"),
  A("A.4.1.1.23", "Bekisting balok & ring balok perancah scaffolding (2× pakai)", "m²", "M09 0.35, M10 0.018, M62 0.010, M11 0.40, M12 0.20, L01 0.66, L03 0.33, L06 0.033, L07 0.033, E06 2.0", "Bekisting"),
  A("A.4.1.1.24", "Bekisting pelat lantai & atap dak perancah scaffolding (2× pakai)", "m²", "M09 0.35, M10 0.015, M62 0.010, M11 0.40, M12 0.20, L01 0.66, L03 0.33, L06 0.033, L07 0.033, E06 2.5", "Bekisting"),
  A("A.4.1.1.26", "Bekisting tangga beton bertulang", "m²", "M09 0.35, M10 0.020, M11 0.40, M12 0.15, L01 0.66, L03 0.33, L06 0.033, L07 0.033, E06 1.8", "Bekisting"),
  A("A.4.1.1.29", "Kolom praktis beton bertulang 11×11 cm lengkap", "m'", "M01 4.0, M02 0.006, M03 0.009, M59 3.0, M08 0.045, M10 0.002, M11 0.01, L01 0.18, L02 0.02, L03 0.02, L04 0.02, L06 0.006, L07 0.009", "Struktur Beton"),
  A("A.4.1.1.30", "Balok latei / lintel beton praktis 10×15 cm lengkap", "m'", "M01 5.5, M02 0.009, M03 0.012, M59 3.6, M08 0.05, M10 0.003, M11 0.02, L01 0.20, L02 0.03, L03 0.03, L04 0.03, L06 0.009, L07 0.010", "Struktur Beton"),

  // --- Divisi 5: Pekerjaan Struktur Baja & Metal ---
  A("A.4.2.1.1", "Pabrikasi & ereksi baja profil WF / IWF kuda-kuda & kolom (termasuk crane)", "kg", "M63 1.05, M68 0.02, L01 0.04, L12 0.04, L11 0.02, L06 0.006, L07 0.003, E12 0.004, E13 0.015, E15 0.01", "Struktur Baja", "Konstruksi baja berat WF/H-Beam SS400"),
  A("A.4.2.1.2", "Pemasangan gording baja profil kanal CNP", "kg", "M64 1.05, M68 0.01, L01 0.035, L12 0.035, L06 0.0035, L07 0.002, E12 0.002, E13 0.008", "Struktur Baja"),
  A("A.4.2.1.3", "Pabrikasi & pasang pelat sambung baja (base plate, end plate, stiffener)", "kg", "M65 1.06, M68 0.03, L01 0.04, L11 0.04, L06 0.004, L07 0.002, E13 0.025", "Struktur Baja"),
  A("A.4.2.1.4", "Pemasangan baut mutu tinggi HTB A325 M16/M20", "bh", "M66 1.02, L01 0.015, L12 0.02, L07 0.001", "Struktur Baja"),
  A("A.4.2.1.5", "Pemasangan angkur baut kolom baja M22 L=60 cm + grouting", "bh", "M67 1.00, M01 1.5, L01 0.05, L12 0.05, L16 0.01, L07 0.005", "Struktur Baja"),
  A("A.4.2.1.6", "Ikatan angin / trekstang besi bulat Ø 16 mm + jarum keras", "kg", "M59 1.05, M49 0.15, L01 0.03, L12 0.03, L07 0.002", "Struktur Baja"),
  A("A.4.2.1.12", "Pengecatan anti-karat zinc chromate + 2 lapis synthetic enamel baja", "kg", "M69 0.022, M70 0.028, M49 0.05, L01 0.01, L05 0.02, L06 0.002, L07 0.001", "Struktur Baja", "Proteksi karat per kg berat baja"),
  A("A.4.2.1.15", "Railing tangga & balkon besi hollow galvanis 40×40 fin. cat duco", "m'", "M80 4.2, M68 0.15, M69 0.18, M70 0.22, L11 0.25, L05 0.15, L01 0.25, L06 0.04, L07 0.015, E13 0.18", "Struktur Baja"),
  A("A.4.2.1.16", "Railing tangga & ramp disabilitas pipa stainless steel SUS 304", "m'", "M81 3.4, M49 2.5, L11 0.30, L01 0.25, L06 0.03, L07 0.015, E13 0.20", "Struktur Baja"),
  A("A.4.2.1.20", "Rangka atap baja ringan C75.0,75 + reng R30.0,45 SNI 8399", "m²", "M29 4.5, M30 5.2, M49 1.5, L01 0.25, L03 0.25, L06 0.025, L07 0.0125", "Struktur Baja"),

  // --- Divisi 6: Pasangan Dinding, Plesteran & Acian ---
  A("A.4.4.1.7", "Pasangan dinding bata merah 1/2 batu campuran 1SP : 2PP (trasram KM)", "m²", "M71 70, M01 18.95, M04 0.038, L01 0.30, L02 0.10, L06 0.01, L07 0.015", "Pasangan & Plesteran", "Dinding bata merah kedap air 1SP:2PP"),
  A("A.4.4.1.9", "Pasangan dinding bata merah 1/2 batu campuran 1SP : 4PP", "m²", "M71 70, M01 11.50, M04 0.043, L01 0.30, L02 0.10, L06 0.01, L07 0.015", "Pasangan & Plesteran", "Dinding bata merah standar 1SP:4PP"),
  A("A.4.4.1.26", "Pasangan dinding bata ringan AAC tebal 10 cm mortar thinbed", "m²", "M13 0.105, M14 3.5, L01 0.30, L02 0.10, L06 0.01, L07 0.015", "Pasangan & Plesteran", "Dinding bata ringan AAC t=100 mm"),
  A("A.4.4.2.2", "Plesteran kedap air trasram 1SP : 2PP tebal 15 mm", "m²", "M01 10.224, M04 0.020, L01 0.30, L02 0.15, L06 0.015, L07 0.015", "Pasangan & Plesteran"),
  A("A.4.4.2.4", "Plesteran dinding 1SP : 4PP tebal 15 mm", "m²", "M01 6.24, M04 0.024, L01 0.30, L02 0.15, L06 0.015, L07 0.015", "Pasangan & Plesteran"),
  A("A.4.4.2.6", "Plesteran mortar siap pakai tebal 15 mm", "m²", "M15 22, L01 0.28, L02 0.14, L06 0.014, L07 0.014", "Pasangan & Plesteran"),
  A("A.4.4.2.19", "Benangan sudut / tali air plesteran", "m'", "M01 0.5, M04 0.0013, L01 0.08, L02 0.08, L06 0.008, L07 0.004", "Pasangan & Plesteran"),
  A("A.4.4.2.27", "Acian halus dinding semen instan / PC", "m²", "M16 3.0, L01 0.20, L02 0.10, L06 0.01, L07 0.01", "Pasangan & Plesteran"),

  // --- Divisi 7: Penutup Lantai, Dinding & Fasad ---
  A("A.4.4.3.35a", "Pasangan lantai Homogeneous Tile / Granit 60×60 cm Polished", "m²", "M17 1.05, M01 10, M04 0.045, M20 0.15, L01 0.35, L02 0.35, L06 0.035, L07 0.035", "Finishing Lantai & Dinding", "Granit 60×60 permukaan kilap ruang dalam"),
  A("A.4.4.3.35b", "Pasangan lantai Homogeneous Tile / Granit 60×60 cm Unpolished (Anti-slip)", "m²", "M72 1.05, M01 10, M04 0.045, M20 0.15, L01 0.35, L02 0.35, L06 0.035, L07 0.035", "Finishing Lantai & Dinding", "Granit 60×60 permukaan matte selasar/tangga"),
  A("A.4.4.3.36", "Pasangan lantai keramik 40×40 cm ruang kamar/utilitas", "m²", "M73 1.05, M01 9.8, M04 0.045, M20 0.25, L01 0.35, L02 0.35, L06 0.035, L07 0.035", "Finishing Lantai & Dinding"),
  A("A.4.4.3.37", "Pasangan lantai keramik 30×30 cm anti-slip KM/WC", "m²", "M18 1.05, M01 10, M04 0.045, M20 0.30, L01 0.35, L02 0.35, L06 0.035, L07 0.035", "Finishing Lantai & Dinding"),
  A("A.4.4.3.40", "Pasangan step nosing granit tangga 10×60 cm", "m'", "M74 1.70, M01 1.2, M04 0.004, L01 0.12, L02 0.12, L06 0.012, L07 0.006", "Finishing Lantai & Dinding"),
  A("A.4.4.3.54", "Pasangan dinding keramik 30×60 cm rectified KM/WC", "m²", "M19 1.05, M01 9.3, M04 0.018, M20 0.20, L01 0.45, L02 0.45, L06 0.045, L07 0.045", "Finishing Lantai & Dinding"),
  A("A.4.4.3.62", "Pemasangan fasad Aluminium Composite Panel (ACP) 4 mm PVDF + rangka hollow", "m²", "M79 1.12, M80 3.2, M49 3.5, L10 0.35, L11 0.12, L01 0.25, L06 0.045, L07 0.02, E06 1.2", "Finishing Lantai & Dinding"),
  A("A.4.4.3.65", "Floor hardener natural 5 kg/m² + trowel finish lantai aula/parkir", "m²", "M01 5.0, M49 1.8, L01 0.15, L02 0.12, L06 0.012, L07 0.006", "Finishing Lantai & Dinding"),

  // --- Divisi 8: Plafon & Akustik ---
  A("A.4.5.1.5", "Plafon gypsum board 9 mm rangka hollow galvalum 40×40", "m²", "M21 4.2, M22 0.37, M23 0.30, M49 0.5, L01 0.10, L03 0.15, L06 0.015, L07 0.005", "Plafon"),
  A("A.4.5.1.6", "Plafon kalsiboard / tahan lembab 6 mm KM/WC & overstek luar", "m²", "M21 4.4, M75 0.37, M23 0.25, M49 0.6, L01 0.12, L03 0.18, L06 0.018, L07 0.006", "Plafon"),
  A("A.4.5.1.8", "Plafon akustik mineral fiber 60×120 cm rangka main-tee T-bar", "m²", "M76 1.45, M77 3.8, M49 0.8, L01 0.12, L03 0.18, L06 0.018, L07 0.006", "Plafon"),
  A("A.4.5.1.9", "Plafon PVC 8 mm motif kayu tahan rayap rangka hollow", "m²", "M21 3.8, M78 1.05, M49 0.8, L01 0.10, L03 0.14, L06 0.014, L07 0.005", "Plafon"),
  A("A.4.5.1.12", "Dinding peredam akustik aula panel perforasi + rockwool", "m²", "M76 1.50, M88 1.05, M80 3.0, M49 1.5, L03 0.35, L01 0.25, L06 0.035, L07 0.015", "Plafon"),

  // --- Divisi 9: Kusen, Pintu, Jendela & Kaca ---
  A("A.4.6.2.2", "Kusen aluminium 4\" powder coating putih/coklat/hitam", "m'", "M40 1.10, M49 1.2, L10 0.043, L01 0.043, L06 0.0043, L07 0.002", "Pintu, Jendela & Kaca"),
  A("A.4.6.2.5", "Rangka daun jendela casement aluminium + engsel friction stay & rambuncis", "m²", "M40 4.5, M41 0.92, M49 8.5, L10 0.45, L01 0.25, L06 0.045, L07 0.02", "Pintu, Jendela & Kaca"),
  A("A.4.6.2.7", "Pintu utama kaca tempered 10 mm frameless + floor hinge lengkap (per daun)", "unit", "M82 2.25, M86 1.0, M49 4.5, L10 1.20, L01 0.80, L06 0.12, L07 0.05", "Pintu, Jendela & Kaca"),
  A("A.4.6.2.9", "Pemasangan kaca stopsol / reflektif penolak panas 8 mm", "m²", "M83 1.10, M49 1.5, L10 0.18, L01 0.04, L06 0.018, L07 0.004", "Pintu, Jendela & Kaca"),
  A("A.4.6.2.12", "Pintu tunggal engineering door HPL + kunci mortise + engsel", "unit", "M42 1.0, M52 1.0, L03 1.0, L01 0.5, L06 0.10, L07 0.025", "Pintu, Jendela & Kaca"),
  A("A.4.6.2.13", "Pintu ganda ruang kelas/rapat engineering door HPL lengkap", "unit", "M42 2.0, M52 1.6, M49 3.5, L03 1.8, L01 0.9, L06 0.18, L07 0.045", "Pintu, Jendela & Kaca"),
  A("A.4.6.2.15", "Pintu UPVC kamar mandi lengkap kusen & kunci", "unit", "M85 1.0, M49 1.5, L10 0.45, L01 0.25, L06 0.045, L07 0.015", "Pintu, Jendela & Kaca"),
  A("A.4.6.2.18", "Pintu darurat besi tahan api (Steel Fire Door) + panic exit bar", "unit", "M84 1.0, M49 4.0, L12 1.2, L01 1.0, L06 0.12, L07 0.05", "Pintu, Jendela & Kaca"),

  // --- Divisi 10: Penutup Atap & Waterproofing ---
  A("A.4.5.2.30", "Penutup atap spandek zincalume AZ150 t=0,45 mm bentang lebar", "m²", "M87 1.08, M49 0.8, L01 0.14, L03 0.12, L06 0.012, L07 0.007", "Atap & Waterproofing"),
  A("A.4.5.2.32", "Pemasangan insulasi termal atap aluminium foil + glasswool + wiremesh", "m²", "M88 1.08, M49 0.5, L01 0.10, L03 0.08, L06 0.008, L07 0.005", "Atap & Waterproofing"),
  A("A.4.5.2.35", "Nok / bubungan & flashing atap zincalume t=0,45 mm", "m'", "M89 1.08, M49 0.5, L01 0.12, L03 0.12, L06 0.012, L07 0.006", "Atap & Waterproofing"),
  A("A.4.5.2.38", "Waterproofing coating semen-polimer 2 lapis lantai KM/WC & balkon", "m²", "M90 1.80, M49 0.3, L21 0.12, L01 0.08, L06 0.012, L07 0.005", "Atap & Waterproofing"),
  A("A.4.5.2.39", "Waterproofing membrane bakar 3 mm dak beton + primer", "m²", "M28 1.15, M49 0.8, L21 0.14, L01 0.10, L06 0.014, L07 0.008", "Atap & Waterproofing"),

  // --- Divisi 11: Pengecatan ---
  A("A.4.7.1.10", "Pengecatan tembok baru interior (1 plamir, 1 alkali sealer, 2 finish)", "m²", "M26 0.10, M27 0.10, M24 0.26, L01 0.02, L05 0.063, L06 0.0063, L07 0.003", "Pengecatan"),
  A("A.4.7.1.11", "Pengecatan tembok baru eksterior weathershield (1 sealer, 2 finish)", "m²", "M27 0.12, M25 0.30, L01 0.028, L05 0.070, L06 0.007, L07 0.003, E06 0.5", "Pengecatan"),
  A("A.4.7.1.12", "Pengecatan plafon gypsum / kalsiboard (2 lapis emulsi)", "m²", "M26 0.08, M24 0.26, L01 0.025, L05 0.070, L06 0.007, L07 0.003", "Pengecatan"),
  A("A.4.7.1.16", "Pengecatan garis lapangan olahraga aula (epoxy line marking)", "m'", "M70 0.12, M49 0.2, L05 0.06, L01 0.03, L07 0.002", "Pengecatan"),

  // --- Divisi 12: Plambing, Air Bersih, Air Limbah & Sanitair ---
  A("A.5.1.1.1", "Pemasangan kloset duduk porselen dual-flush lengkap aksesoris", "unit", "M34 1.0, M49 5.0, L09 1.50, L01 1.00, L06 0.15, L07 0.10", "Plambing & Sanitair"),
  A("A.5.1.1.2", "Pemasangan kloset jongkok porselen lengkap leher angsa", "unit", "M96 1.0, M01 6.0, M04 0.01, L02 1.00, L01 1.20, L06 0.10, L07 0.06", "Plambing & Sanitair"),
  A("A.5.1.1.4", "Pemasangan urinoir dinding porselen lengkap flush valve & sekat", "unit", "M97 1.0, M49 4.0, L09 1.00, L01 0.80, L06 0.10, L07 0.05", "Plambing & Sanitair"),
  A("A.5.1.1.5", "Pemasangan wastafel porselen + kran + sifon + cermin", "unit", "M35 1.0, M49 4.0, L09 1.20, L01 0.60, L06 0.12, L07 0.08", "Plambing & Sanitair"),
  A("A.5.1.1.18", "Instalasi pipa PVC kelas AW Ø 1/2\"", "m'", "M91 1.20, M49 0.25, L09 0.045, L01 0.03, L06 0.0045, L07 0.002", "Plambing & Sanitair"),
  A("A.5.1.1.19", "Instalasi pipa PVC kelas AW Ø 3/4\"", "m'", "M32 1.20, M49 0.35, L09 0.054, L01 0.036, L06 0.0054, L07 0.002", "Plambing & Sanitair"),
  A("A.5.1.1.20", "Instalasi pipa PVC kelas AW Ø 1\"", "m'", "M92 1.20, M49 0.50, L09 0.060, L01 0.04, L06 0.006, L07 0.002", "Plambing & Sanitair"),
  A("A.5.1.1.22", "Instalasi pipa PVC kelas AW Ø 2\" jaringan distribusi kawasan", "m'", "M93 1.20, M49 1.10, L09 0.095, L01 0.065, L06 0.0095, L07 0.003", "Plambing & Sanitair"),
  A("A.5.1.1.25", "Instalasi pipa PPR PN-10 Ø 32 mm air bersih higienis asrama", "m'", "M95 1.15, M49 0.90, L09 0.085, L01 0.05, L06 0.0085, L07 0.003", "Plambing & Sanitair"),
  A("A.5.1.1.26", "Instalasi pipa air bekas PVC kelas D Ø 3\"", "m'", "M94 1.20, M49 1.00, L09 0.11, L01 0.07, L06 0.011, L07 0.004", "Plambing & Sanitair"),
  A("A.5.1.1.27", "Instalasi pipa air kotor / air hujan PVC kelas D Ø 4\"", "m'", "M33 1.20, M49 1.40, L09 0.135, L01 0.081, L06 0.0135, L07 0.004", "Plambing & Sanitair"),
  A("A.5.1.1.32", "Pemasangan tangki air atas (Roof Tank) FRP/Stainless 5.000 L + dudukan", "unit", "M98 1.0, M49 15.0, L09 2.50, L01 3.00, L06 0.25, L07 0.15", "Plambing & Sanitair"),
  A("A.5.1.1.35", "Pemasangan IPAL Biofilter komunal kapasitas 15 m³ lengkap blower", "unit", "M99 1.0, M05 3.5, M01 250, L09 4.0, L02 3.0, L01 8.0, L06 0.7, L07 0.4, E09 0.8", "Plambing & Sanitair"),

  // --- Divisi 13: Sistem Mekanikal & Tata Udara (HVAC) ---
  A("A.8.3.1.1", "Pemasangan unit AC Split Wall 1 PK Inverter R32 lengkap", "unit", "M47 1.0, M49 18.0, L23 0.85, L01 0.85, L06 0.085, L07 0.04", "Mekanikal & HVAC"),
  A("A.8.3.1.3", "Pemasangan unit AC Ceiling Cassette 4 PK Inverter lengkap", "unit", "M107 1.0, M49 35.0, L23 2.20, L08 0.80, L01 2.00, L06 0.22, L07 0.10", "Mekanikal & HVAC"),
  A("A.8.3.1.5", "Instalasi pemipaan refrigerant tembaga + insulasi armaflex + drain", "m'", "M48 1.05, M91 1.05, M49 0.8, L23 0.12, L01 0.08, L06 0.012, L07 0.005", "Mekanikal & HVAC"),

  // --- Divisi 14: Sistem Elektrikal, Penerangan & Penangkal Petir ---
  A("A.8.4.6.1", "Instalasi titik penerangan NYM 3×2,5 mm² dalam conduit HI 20 mm", "ttk", "M36 11.0, M37 8.0, M49 2.5, L08 0.50, L01 0.25, L06 0.05, L07 0.015", "Elektrikal"),
  A("A.8.4.6.2", "Instalasi titik stop kontak daya NYM 3×2,5 mm² + outlet arde", "ttk", "M36 10.0, M37 7.5, M39 1.0, M49 2.0, L08 0.50, L01 0.25, L06 0.05, L07 0.015", "Elektrikal"),
  A("A.8.4.6.5", "Pemasangan lampu LED panel / downlight 18 W", "unit", "M38 1.0, M49 0.5, L08 0.12, L01 0.06, L07 0.005", "Elektrikal"),
  A("A.8.4.6.6", "Pemasangan armatur lampu LED batten/louvre 2×18 W ruang kelas", "unit", "M104 1.0, M49 0.8, L08 0.18, L01 0.09, L07 0.008", "Elektrikal"),
  A("A.8.4.6.8", "Pemasangan lampu Highbay LED 150 W bentang tinggi aula", "unit", "M105 1.0, M49 2.5, L08 0.45, L01 0.45, L06 0.045, L07 0.02, E06 1.5", "Elektrikal"),
  A("A.8.4.6.10", "Penarikan kabel feeder NYY 4×16 mm² antar panel lantai", "m'", "M100 1.05, M49 0.6, L08 0.08, L01 0.12, L06 0.008, L07 0.004", "Elektrikal"),
  A("A.8.4.6.11", "Penarikan kabel tanah utama NYFGbY 4×35 mm² kawasan + galian pasir-bata", "m'", "M101 1.04, M05 0.08, M71 8.0, L08 0.12, L01 0.35, L06 0.012, L07 0.01", "Elektrikal"),
  A("A.8.4.6.15", "Pemasangan lampu PJU kawasan LED 60 W + tiang oktagonal 7 m + pondasi", "unit", "M106 1.0, M06 0.35, M07 18.0, L08 1.2, L02 0.8, L01 2.0, L06 0.2, L07 0.1, E12 0.25", "Elektrikal"),

  // --- Divisi 15: Proteksi Kebakaran (Hydrant, Fire Alarm & APAR) ---
  A("FP.01", "Instalasi pipa utama hydrant Black Steel Sch.40 Ø 4\" dilas & cat merah", "m'", "M108 1.05, M68 0.25, M69 0.12, M70 0.15, L22 0.22, L11 0.18, L01 0.30, L06 0.04, L07 0.02, E13 0.15", "Proteksi Kebakaran"),
  A("FP.02", "Instalasi pipa cabang tegak hydrant Black Steel Sch.40 Ø 2,5\"", "m'", "M109 1.05, M68 0.18, M69 0.09, M70 0.11, L22 0.18, L11 0.14, L01 0.24, L06 0.03, L07 0.015, E13 0.12", "Proteksi Kebakaran"),
  A("FP.03", "Pemasangan Indoor Hydrant Box (IHB) Tipe B lengkap hose & nozzle", "unit", "M110 1.0, M49 4.0, L22 1.20, L01 1.00, L06 0.12, L07 0.06", "Proteksi Kebakaran"),
  A("FP.04", "Pemasangan Hydrant Pillar Two-Way + Outdoor Hydrant Box halaman", "unit", "M111 1.0, M06 0.15, M49 6.0, L22 1.50, L02 0.50, L01 1.50, L06 0.20, L07 0.08", "Proteksi Kebakaran"),
  A("FP.05", "Instalasi titik detektor kebakaran (kabel FRC 2×1,5 mm² + conduit)", "ttk", "M103 12.0, M37 8.0, M49 2.0, L22 0.45, L08 0.25, L01 0.20, L06 0.045, L07 0.015", "Proteksi Kebakaran"),
  A("FP.06", "Pemasangan Smoke / Heat Detector addressable terkalibrasi", "unit", "M112 1.0, M49 0.5, L22 0.25, L06 0.025, L07 0.01", "Proteksi Kebakaran"),
  A("FP.07", "Pengadaan & pemasangan APAR Dry Chemical Powder 6 kg + bracket", "unit", "M113 1.0, M49 0.8, L22 0.15, L01 0.10, L07 0.005", "Proteksi Kebakaran"),

  // --- Divisi 16: Infrastruktur Jalan, Drainase & Pagar Kawasan ---
  A("INF.01", "Perkerasan jalan lingkungan Paving Block K-350 tebal 8 cm", "m²", "M114 1.02, M05 0.08, L01 0.28, L02 0.28, L06 0.028, L07 0.014, E03 0.03", "Infrastruktur Kawasan"),
  A("INF.02", "Pemasangan kanstin beton pracetak 15×25×40 cm + adukan pengunci", "m'", "M115 2.55, M01 4.8, M04 0.018, L01 0.18, L02 0.15, L06 0.015, L07 0.008", "Infrastruktur Kawasan"),
  A("INF.03", "Pemasangan saluran drainase pracetak U-Ditch 40×60×120 cm", "m'", "M116 0.84, M05 0.08, M01 6.0, M04 0.02, L01 0.45, L02 0.22, L06 0.022, L07 0.02, E09 0.035", "Drainase"),
  A("INF.04", "Pemasangan tutup saluran Cover U-Ditch 40 cm Heavy Duty", "m'", "M117 1.68, L01 0.18, L02 0.09, L07 0.009", "Drainase"),
  A("INF.05", "Pembuatan sumur resapan air hujan buis beton Ø 80 cm kedalaman 3 m", "unit", "M118 6.0, M53 0.65, M03 0.45, M01 45, M04 0.12, L01 3.5, L02 1.2, L06 0.12, L07 0.15", "Drainase"),
  A("INF.06", "Pemasangan pagar keliling BRC Hot Dip Galvanis t=190 cm + kolom beton", "m'", "M119 0.42, M06 0.06, M07 4.2, L01 0.35, L02 0.20, L12 0.15, L06 0.035, L07 0.018", "Infrastruktur Kawasan"),

  // --- Divisi 17: Lanskap & Penghijauan Kawasan ---
  A("LSK.01", "Penghamparan tanah subur (topsoil) + pupuk kandang tebal 20 cm", "m²", "M122 0.24, L20 0.08, L01 0.12, L07 0.008", "Lanskap & Utilitas"),
  A("LSK.02", "Penanaman rumput gajah mini termasuk penyiraman awal", "m²", "M120 1.05, M122 0.03, L20 0.12, L01 0.08, L07 0.006, E16 0.005", "Lanskap & Utilitas"),
  A("LSK.03", "Penanaman pohon peneduh Ketapang Kencana / Tabebuya t ≥ 2,5 m + ajir", "btg", "M121 1.00, M122 0.25, M46 2.0, L20 0.45, L01 0.50, L07 0.025, E16 0.02", "Lanskap & Utilitas"),

  // --- Divisi 18: Keselamatan Konstruksi (SMKK / K3 — Permen PUPR No. 10/2021) ---
  A("SMKK.01", "Penyiapan dokumen RKK, RMPK, RKPPL & prosedur tanggap darurat", "set", "L19 0.35, L18 2.0, M49 15.0", "Keselamatan Konstruksi (SMKK)"),
  A("SMKK.02", "Sosialisasi, safety induction, safety morning talk & rambu K3 kawasan", "ls", "L18 12.0, L01 6.0, M49 180.0", "Keselamatan Konstruksi (SMKK)"),
  A("SMKK.03", "Alat Pelindung Kerja (APK): jaring pengaman, safety line & railing tepi", "ls", "L18 8.0, L03 6.0, L01 10.0, M46 25.0, M49 260.0", "Keselamatan Konstruksi (SMKK)"),
  A("SMKK.04", "Alat Pelindung Diri (APD) lengkap per pekerja (helm, rompi, sepatu, harness)", "set", "M49 38.5, L18 0.05", "Keselamatan Konstruksi (SMKK)"),
  A("SMKK.05", "Personel Keselamatan Konstruksi (Ahli Muda K3 & Petugas K3 Lapangan)", "bln", "L19 1.0, L18 25.0", "Keselamatan Konstruksi (SMKK)"),
  A("SMKK.06", "Fasilitas sarana kesehatan: kotak P3K tipe C, tandu & ruang P3K", "ls", "L18 5.0, M49 320.0, M113 4.0", "Keselamatan Konstruksi (SMKK)"),
];

export const AHSP_MAP = new Map(AHSP_LIST.map((a) => [a.code, a]));

export const TEMPLATE_BAB = [
  "PEKERJAAN PERSIAPAN",
  "PEKERJAAN PENERAPAN SMKK / K3",
  "PEKERJAAN TANAH",
  "PEKERJAAN PONDASI",
  "PEKERJAAN STRUKTUR BETON",
  "PEKERJAAN STRUKTUR BAJA",
  "PEKERJAAN DINDING DAN PLESTERAN",
  "PEKERJAAN LANTAI DAN FASAD",
  "PEKERJAAN PLAFON DAN AKUSTIK",
  "PEKERJAAN PINTU DAN JENDELA",
  "PEKERJAAN ATAP DAN WATERPROOFING",
  "PEKERJAAN PENGECATAN",
  "PEKERJAAN PLAMBING DAN SANITAIR",
  "PEKERJAAN MEKANIKAL DAN TATA UDARA",
  "PEKERJAAN ELEKTRIKAL",
  "PEKERJAAN PROTEKSI KEBAKARAN",
  "PEKERJAAN INFRASTRUKTUR DAN DRAINASE",
  "PEKERJAAN LANSKAP DAN UTILITAS",
];

export interface PriceBook {
  id: string;
  region: string;
  provinsi?: string;
  kabupatenKota?: string;
  year?: number;
  period: string;
  source: string;
  factor: number;
  dbVersion?: string;
  verifiedStatus?: "terverifikasi-aktual" | "simulasi-demo";
}

export const PRICE_BOOKS: PriceBook[] = [
  // Indeks 0 dipertahankan SMG-2026-S2 (factor: 1) untuk menjaga paritas 100% seluruh tes regresi lama.
  { id: "SMG-2026-S2", region: "Kota Semarang", provinsi: "Jawa Tengah", kabupatenKota: "Kota Semarang", year: 2026, period: "Semester II 2026", source: "Survei harga simulasi", factor: 1, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "MTR-LPG-2027-S1", region: "Kota Metro, Provinsi Lampung", provinsi: "Lampung", kabupatenKota: "Kota Metro", year: 2027, period: "Semester I 2027", source: "Simulasi Demonstrasi · SSH/HSD Kota Metro, Provinsi Lampung TA 2027", factor: 0.98, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "BLP-LPG-2027-S1", region: "Kota Bandar Lampung", provinsi: "Lampung", kabupatenKota: "Kota Bandar Lampung", year: 2027, period: "Semester I 2027", source: "Simulasi Demonstrasi · HSD Kota Bandar Lampung TA 2027", factor: 1.01, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "LAMSEL-2027-S1", region: "Kab. Lampung Selatan", provinsi: "Lampung", kabupatenKota: "Kab. Lampung Selatan", year: 2027, period: "Semester I 2027", source: "Simulasi Demonstrasi · HSD Kab. Lampung Selatan TA 2027", factor: 0.97, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "LAMTENG-2027-S1", region: "Kab. Lampung Tengah", provinsi: "Lampung", kabupatenKota: "Kab. Lampung Tengah", year: 2027, period: "Semester I 2027", source: "Simulasi Demonstrasi · HSD Kab. Lampung Tengah TA 2027", factor: 0.96, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "SMG-2026-S1", region: "Kota Semarang", provinsi: "Jawa Tengah", kabupatenKota: "Kota Semarang", year: 2026, period: "Semester I 2026", source: "Survei harga simulasi", factor: 0.97, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "JKT-2026-S2", region: "DKI Jakarta", provinsi: "DKI Jakarta", kabupatenKota: "Jakarta Pusat", year: 2026, period: "Semester II 2026", source: "Indeks wilayah simulasi", factor: 1.13, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "SBY-2026-S2", region: "Kota Surabaya", provinsi: "Jawa Timur", kabupatenKota: "Kota Surabaya", year: 2026, period: "Semester II 2026", source: "Indeks wilayah simulasi", factor: 1.05, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "YGY-2026-S2", region: "DI Yogyakarta", provinsi: "DI Yogyakarta", kabupatenKota: "Kota Yogyakarta", year: 2026, period: "Semester II 2026", source: "Indeks wilayah simulasi", factor: 0.94, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
  { id: "MKS-2026-S2", region: "Kota Makassar", provinsi: "Sulawesi Selatan", kabupatenKota: "Kota Makassar", year: 2026, period: "Semester II 2026", source: "Indeks wilayah simulasi", factor: 1.09, dbVersion: EMBEDDED_DB_VERSION, verifiedStatus: "simulasi-demo" },
];

export const priceBook = (id?: string) => PRICE_BOOKS.find((x) => x.id === id) ?? PRICE_BOOKS[0];

/** Laporan verifikasi kelengkapan & integritas database tertanam (Requirement 3A & 3B). */
export interface DatabaseCompletenessReport {
  dbVersion: string;
  resourceCount: number;
  laborCount: number;
  materialCount: number;
  equipmentCount: number;
  uniqueResourceIds: number;
  uniqueResourceUids: number;
  ahspCount: number;
  uniqueAhspCodes: number;
  uniqueAhspUids: number;
  totalComponentLinks: number;
  distinctDivisions: string[];
  similarCodeSpecVariants: { family: string; codes: string[]; specs: string[] }[];
  duplicateResourceIds: string[];
  duplicateAhspCodes: string[];
  duplicateAhspUids: string[];
  orphanComponentRefs: { ahspCode: string; resourceId: string }[];
  invalidCoefficients: { ahspCode: string; resourceId: string; coef: number }[];
  zeroOrNegativeBasePrices: string[];
  valid: boolean;
}

export function verifyAhspDatabaseCompleteness(
  resources: readonly Resource[] = RESOURCES,
  ahspList: readonly Ahsp[] = AHSP_LIST,
): DatabaseCompletenessReport {
  const resIds = new Set<string>();
  const resUids = new Set<string>();
  const dupResIds: string[] = [];
  const badPrices: string[] = [];

  for (const r of resources) {
    if (resIds.has(r.id)) dupResIds.push(r.id);
    resIds.add(r.id);
    if (r.uid) resUids.add(r.uid);
    if (!(r.price > 0) || !Number.isFinite(r.price)) badPrices.push(r.id);
  }

  const ahspCodes = new Set<string>();
  const ahspUids = new Set<string>();
  const dupCodes: string[] = [];
  const dupUids: string[] = [];
  const orphans: { ahspCode: string; resourceId: string }[] = [];
  const badCoefs: { ahspCode: string; resourceId: string; coef: number }[] = [];
  const divisions = new Set<string>();
  const byFamily = new Map<string, { code: string; spec: string }[]>();
  let totalComponentLinks = 0;

  for (const a of ahspList) {
    if (ahspCodes.has(a.code)) dupCodes.push(a.code);
    ahspCodes.add(a.code);
    if (a.uid) {
      if (ahspUids.has(a.uid)) dupUids.push(a.uid);
      ahspUids.add(a.uid);
    }
    if (a.division) divisions.add(a.division);
    const famMatch = /^([A-Z0-9.]+?)[a-zR]$/.exec(a.code);
    if (famMatch) {
      const fam = famMatch[1];
      const arr = byFamily.get(fam) ?? [];
      arr.push({ code: a.code, spec: a.spec ?? a.name });
      byFamily.set(fam, arr);
    }
    for (const [rid, coef] of a.comps) {
      totalComponentLinks++;
      if (!resIds.has(rid)) orphans.push({ ahspCode: a.code, resourceId: rid });
      if (!Number.isFinite(coef) || coef <= 0) badCoefs.push({ ahspCode: a.code, resourceId: rid, coef });
    }
  }

  const similarCodeSpecVariants = [...byFamily.entries()]
    .filter(([, list]) => list.length >= 2)
    .map(([family, list]) => ({
      family,
      codes: list.map((x) => x.code),
      specs: list.map((x) => x.spec),
    }));

  return {
    dbVersion: EMBEDDED_DB_VERSION,
    resourceCount: resources.length,
    laborCount: resources.filter((r) => r.kind === "upah").length,
    materialCount: resources.filter((r) => r.kind === "bahan").length,
    equipmentCount: resources.filter((r) => r.kind === "alat").length,
    uniqueResourceIds: resIds.size,
    uniqueResourceUids: resUids.size,
    ahspCount: ahspList.length,
    uniqueAhspCodes: ahspCodes.size,
    uniqueAhspUids: ahspUids.size,
    totalComponentLinks,
    distinctDivisions: [...divisions],
    similarCodeSpecVariants,
    duplicateResourceIds: dupResIds,
    duplicateAhspCodes: dupCodes,
    duplicateAhspUids: dupUids,
    orphanComponentRefs: orphans,
    invalidCoefficients: badCoefs,
    zeroOrNegativeBasePrices: badPrices,
    valid:
      dupResIds.length === 0 &&
      dupCodes.length === 0 &&
      dupUids.length === 0 &&
      orphans.length === 0 &&
      badCoefs.length === 0 &&
      badPrices.length === 0,
  };
}
