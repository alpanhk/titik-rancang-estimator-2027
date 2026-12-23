// START_COST — peta kasus M01 (identitas sumber daya, pemetaan eksplisit,
// perlindungan harga manual/pin, dan propagasi harga ke AHSP).
//
// Setiap kasus memiliki ID yang sama dengan README. Nilai pembanding adalah
// hitung tangan pada fixture (fixtures.ts) atau kontrak P1-04 yang dinyatakan
// eksplisit; temuan dicatat apa adanya, bukan dinyatakan lulus.
import assert from "node:assert/strict";
import { test } from "node:test";
import { M01_PREVIEW_OPTS, M01_MASTER_PRICE, M01_OVERRIDE, M01_BASE_TOTAL, M01_OVERRIDE_TOTAL, m01Decision, m01Doc, m01Pin, m01Project, m01Refs } from "./fixtures";
import { sama } from "./map";
import { RES_MAP } from "../../src/data/master";
import { compute } from "../../src/domain/compute";
import { applyApproved, previewApply } from "../../src/domain/catalogProject";
import { applyUniversal, previewUniversal, universalOf } from "../../src/domain/universalHsd";
import type { Resource } from "../../src/domain/types";

const AT = "2026-12-19T00:00:00.000Z";

test("M01-01 identitas master M01 persis (jenis+satuan+nama) memakai legacyId; normalisasi sempit diterima", () => {
  const refs = m01Refs();
  const u = universalOf(RES_MAP.get("M01")!, refs);
  sama("M01-01.kode", "M.01", u?.code);
  sama("M01-01.ref", refs[0].ref, u?.ref);
  const r: Resource = { id: "M01", kind: "bahan", name: "semen portland", unit: "KG", price: M01_MASTER_PRICE };
  sama("M01-01.normalisasi", "M.01", universalOf(r, refs)?.code);
});

test("M01-02 satuan berbeda (ton) tidak dipetakan", () => {
  const r: Resource = { id: "M01", kind: "bahan", name: "Semen Portland", unit: "ton", price: 1 };
  sama("M01-02.kode", null, universalOf(r, m01Refs()));
});

test("M01-03 nama berbeda dikarantina, tidak jatuh ke kode lain", () => {
  const r: Resource = { id: "M01", kind: "bahan", name: "Mandor", unit: "kg", price: 1 };
  sama("M01-03.kode", null, universalOf(r, m01Refs()));
});

test("M01-04 entri dengan legacyId bertentangan tidak dipakai untuk M01", () => {
  const bertentangan = [{ ...m01Refs()[0], code: "M.99", legacyId: "L01" }];
  sama("M01-04.kode", null, universalOf(RES_MAP.get("M01")!, bertentangan));
});

test("M01-05 identitas ganda di referensi menjadi ambigu (null), bukan dipilih diam-diam", () => {
  const ganda = [m01Refs()[0], { ...m01Refs()[0], code: "M.02" }];
  sama("M01-05.kode", null, universalOf(RES_MAP.get("M01")!, ganda));
});

test("M01-06 TR-HSD/1 diterapkan ke master M01: priceOv, revisi, jejak, dan total AHSP", () => {
  const refs = m01Refs();
  const p = m01Project({ tanpaCustomM01: true, revision: 3 });
  sama("M01-06.totalAwal", M01_BASE_TOTAL, compute(p).total);
  const p2 = applyUniversal(p, m01Doc(M01_OVERRIDE), { refs, at: AT });
  sama("M01-06.priceOv", M01_OVERRIDE, p2.priceOv?.M01);
  sama("M01-06.revisi", 4, p2.revision);
  const t = p2.priceTraces?.[0];
  sama("M01-06.jejak.resourceId", "M01", t?.resourceId);
  sama("M01-06.jejak.sebelum", M01_MASTER_PRICE, t?.effectiveBefore);
  sama("M01-06.jejak.sesudah", M01_OVERRIDE, t?.effectiveAfter);
  sama("M01-06.jejak.satuan", "kg", t?.unit);
  sama("M01-06.jejak.area", "3374", t?.region);
  sama("M01-06.jejak.periode", "2026", t?.period);
  sama("M01-06.jejak.sumber", "TR-HSD/1", t?.source);
  sama("M01-06.jejak.origin", "manual", t?.origin);
  sama("M01-06.jejak.baris", ["row-A"], t?.rowIds);
  sama("M01-06.totalAkhir", M01_OVERRIDE_TOTAL, compute(p2).total);
});

test("M01-07 harga manual M01 dipertahankan tanpa izin eksplisit", () => {
  const refs = m01Refs();
  const p = m01Project({ tanpaCustomM01: true, priceOv: { M01: 9999 } });
  const pv = previewUniversal(p, m01Doc(M01_OVERRIDE), { refs, at: AT });
  sama("M01-07.galatManual", true, pv.errors.some((e) => /harga manual/i.test(e)));
  sama("M01-07.applyTanpaPerubahan", true, applyUniversal(p, m01Doc(M01_OVERRIDE), { refs, at: AT }) === p);
});

