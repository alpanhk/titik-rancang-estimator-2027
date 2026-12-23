// Uji siklus proyek: perhitungan, kelengkapan demo, pembaca berkas, dan pembuatan semua dokumen.
import assert from "node:assert/strict";
import test from "node:test";
import { buildDemoMetroLampung } from "@/data/demoMetroLampung";
import { totalsFor } from "@/domain/projectModel";
import { statusAlur, tahapAktif, ALUR } from "@/domain/siklus/alur";
import { DOK, DOKUMEN } from "@/domain/siklus/dokumen";
import { buatDokumen, halamanHtml, isiHtml } from "@/domain/siklus/dokInti";
import { biayaJasa, cekKritis, evaluasiBeton, jadwalOf, kontrakOf, kritisOf, kurvaOf, peringatanOf, saldoStok, statistikK3, terminOf } from "@/domain/siklus/hitung";
import { bacaSiklus, fc28, faktorUmur, PAKET, REG, REGISTER, tingkatRisiko } from "@/domain/siklus/model";
import { emptyProject } from "@/data/sample";
import { ctxOf60, REPORT60_META, REPORT_BUILDERS } from "@/domain/reports";
import { readFileSync } from "node:fs";
import { bekukanTerminDemo } from "@/data/demoSiklus";
import { finalizationBlockers } from "@/domain/revisionGuard";
import { KATALOG, KATEGORI, kelengkapan } from "@/domain/siklus/katalog";
import type { Project } from "@/domain/types";
import { activities } from "@/domain/compute";
import { aturRevisi, jadwalTerkunci, padaLembar, rincikanJadwal, ubahJadwal } from "@/domain/jadwalRinci";
import { checkRevisionChange } from "@/domain/revisionGuard";
import { kendaliO } from "@/domain/multiO7";
import { rincikanDemo } from "@/data/demoSiklus";
import { kamusData, keTemplat } from "@/domain/siklus/kustom";
import { LAPORAN, LAPORAN_MAP } from "@/domain/siklus/laporanDok";
import { keMhtml } from "@/domain/siklus/dokInti";
import { buildTimeScheduleXlsx } from "@/domain/xlsxSchedule";
import { bidAnalysisReady } from "./siklus-bantu";

