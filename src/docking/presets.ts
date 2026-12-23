// WORKSPACE PRESETS — hanya konfigurasi layout. Tidak menyentuh data proyek.
import { emptyLayout, mkGroup, mkSplit, nid, sanitize, type AutoHide, type Layout, type LayoutNode } from "./model";
import { fitRect } from "./geometry";

const g = (...tabs: string[]) => mkGroup(tabs);
const row = (sizes: number[], ...c: LayoutNode[]) => mkSplit("row", sizes, ...c);
const col = (sizes: number[], ...c: LayoutNode[]) => mkSplit("col", sizes, ...c);
const L = (root: LayoutNode, autohide: AutoHide[] = []): Layout => ({ ...emptyLayout(), root, autohide });

/**
 * Konteks opsional saat membangun preset.
 * Tanpa konteks, preset dibangun untuk SATU layar dengan susunan aman:
 * tidak ada panel yang hilang, hanya penempatannya yang berbeda.
 */
export interface PresetBuildCtx {
  /** area kerja saat ini dalam piksel CSS; dipakai menjepit jendela floating */
  area?: { w: number; h: number };
  /** id layar yang tersedia sekarang (urut bebas) */
  screens?: readonly string[];
  /** id layar tempat jendela utama berada */
  currentScreen?: string;
  /** penyaring panel yang benar-benar terdaftar di aplikasi saat ini */
  valid?: (panel: string) => boolean;
}

export interface Preset {
  id: string;
  name: string;
  desc: string;
  build: (ctx?: PresetBuildCtx) => Layout;
}

/**
 * Layar kedua untuk preset Dual Monitor: layar selain layar aktif.
 * Tanpa layar aktif, layar kedua adalah entri kedua daftar. Satu layar = null (fallback jujur).
 */
export function secondScreenOf(ctx?: PresetBuildCtx): string | null {
  const screens = (ctx?.screens ?? []).filter((s): s is string => typeof s === "string" && s.length > 0);
  if (screens.length < 2) return null;
  const cur = ctx?.currentScreen;
  if (cur && screens.includes(cur)) return screens.find((s) => s !== cur) ?? null;
  return screens[1] ?? null;
}

/**
 * Preset workspace. Id lama (estimasi/analisa/qto/bim/plan/lapor) DIPERTAHANKAN
 * agar layout tersimpan dan perintah lama tetap berlaku; "estimasi" kini bernama
 * "Standar" dan tetap menjadi fallback bawaan state/layout.ts.
 */