test("M01-08 pin M01 tidak ditimpa diam-diam", () => {
  const refs = m01Refs();
  const p = m01Project({ tanpaCustomM01: true, snapshot: m01Pin(1200) });
  const pv = previewUniversal(p, m01Doc(M01_OVERRIDE), { refs, at: AT });
  sama("M01-08.galatPin", true, pv.errors.some((e) => /terkunci pin/i.test(e)));
  sama("M01-08.applyTanpaPerubahan", true, applyUniversal(p, m01Doc(M01_OVERRIDE), { refs, at: AT }) === p);
});

test("M01-09 pemetaan eksplisit M01: priceOv M01, bukan ID katalog; total dan jejak", () => {
  const p = m01Project();
  sama("M01-09.totalAwal", M01_BASE_TOTAL, compute(p).total);
  const cs = previewApply(p, ["row-A"], [m01Decision()], M01_PREVIEW_OPTS);
  sama("M01-09.lengkap", true, cs.complete);
  sama("M01-09.sebelum", M01_BASE_TOTAL, cs.before);
  sama("M01-09.sesudah", M01_OVERRIDE_TOTAL, cs.after);
  const r = applyApproved(p, cs);
  sama("M01-09.ok", true, r.ok);
  if (!r.ok) return;
  sama("M01-09.priceOvM01", M01_OVERRIDE, r.project.priceOv?.M01);
  sama("M01-09.bukanKatalog", undefined, r.project.priceOv?.["SSH-SEMEN"]);
  sama("M01-09.revisi", 1, r.project.revision);
  sama("M01-09.total", M01_OVERRIDE_TOTAL, compute(r.project).total);
  sama("M01-09.jejak.resourceId", "M01", r.project.priceTraces?.[0]?.resourceId);
  sama("M01-09.jejak.katalog", "SSH-SEMEN", r.project.priceTraces?.[0]?.catalogResourceId);
});

test("M01-10 manual M01 terlindungi; pilihan eksplisit membuka pemetaan", () => {
  const p = m01Project({ priceOv: { M01: 9999 } });
  const blok = previewApply(p, ["row-A"], [m01Decision()], M01_PREVIEW_OPTS);
  sama("M01-10.lengkap", false, blok.complete);
  sama("M01-10.alasanManual", true, /manual/i.test(blok.decisions[0].reason ?? ""));
  const eksplisit = previewApply(p, ["row-A"], [m01Decision({ explicit: true })], M01_PREVIEW_OPTS);
  sama("M01-10.eksplisitLengkap", true, eksplisit.complete);
});

test("M01-11 satuan keputusan berbeda (OH) ditolak", () => {
  const p = m01Project();
  const salah = previewApply(p, ["row-A"], [m01Decision({ unit: "OH" })], M01_PREVIEW_OPTS);
  sama("M01-11.lengkap", false, salah.complete);
  sama("M01-11.alasanSatuan", true, /satuan/i.test(salah.decisions[0].reason ?? ""));
});

test("M01-12 P1-04 selesai: nama sumber daya proyek diterima sebagai identitas M01", () => {
  const p = m01Project();
  // Jalur keputusan tanpa ID katalog asal: identitas M01 diklaim dari nama proyek.
  // Sumber daya proyek (custom) adalah otoritas identitas untuk ID itu; master
  // ber-ID sama hanya asal-usul, bukan identitas tandingan.
  const built = previewApply(p, ["row-A"], [m01Decision({ catalogResourceId: undefined, name: "Semen Portland proyek" })], M01_PREVIEW_OPTS);
  sama("M01-12.lengkap", true, built.complete);
  sama("M01-12.tanpaGalatIdentitas", false, /Identitas M01 tidak cocok/.test(built.decisions[0]?.reason ?? ""));
  const ap = applyApproved(p, built);
  sama("M01-12.terapkanOk", true, ap.ok);
  if (!ap.ok) return;
  sama("M01-12.priceOvM01", M01_OVERRIDE, ap.project.priceOv?.M01);
  sama("M01-12.idDipertahankan", "M01", ap.project.customResources?.find((r) => r.id === "M01")?.id);
  sama("M01-12.namaDipertahankan", "Semen Portland proyek", ap.project.customResources?.find((r) => r.id === "M01")?.name);
});

test("M01-13 P1-04 selesai: baris TR-HSD M.01 memetakan ke M01 proyek lewat alias ID eksplisit", () => {
  const refs = m01Refs();
  const p = m01Project(); // custom M01 menutupi master dengan nama "Semen Portland proyek"
  const pv = previewUniversal(p, m01Doc(M01_OVERRIDE), { refs, at: AT });
  sama("M01-13.baris", 1, pv.rows.length);
  sama("M01-13.galat", [], pv.errors);
  sama("M01-13.targetM01", "M01", pv.rows[0]?.id);
  sama("M01-13.aliasDicatat", true, /alias ID M01/.test(pv.rows[0]?.note ?? ""));
  const p2 = applyUniversal(p, m01Doc(M01_OVERRIDE), { refs, at: AT });
  sama("M01-13.priceOvM01", M01_OVERRIDE, p2.priceOv?.M01);
  sama("M01-13.namaProyekDipertahankan", "Semen Portland proyek", p2.customResources?.find((r) => r.id === "M01")?.name);
  sama("M01-13.jejakAlias", true, /alias ID M01/.test(p2.priceTraces?.[0]?.reason ?? ""));
});