const p = buildDemoMetroLampung();
const dekat = (a: number, b: number, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

test("Kontrak kritis mengikuti batas periode I 10% dan periode II 5%", () => {
  assert.equal(cekKritis(50, 40).tingkat, "terlambat"); assert.equal(cekKritis(50, 39.9).tingkat, "kritis");
  assert.equal(cekKritis(80, 75).tingkat, "terlambat"); assert.equal(cekKritis(80, 74.9).tingkat, "kritis");
  assert.equal(cekKritis(80, 77, true).tingkat, "kritis"); assert.equal(cekKritis(50, 51).tingkat, "aman"); assert.equal(cekKritis(0, 0).tingkat, "belum");
});
test("Kurva realisasi demo: naik, bertemu progres jadwal, kritis di minggu 14 lalu pulih", () => {
  const k = kurvaOf(p), s = jadwalOf(p), ada = k.filter((x) => x.real !== null);
  for (let i = 1; i < ada.length; i++) assert.ok(ada[i].real! >= ada[i - 1].real! - 1e-9);
  dekat(ada[ada.length - 1].real!, s.progress, 1e-6); dekat(k[22].rencana, s.planNow, 1e-6); dekat(k[k.length - 1].rencana, 100, 1e-6);
  console.log("w14", k[14], "w18", k[18], "w22", k[22], kritisOf(p).tingkat);
  assert.equal(cekKritis(k[14].rencana, k[14].real!).tingkat, "kritis"); assert.equal(kritisOf(p).tingkat, "terlambat");
});
test("Termin: jumlah bruto = DPP, uang muka lunas, retensi kembali", () => {
  const k = kontrakOf(p), t = terminOf(p), prestasi = t.baris.filter((x) => x.progres > 0);
  dekat(prestasi.reduce((n, x) => n + x.bruto, 0), k.dpp, 1); dekat(prestasi.reduce((n, x) => n + x.um, 0), t.umNilai, 1);
  dekat(t.baris.reduce((n, x) => n + x.bersih, 0), k.dpp, 1); dekat(t.baris.reduce((n, x) => n + x.bersih + x.ppn, 0), k.nilai, 1); dekat(t.retensiTertahan, 0, 1);
});
test("Mutu beton: konversi kubus, faktor umur, dan kriteria SNI 2847", () => {
  dekat(fc28({ id: "a", bentuk: "Silinder 150×300", umur: 28, beban: 530.14 }), 30, 0.02); dekat(fc28({ id: "b", bentuk: "Kubus 150", umur: 28, beban: 675 }), 24.9, 0.02);
  dekat(faktorUmur(7), 0.65); dekat(faktorUmur(10.5), 0.765); assert.equal(faktorUmur(2), 0);
  const u = (n: number, i: number) => ({ id: String(i), cor: `2027-01-0${i + 1}`, fc: 30, bentuk: "Silinder 150×300", umur: 28, beban: (n * Math.PI * 22500) / 4000 });
  assert.equal(evaluasiBeton([31, 30, 32].map(u), fc28)[0].ok, true); assert.equal(evaluasiBeton([36, 26, 36].map(u), fc28)[0].ok, false); assert.equal(evaluasiBeton([29, 29, 31].map(u), fc28)[0].ok, false);
});
test("Risiko K3, stok, biaya jasa dan statistik konsisten", () => {
  assert.deepEqual([4, 5, 12, 15].map(tingkatRisiko), ["Kecil", "Sedang", "Sedang", "Besar"]);
  assert.ok(saldoStok(p).every((x) => x.saldo >= 0)); const b = biayaJasa(p, "awas"); dekat(b.total, b.jumlah * 1.11, 1); assert.ok(statistikK3(p).jam > 50000);
  // Nilai kontrak konsultan pada data paket sama dengan rincian BLP + BLNP.
  dekat(b.total, Number(p.siklus!.paket.pws_nilai), 1); dekat(biayaJasa(p, "rencana").total, Number(p.siklus!.paket.rcn_nilai), 1);
});
test("Data demo lolos pembaca ketat tanpa kehilangan isi; isi rusak dibuang", () => {
  assert.deepEqual(bacaSiklus(JSON.parse(JSON.stringify(p.siklus))), p.siklus);
  for (const r of REGISTER) assert.ok((p.siklus!.reg[r.id]?.length ?? 0) > 0, `Register ${r.id} kosong`);
  for (const m of PAKET.flatMap((g) => g.medan)) if (!["tgl_pho", "tgl_fho", "format_nomor"].includes(m.k)) assert.ok(p.siklus!.paket[m.k] !== undefined, `Paket ${m.k} kosong`);
  const r = bacaSiklus({ paket: { pagu: "banyak", asing: 1, tgl_spmk: "2027-02-31" }, reg: { ncr: [{ id: "a", status: "Ngawur", uraian: "x" }, 5], asing: [] }, tahap: { x: { s: "aneh" } } })!;
  assert.deepEqual(r, { paket: {}, reg: { ncr: [{ id: "a", uraian: "x" }] }, tahap: {} }); assert.equal(bacaSiklus("x"), undefined);
});
test("Alur merujuk dokumen, laporan dan register yang ada; demo berada di tahap pelaksanaan", () => {
  for (const t of ALUR) for (const b of t.butir) { if (b.dok) assert.ok(DOK.has(b.dok), b.dok); if (b.lap) assert.ok(REPORT60_META.some((x) => x.id === b.lap)); if (b.reg && !b.reg.startsWith("@")) assert.ok(REG.has(b.reg), b.reg); }
  assert.equal(tahapAktif(p), "bangun"); const s = statusAlur(p);
  console.log(s.map((t) => `${t.judul} ${t.selesai}/${t.jumlah}`).join("; ")); console.log(peringatanOf(p).map((x) => `${x.tone}: ${x.judul}`).join("; "));
  assert.equal(peringatanOf(p).filter((x) => /HPS|kontrak di atas|Jaminan pelaksanaan kurang|stok/.test(x.judul)).length, 0);
});
test("Semua dokumen dapat dibuat, pada proyek demo dan proyek kosong", () => {
  const kosong = emptyProject("P-X", "Uji", "Kota Contoh", false); assert.equal(new Set(DOKUMEN.map((d) => d.id)).size, DOKUMEN.length); console.log("jumlah dokumen", DOKUMEN.length);
  for (const d of DOKUMEN) for (const q of [p, kosong]) {
    for (const [k] of [["", ""], ...(d.pilihan?.(q).slice(0, 3) ?? [])]) { const h = isiHtml(q, buatDokumen(q, d, k)); assert.doesNotMatch(h, /undefined|NaN|\[object|Infinity/, `${d.id} ${k}`); assert.ok(h.includes("dk-kop")); }
  }
  const lengkap = DOKUMEN.map((d) => [d.id, buatDokumen(p, d).kurang.filter((x) => x !== "Nomor dokumen")] as const).filter(([, k]) => k.length); console.log(JSON.stringify(lengkap));
  assert.ok(lengkap.every(([id]) => ["mohon_pho", "bast1", "bast2"].includes(id)), JSON.stringify(lengkap));
  assert.ok(halamanHtml(p, [buatDokumen(p, DOK.get("rkk")!)]).includes("297mm 210mm"));
});
test("Isian pengguna di-escape pada dokumen", () => { const q = { ...p, siklus: { ...p.siklus!, paket: { ...p.siklus!.paket, paket: "<img src=x onerror=alert(1)>" } } }; assert.doesNotMatch(isiHtml(q, buatDokumen(q, DOK.get("spmk")!)), /<img/); });
test("60 laporan bawaan tetap terbentuk dari data demo", () => {
  const c = ctxOf60(p), tahan: string[] = [];
  for (const m of REPORT60_META) { const d = REPORT_BUILDERS[m.id](c); if (d.blockers.length) tahan.push(`${m.id}: ${d.blockers[0].slice(0, 110)}`); }
  console.log(tahan.join("\n")); assert.ok(totalsFor(p).rounded === 35122743000);
});
test("Evaluasi penawaran demo berisi tiga peserta", () => assert.equal(bidAnalysisReady(p), 3));
test("Katalog: 120 dokumen unik, setiap kategori terisi, kelengkapan terbaca", () => {
  assert.equal(KATALOG.length, 120); assert.equal(new Set(KATALOG.map((e) => e.id)).size, 120); assert.equal(new Set(KATALOG.map((e) => e.kode)).size, 120);
  for (const [k] of KATEGORI) assert.ok(KATALOG.some((e) => e.kat === k), k);
  for (const e of KATALOG) assert.ok(e.ket && e.judul, e.id);
  const m = kelengkapan(p); assert.equal(m.size, 120); console.log("perlu dilengkapi:", [...m].filter(([, x]) => x.length).map(([k]) => k).join(", "));
});
test("Termin contoh membekukan dasar opname sehingga laporan dapat dicetak; data lama diperbaiki", () => {
  assert.deepEqual(finalizationBlockers(p), []);
  const polos = (q: Project): Project => ({ ...q, commercial: { ...q.commercial, terms: q.commercial?.terms?.map(({ basis: _b, ...t }) => { void _b; return t; }) } });
  const lama = { ...polos(p), multiRab: { ...p.multiRab!, sheets: Object.fromEntries(Object.entries(p.multiRab!.sheets).map(([k, s]) => [k, polos(s)])) } };
  assert.ok(finalizationBlockers(lama).length > 0); assert.deepEqual(finalizationBlockers(bekukanTerminDemo(lama)), []); assert.equal(bekukanTerminDemo(p), p);
});
test("Ribbon: paling banyak 7 tab inti dan tidak ada perintah ganda", () => {
  const src = readFileSync("src/shell/Ribbon.tsx", "utf8"), tabs = src.slice(src.indexOf("const TABS"), src.indexOf("const TAB_LEMBAR")), inti = tabs.slice(0, tabs.indexOf('id: "ctx.volume"'));
  const ids = [...inti.matchAll(/"((?:open|rab|lap|ws|view|cloud|an|dok|bim|tl|jadwal|help|window)[.:][^"]+)"/g)].map((x) => x[1]);
  assert.equal(new Set(ids).size, ids.length, ids.filter((x, i) => ids.indexOf(x) !== i).join()); assert.equal([...inti.matchAll(/label: "[^"]+", groups/g)].length, 7);
});

test("Jadwal rinci: satu kegiatan per pekerjaan, jendela bab utuh, progres dan biaya bab diwariskan", () => {
  const s = jadwalOf(p); assert.equal(s.rows.length, 313); assert.equal(s.unscheduled, 0);
  // proyek dengan jadwal per bab: merinci tidak menghapus opname maupun biaya yang dicatat pada bab
  const bab: Project = { ...emptyProject("P-R", "Uji rinci", "Kota Contoh", false), items: [
    { id: "G", level: 0, type: "group", name: "Bab" }, { id: "A", level: 1, type: "item", name: "a", unit: "m", qty: 1, price: 100 }, { id: "B", level: 1, type: "item", name: "b", unit: "m", qty: 3, price: 100 },
  ], sched: { G: { start: 0, dur: 6 } }, commercial: { opname: [{ id: "o", week: 2, activityId: "G", pct: 50, note: "" }], actualEntries: [{ id: "c", week: 2, activityId: "G", category: "x", amount: 400, note: "" }] } };
  const q = rincikanJadwal({ ...bab, info: { ...bab.info, minggu: 3 } });
  const act = activities(q, 3).filter((a) => !a.summary);
  assert.deepEqual(act.map((a) => a.id), ["A", "B"]); assert.equal(Math.min(...act.map((a) => a.start)), 0); assert.equal(Math.max(...act.map((a) => a.end)), 6);
  assert.deepEqual(act.map((a) => a.prog), [50, 50]); dekat(act[0].actual + act[1].actual, 400); dekat(act[0].actual, 100);
  assert.equal(kendaliO(q).points.at(-1)!.progressPct, 50);
  // geser bab yang sudah dirinci memindahkan seluruh pekerjaannya
  const g = ubahJadwal(q, { sheetId: q.id, id: "G", offset: 0, start: 0 }, 2, 6);
  assert.deepEqual([g.sched.A.start, g.sched.B.start], [q.sched.A.start + 2, q.sched.B.start + 2]);
});
test("Demo berjadwal per bab dari versi lalu dirinci tanpa kehilangan catatan pengguna", () => {
  const lama = JSON.parse(JSON.stringify(p)) as Project;
  for (const q of [lama, ...Object.values(lama.multiRab!.sheets)]) { for (const it of q.items) if (it.type === "item" && it.level > 0) delete q.sched[it.id]; }
  lama.commercial!.opname!.push({ id: "milik", week: 22, activityId: lama.items.find((i) => i.type === "item")!.id, pct: 77, note: "catatan saya" });
  const baru = rincikanDemo(lama);
  assert.equal(jadwalOf(baru).rows.length, 313); assert.ok(baru.commercial!.opname!.some((x) => x.id === "milik")); assert.equal(rincikanDemo(baru), baru); assert.equal(rincikanDemo(p), p);
});
test("Kustomisasi: ubahan mengikuti data, teks yang berubah ditandai, bagian bisa disembunyikan dan ditambah", () => {
  const def = DOK.get("spmk")!, awal = buatDokumen(p, def), [kunciP, asliP] = [...awal.asli].find(([, s]) => s.includes("memerintahkan"))!;
  const nama = String(p.siklus!.paket.ktr_nama), baruTeks = asliP.replace("untuk segera memulai", "agar memulai");
  assert.ok(asliP.includes(nama));
  const pakai = (x: Partial<NonNullable<Project["siklus"]>>): Project => ({ ...p, siklus: { ...p.siklus!, ...x } });
  const q = pakai({ dok: { ...p.siklus!.dok, spmk: { ubah: { [kunciP]: { t: keTemplat(baruTeks, kamusData(p)), a: keTemplat(asliP, kamusData(p)) } }, tambah: [{ id: "t1", setelah: kunciP, jenis: "p", teks: "Tambahan untuk {{ktr_nama}}" }], sembunyi: ["daftar0"] } } });
  const h = isiHtml(q, buatDokumen(q, def));
  assert.ok(h.includes("agar memulai")); assert.ok(h.includes(`Tambahan untuk ${nama}`)); assert.ok(!h.includes("Tanggal mulai kerja:")); assert.doesNotMatch(h, /\{\{|data-k/);
  assert.match(isiHtml(q, buatDokumen(q, def), { edit: true }), /data-k="daftar0"/);
  // nama kontraktor diganti: ubahan tetap berlaku dan memakai nama baru
  const r = { ...q, siklus: { ...q.siklus!, paket: { ...q.siklus!.paket, ktr_nama: "PT Nama Baru Sekali" } } };
  const hr = isiHtml(r, buatDokumen(r, def)); assert.ok(hr.includes("PT Nama Baru Sekali") && hr.includes("agar memulai")); assert.ok(!hr.includes(nama));
  // teks bawaan tidak sama lagi: ubahan tidak dipakai dan ditandai untuk ditinjau
  const u = pakai({ dok: { spmk: { ubah: { [kunciP]: { t: "Teks pengganti", a: "teks bawaan versi lama yang sudah tidak ada" } } } } });
  const du = buatDokumen(u, def); assert.deepEqual(du.basi, [kunciP]); assert.ok(!isiHtml(u, du).includes("Teks pengganti"));
  // templat berlaku pada semua dokumen sejenis, ubahan per dokumen menang
  const t = pakai({ tpl: { spmk: { ubah: { judul0: { t: "Perintah Kerja", a: "Surat Perintah Mulai Kerja" } } } } });
  assert.ok(isiHtml(t, buatDokumen(t, def)).includes("Perintah Kerja"));
  assert.deepEqual(bacaSiklus(JSON.parse(JSON.stringify(q.siklus)))!.dok!.spmk.sembunyi, ["daftar0"]);
  assert.equal(bacaSiklus({ logo: { ppk: "javascript:alert(1)" }, tpl: { x: { ubah: { "<b>": { t: "a", a: "b" } } } } })!.logo, undefined);
});
test("60 laporan menjadi dokumen: bersih, berkop, bertanda tangan; time schedule memuat kurva S per halaman", () => {
  const kosong = emptyProject("P-X", "Uji", "Kota Contoh", false);
  for (const d of LAPORAN) for (const q of [p, kosong]) { const h = isiHtml(q, buatDokumen(q, d, d.pilihan?.(q)[0]?.[0] ?? "")); assert.doesNotMatch(h, /undefined|NaN|\[object|Infinity|\{\{/, d.id); assert.ok(h.includes("dk-ttd"), d.id); }
  const t = buatDokumen(p, LAPORAN_MAP.get("lap:28")!, "rinci"), h = isiHtml(p, t);
  assert.equal(t.kertas, "A3"); assert.equal(t.tegak, false); const halaman = h.match(/class="js(?: dk-pbs)?"/g)!.length; assert.ok(halaman >= 7); assert.equal(h.match(/<polyline class="r"/g)!.length, halaman);
  assert.ok(halamanHtml(p, [t]).includes("420mm 297mm")); assert.ok(halamanHtml(p, [t], "A4", true).includes("<table"));
  assert.ok(keMhtml('<img src="data:image/png;base64,iVBORw0KGgo=">').includes("Content-Location: file:///C:/tr/gambar1.png"));
});
test("Excel time schedule: rumus per pekerjaan, grafik kurva S, dan bagian ZIP lengkap", () => {
  const b = buildTimeScheduleXlsx(p), t = new TextDecoder().decode(b);
  for (const x of ["xl/charts/chart1.xml", "xl/drawings/drawing1.xml", "<drawing r:id=", "Rencana kumulatif", "conditionalFormatting"]) assert.ok(t.includes(x), x);
});

test("Foto: ID dibaca ketat dan tampil sebagai dokumentasi pada laporan", () => {
  const baca = (foto: string) => bacaSiklus({ reg: { ncr: [{ id: "a", foto }] } })!.reg.ncr[0].foto;
  assert.equal(baca("contoh:1,123e4567-e89b-12d3-a456-426614174000"), "contoh:1,123e4567-e89b-12d3-a456-426614174000");
  assert.equal(baca("javascript:alert(1)"), undefined); assert.equal(baca("../../etc"), undefined);
  for (const id of ["harian", "mingguan", "inspeksi", "ncr", "ba_periksa_pho"]) { const d = buatDokumen(p, DOK.get(id)!, DOK.get(id)!.pilihan?.(p).at(-1)?.[0] ?? ""); assert.ok(d.blok.some((b) => b.t === "foto") || id === "harian" || id === "mingguan", id); }
  const mingguan = buatDokumen(p, DOK.get("mingguan")!); assert.ok(mingguan.blok.some((b) => b.t === "foto"), "mingguan");
  assert.match(isiHtml(p, mingguan, { foto: (x) => `/contoh/${x}` }), /<table class="dk-foto">.*<img src="\/contoh\/contoh:/s);
});

test("Jadwal pekerjaan tertagih terkunci; revisi time schedule membukanya tanpa melonggarkan termin", () => {
  const kunci = jadwalTerkunci(p); assert.ok(kunci.size > 20);
  const [lembar, id] = [...kunci].find((k) => k.startsWith("RAB-ADM-STR::"))!.split("::");
  const geser = (q: Project) => padaLembar(q, lembar, (s) => ({ ...s, sched: { ...s.sched, [id]: { start: 9, dur: 2 } } }));
  assert.equal(checkRevisionChange(p, geser(p)).ok, false);
  const buka = aturRevisi(p, true); assert.equal(jadwalTerkunci(buka).size, 0); assert.equal(checkRevisionChange(p, buka).ok, true); assert.equal(checkRevisionChange(buka, geser(buka)).ok, true);
  const harga = { ...buka, items: buka.items.map((i) => (i.id === id ? { ...i, price: 1, ahsp: undefined } : i)) };
  assert.equal(checkRevisionChange(buka, harga).ok, false, "volume/harga tertagih tetap terkunci");
});