export const PRESETS: Preset[] = [
  {
    id: "estimasi",
    name: "Standar",
    desc: "Susunan seimbang: Navigator Proyek di kiri, RAB & Lembar Volume utama, rincian di bawah",
    build: () =>
      L(
        row(
          [20, 80],
          g("tool.nav"),
          col([75, 25], g("doc.rab", "doc.volume", "doc.rekap"), g("tool.ahsp", "tool.valid", "tool.note")),
        ),
        [
          { panel: "tool.db", side: "left", size: 380 },
          { panel: "tool.props", side: "right", size: 300 },
          { panel: "tool.hsd", side: "right", size: 420 },
        ],
      ),
  },
  {
    id: "analisa",
    name: "Analisa Harga",
    desc: "RAB berdampingan dengan rincian AHSP dan harga dasar",
    build: () => L(row([38, 41, 21], g("doc.rab", "doc.volume"), g("doc.ahsp"), col([58, 42], g("tool.db", "tool.resources"), g("tool.props")))),
  },
  {
    id: "qto",
    name: "Perhitungan Volume",
    desc: "Struktur pekerjaan, rincian volume, kalkulator bergambar",
    build: () => L(row([19, 50, 31], g("tool.nav"), col([50, 50], g("doc.rab", "doc.volume"), g("tool.bbs", "tool.resources", "tool.note")), col([62, 38], g("tool.calc"), g("tool.props")))),
  },
  {
    id: "bim",
    name: "BIM",
    desc: "RAB 61% · model 39% · rincian di bawah",
    build: () => L(row([61, 39], col([62, 38], g("doc.rab", "doc.volume", "doc.bim"), g("tool.ahsp", "tool.rules", "tool.chart")), col([58, 42], g("tool.bim"), g("tool.els", "tool.elprop")))),
  },
  {
    id: "plan",
    name: "Jadwal & Kendali",
    desc: "Jadwal, progres, biaya, model dan timeline 4D",
    build: () =>
      L(row([58, 42], col([64, 36], g("doc.jadwal", "doc.planning", "doc.commercial", "doc.kontrol", "doc.rab"), g("tool.cost", "tool.els")), col([66, 34], g("tool.bim"), g("tool.tl"))), [
        { panel: "tool.nav", side: "left", size: 290 },
      ]),
  },
  {
    id: "lapor",
    name: "Dokumen & Laporan",
    desc: "Tabel dokumen, pratinjau cetak dan workbook Excel",
    build: () => L(g("doc.dokumen", "doc.exportStudio", "doc.rekap")),
  },
  // O18: preset baru diletakkan DI AKHIR agar pintasan lama Alt+Shift+1..6
  // (estimasi, analisa, qto, bim, plan, lapor) tidak bergeser. Urutan tampilan
  // tujuh preset O18 diatur terpisah oleh listPresetsO18() di state/presetO18.ts.
  {
    id: "fokus-rab",
    name: "Fokus RAB",
    desc: "RAB hampir seluas layar; rincian kecil di bawah; panel lain tersembunyi di tepi",
    build: () =>
      L(col([90, 10], g("doc.rab", "doc.volume"), g("tool.ahsp")), [
        { panel: "tool.nav", side: "left", size: 260 },
        { panel: "tool.props", side: "right", size: 280 },
        { panel: "tool.db", side: "right", size: 340 },
      ]),
  },
  {
    id: "multi-gedung",
    name: "Multi-Gedung",
    desc: "Navigator proyek, RAB/Rekap, dan informasi dalam satu layar",
    build: () =>
      L(row([22, 56, 22], g("tool.nav"), col([68, 32], g("doc.rab", "doc.rekap"), g("tool.chart", "tool.ahsp")), g("tool.info", "tool.props")), [
        { panel: "tool.db", side: "left", size: 320 },
      ]),
  },
  {
    id: "dual-monitor",
    name: "Dua Monitor",
    desc: "RAB di layar utama; database, sumber daya, dan analisa di layar kedua",
    build: (ctx) => {
      const second = secondScreenOf(ctx);
      const l = second
        ? L(row([70, 30], g("doc.rab", "doc.volume"), g("tool.ahsp")), [
            { panel: "tool.nav", side: "left", size: 280 },
            { panel: "tool.props", side: "right", size: 300 },
          ])
        : L(row([62, 38], g("doc.rab", "doc.volume"), col([50, 50], g("tool.ahsp"), g("tool.db", "tool.resources", "doc.ahsp"))), [
            { panel: "tool.nav", side: "left", size: 280 },
            { panel: "tool.props", side: "right", size: 300 },
          ]);
      if (second) {
        const rect = ctx?.area && ctx.area.w >= 1 && ctx.area.h >= 1 ? fitRect({ x: 40, y: 60, w: 520, h: 380 }, ctx.area) : { x: 40, y: 60, w: 520, h: 380 };
        l.floats.push({ id: nid("f"), ...rect, z: 1, screen: second, group: g("tool.db", "tool.resources", "doc.ahsp") });
      }
      return ctx?.valid ? sanitize(l, ctx.valid) : l;
    },
  },
  // Preset per peran; ditambahkan di akhir agar pintasan lama tidak bergeser.
  { id: "siklus", name: "Siklus Proyek", desc: "Alur lengkap perencana, pengawas dan kontraktor dalam satu layar lebar", build: () => L(g("doc.siklus", "doc.rab", "doc.dokumen"), [{ panel: "tool.nav", side: "left", size: 290 }]) },
  { id: "perencana", name: "Konsultan Perencana", desc: "Data perencanaan bersama RAB, volume, analisa harga dan dokumen", build: () => L(g("doc.perencana", "doc.rab", "doc.volume", "doc.dokumen"), [{ panel: "tool.nav", side: "left", size: 290 }, { panel: "tool.ahsp", side: "bottom", size: 260 }, { panel: "tool.db", side: "right", size: 360 }]) },
  { id: "pengawas", name: "Konsultan Pengawas", desc: "Kendali jadwal, mutu, opname dan dokumen pengawasan", build: () => L(g("doc.pengawas", "doc.kontrol", "doc.dokumen"), [{ panel: "tool.nav", side: "left", size: 290 }]) },
  { id: "kontraktor", name: "Kontraktor", desc: "Laporan harian, logistik, K3, jadwal dan biaya pelaksanaan", build: () => L(g("doc.kontraktor", "doc.jadwal", "doc.dokumen"), [{ panel: "tool.nav", side: "left", size: 290 }, { panel: "tool.resources", side: "bottom", size: 260 }]) },
];

export const PRESET_MAP = new Map(PRESETS.map((p) => [p.id, p]));
