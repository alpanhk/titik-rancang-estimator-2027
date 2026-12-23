// Builder DTO next_compute + pemetaan ringkasan (L20, dipindah dari adapters/compute pada L95).
// Server-safe (tanpa React/"use client"/invoke): dipakai adapters/compute (browser/desktop)
// DAN endpoint server src/app/api/audit — satu builder, satu mesin kanonis, tidak ada rumus ganda.
// Harga DTO adalah snapshot harga SEKALI di sini (K8): master hidup × faktor buku harga,
// KECUALI sumber daya yang terpin di snapshotProyek (L41/L95): hargaEfektif beku yang dipakai apa adanya.
import { AHSP_LIST, RESOURCES, priceBook } from "@/data/master";
import { hasNonppnSource, NEXT_COMPUTE_SCHEMA_VERSION } from "./n3canonical";
import type {
  NextComputeAnalysis,
  NextComputeRequest,
  NextComputeResource,
  NextComputeSuccess,
} from "./n3canonical";
import type { Ahsp, Project, Resource } from "./types";
import { activeVolumeTable, tableOutputColumn, VOLUME_ISSUE_CODES } from "./volumeP1";
import { activeTableEvaluationA12, itemVolumeA12, resolveRowVolumeA12 } from "./volumeA12";
import { volSum, volRowCheck } from "./volume";

/** Label mesin untuk jalur kanonis sisi server (endpoint audit). Bukan label desktop/browser. */
export const AUDIT_ENGINE_LABEL = "Mesin: Kanonis TS (audit server)";
export const AUDIT_ENGINE_MODE = "canonical-ts-server";

/**
 * Masalah P4 yang membatalkan nilai baris ber-referensi untuk DTO. REF_UNIT
 * hanya peringatan satuan: angkanya tetap sah dan tetap dikirim.
 */
const REF_BLOCKING = new Set<string>([VOLUME_ISSUE_CODES.REF, VOLUME_ISSUE_CODES.REF_TARGET, VOLUME_ISSUE_CODES.REF_CYCLE]);

export interface MasterOverride {
  id?: string;
  region?: string;
  period?: string;
  factorMetadata?: number;
  /** Sumber daya DTO yang SUDAH berupa snapshot harga (faktor sudah diterapkan pemanggil; lihat K8). */
  resources?: NextComputeResource[];
  analyses?: NextComputeAnalysis[];
}

export interface BuildNextComputeRequestOptions {
  /** "builtin" = pustaka NEXT bawaan sebagai master; null = master kosong (fixture); objek = master DTO dari pemanggil. Default "builtin". */
  master?: "builtin" | null | MasterOverride;
}

export interface EffectiveRounding {
  /** Kelipatan pembulatan total proyek; 0 = tanpa pembulatan. */
  multiple: number;
  /** true = ke bawah (floor ke kelipatan); false = terdekat (setengah menjauhi nol). */
  roundDown: boolean;
  /** Kelipatan berasal dari setelan eksplisit sumber (bukan default). */
  multipleExplicit: boolean;
  /** Arah berasal dari setelan eksplisit sumber (bukan default). */
  roundDownExplicit: boolean;
}

/**
 * Kebijakan pembulatan efektif — SATU tempat default paritas lama: kelipatan 1000
 * dan arah ke bawah (`roundDown=true`) bila setelan proyek kosong (paritas dengan
 * rekapO/UI dan kontrak N3-T06). Setelan eksplisit dipertahankan apa adanya:
 * `roundDown=false` berarti pembulatan terdekat sesuai kelipatan yang dipilih
 * proyek, `rounding=0` berarti tanpa pembulatan. Helper ini tidak memvalidasi
 * dan tidak menebak kelipatan/arah baru — nilai tidak sah diteruskan apa adanya
 * agar validator kanonis menolaknya; pemanggil tampilan (laporan) wajib
 * menahan final melalui blocker bila nilainya tidak sah. Laporan G1 membaca
 * kebijakan dari sini (langsung atau lewat DTO kanonis) dan menuliskannya pada
 * sel pembulatan; emitter XLSX menerjemahkan sufiks sel itu menjadi formula
 * hitung-ulang (bentuk lama tanpa sufiks memakai default yang sama dari proyek)
 * agar hasil resmi, cache tersimpan, dan formula hitung-ulang satu sumber.
 */
export function effectiveRounding(
  source: { rounding?: number | null; roundDown?: boolean | null } | null | undefined,
): EffectiveRounding {
  return {
    multiple: source?.rounding ?? 1000,
    roundDown: source?.roundDown ?? true,
    multipleExplicit: source?.rounding !== undefined && source?.rounding !== null,
    roundDownExplicit: source?.roundDown !== undefined && source?.roundDown !== null,
  };
}

/** Harga beku snapshot proyek untuk satu sumber daya (L41/L95); undefined bila tak terpin. */
export function snapshotDtoPrice(project: Project, resourceId: string): number | undefined {
  return project.snapshotProyek?.hargaEfektif.find((e) => e.resourceId === resourceId)?.hargaEfektif;
}

function snapshotResource(r: Resource, factor: number, sourceDefault: string, project?: Project): NextComputeResource {
  const frozen = project ? snapshotDtoPrice(project, r.id) : undefined;
  return { code: r.id, name: r.name, unit: r.unit, kind: r.kind, price: frozen !== undefined ? frozen : r.price * factor, source: r.source ?? sourceDefault };
}

function snapshotAnalysis(a: Ahsp, sourceDefault: string): NextComputeAnalysis {
  return {
    code: a.code,
    name: a.name,
    unit: a.unit,
    // Tarif AHSP tersimpan UTUH (K1) — tidak ditimpa markup proyek; penerapannya yang dimatikan mesin.
    overhead: a.overhead ?? 0,
    roundComponents: a.roundComponents ?? false,
    group: "",
    source: sourceDefault,
    components: a.comps.map((c) => {
      const extra = (c as unknown[])[2];
      return { code: c[0], coef: c[1], divisor: typeof extra === "number" && isFinite(extra) ? extra : 1 };
    }),
  };
}

/**
 * Pemetaan satu arah Project (Next) -> DTO next_compute (N3-DTO §6): vol -> details/readings
 * (qty = rincian yang sah; baris ber-referensi dinilai graf P4, bukan dimensi lokal;
 * baris kosong/tidak sah tidak dikirim sebagai 0), qty langsung
 * -> overrideQty + reason tersintesis, vol+qty -> vol menang + isu volume-source-duplicate,
 * tabel aktif + keluaran -> overrideQty dari tabel dan qty/rincian lama hanya riwayat
 * (tidak dijumlahkan, tidak dipakai saat keluaran tabel tidak valid), tarif AHSP disimpan, harga snapshot
 * = harga dasar x faktor buku harga SEKALI di sini (K8; compute tidak menerapkan faktor lagi) —
 * untuk sumber daya terpin snapshotProyek, hargaEfektif beku menggantikan hasil kali itu (L95).
 * priceOv dikirim terpisah dan tidak pernah menulis balik master/proyek asal.
 */
export function buildNextComputeRequest(
  project: Project,
  opts: BuildNextComputeRequestOptions = {},
): { request: NextComputeRequest; builderIssues: { id: string; sev: "error" | "warn" | "info"; code: string; msg: string }[] } {
  const builderIssues: { id: string; sev: "error" | "warn" | "info"; code: string; msg: string }[] = [];
  const book = priceBook(project.info.priceBookId);
  const factor = book.factor;
  const masterOpt = opts.master === undefined ? "builtin" : opts.master;
  let master: NextComputeRequest["master"];
  if (masterOpt === null) {
    master = { id: "", region: "", period: "", factorMetadata: 1, resources: [], analyses: [] };
  } else if (masterOpt === "builtin") {
    master = {
      id: book.id,
      region: book.region,
      period: book.period,
      factorMetadata: factor,
      resources: RESOURCES.map((r) => snapshotResource(r, factor, "master-next-builtin", project)),
      analyses: AHSP_LIST.map((a) => snapshotAnalysis(a, "master-next-builtin")),
    };
  } else {
    master = {
      id: masterOpt.id ?? "",
      region: masterOpt.region ?? "",
      period: masterOpt.period ?? "",
      factorMetadata: masterOpt.factorMetadata ?? 1,
      resources: masterOpt.resources ?? [],
      analyses: masterOpt.analyses ?? [],
    };
  }

  const sheetId = project.multiRab?.activeId ?? project.id;
  const items: NextComputeRequest["project"]["items"] = project.items.map((it) => {
    const table = activeVolumeTable(it);
    const outCol = table ? tableOutputColumn(table) : undefined;
    const useOutput = !!table && !!outCol;
    const vol = !useOutput && it.vol && it.vol.length ? it.vol : undefined;
    const details: NextComputeRequest["project"]["items"][number]["details"] = [];
    const readings: NextComputeRequest["project"]["items"][number]["readings"] = [];
    if (vol) {
      for (const row of vol) {
        let qty: number | null;
        let why: string;
        if (row.ref) {
          // Baris ber-referensi dinilai graf P4, bukan dimensi lokal: baris ref
          // yang sah sering tidak punya P/L/T karena targetnya yang menyediakan
          // angka. Nilai tak terselesaikan tetap dilaporkan, tidak pernah 0.
          const resolved = resolveRowVolumeA12(project, sheetId, it.id, row.id);
          const blockers = resolved.issues.filter((x) => REF_BLOCKING.has(x.code));
          qty = Number.isFinite(resolved.value) && !blockers.length ? resolved.value : null;
          why = blockers.length ? blockers.map((x) => x.msg).join("; ") : "referensi tidak terselesaikan (kosong ≠ 0)";
        } else {
          // Kosong ≠ nol ≠ tidak sah berlaku untuk SEMUA rincian, termasuk baris
          // BIM: baris dengan dimensi wajib kosong/tidak sah tidak pernah dikirim
          // sebagai qty 0. Masalahnya dilaporkan eksplisit.
          const check = volRowCheck(row);
          qty = check.value;
          why = check.issues.map((x) => x.msg).join("; ");
        }
        if (qty === null) {
          builderIssues.push({
            id: it.id, sev: "error", code: "volume-row-invalid",
            msg: `Rincian ${row.src === "bim" ? "BIM " : ""}${row.id} tidak dikirim: ${why}`,
          });
          continue;
        }
        if (row.src === "bim") {
          readings.push({
            key: `${it.id}/${row.id}`, uid: row.id, label: row.ket,
            level: it.el?.level ?? "", unit: it.unit ?? "", qty,
            source: "next-bim", stale: false, choice: 0, dimensions: null,
          });
          continue;
        }
        details.push({ qty, location: "", note: `next-vol:${row.id}:${row.kind}:${row.ket}` });
      }
      if (it.qty !== undefined && it.qty !== null) {
        builderIssues.push({
          id: it.id, sev: "warn", code: "volume-source-duplicate",
          msg: "qty langsung diabaikan; rincian vol adalah sumber aktif tunggal (K5)",
        });
      }
    }
    const dto: NextComputeRequest["project"]["items"][number] = {
      id: it.id,
      level: it.level,
      type: it.type,
      code: it.code ?? "",
      name: it.name,
      unit: it.unit ?? "",
      analysis: it.ahsp ?? "",
      price: it.price ?? 0,
      priceSource: "",
      source: it.source ?? "",
      location: it.loc ?? "",
      category: it.cat ?? "",
      details,
      readings,
    };
    if (useOutput && table && outCol) {
      // Kelengkapan dan nilai dibaca dari OBJEK tabel revisi yang sama:
      // membaca tabel asli (pra-revisi) untuk `complete` lalu mengambil qty
      // revisi dapat menerbitkan total yang kelengkapannya tidak pernah
      // diverifikasi pada revisi terkini (atau sebaliknya menolak yang sah).
      const active = activeTableEvaluationA12(it, project, sheetId);
      const ev = active?.ev;
      const qty = itemVolumeA12(it, volSum, project, sheetId);
      // Satu sumber aktif: keluaran tabel. Nominal hanya diterbitkan bila lengkap
      // DAN nilainya terselesaikan; total sebagian/tak terselesaikan tidak pernah
      // dikirim sebagai angka yang tampak final. reason hanya menyertai nominal.
      const filledRows = ev?.output.filled ?? 0;
      const outputRows = ev?.output.rows ?? 0;
      if (ev && ev.output.complete && Number.isFinite(qty)) {
        dto.overrideQty = qty;
        dto.reason = "next-table-output";
      } else if (!ev || !ev.output.complete) {
        builderIssues.push({
          id: it.id, sev: "error", code: "volume-table-output",
          msg: `Keluaran tabel ${table.id}/${outCol.id} belum lengkap (${filledRows}/${outputRows} baris bernilai) — nominal ambigu tidak diterbitkan; qty manual tidak dipakai sebagai pengganti`,
        });
      } else {
        builderIssues.push({
          id: it.id, sev: "error", code: "volume-table-output",
          msg: `Nilai keluaran tabel ${table.id}/${outCol.id} tidak terselesaikan (${filledRows}/${outputRows} baris bernilai; periksa rujukan/siklus) — nominal ambigu tidak diterbitkan; qty manual tidak dipakai sebagai pengganti`,
        });
      }
      // Riwayat tidak dihapus dari proyek, tetapi juga tidak ikut dihitung/dikirim.
      if (it.qty !== undefined && it.qty !== null) {
        builderIssues.push({
          id: it.id, sev: "info", code: "volume-manual-history",
          msg: `qty manual ${it.qty} dipertahankan sebagai riwayat; sumber aktif = keluaran tabel ${table.id}/${outCol.id}, tidak dijumlahkan`,
        });
      }
      if (it.vol?.length) {
        builderIssues.push({
          id: it.id, sev: "info", code: "volume-legacy-history",
          msg: `${it.vol.length} rincian lama dipertahankan sebagai riwayat; sumber aktif = keluaran tabel ${table.id}/${outCol.id}, tidak dijumlahkan`,
        });
      }
      if ((it.qty === undefined || it.qty === null) && !it.vol?.length) {
        builderIssues.push({
          id: it.id, sev: "info", code: "volume-qty-source",
          msg: `Sumber qty = keluaran tabel ${table.id}/${outCol.id}`,
        });
      }
    } else if (!vol && it.qty !== undefined && it.qty !== null) {
      if (Number.isFinite(it.qty)) {
        dto.overrideQty = it.qty;
        dto.reason = "next-direct-qty";
      } else {
        // Qty langsung tak berhingga bukan angka final: laporkan, jangan
        // kirim nominal rusak ke mesin sebagai pengganti diam-diam.
        builderIssues.push({
          id: it.id, sev: "error", code: "volume-row-invalid",
          msg: `qty langsung ${it.id} tidak sah (${String(it.qty)}) — tidak diterbitkan; perbaiki volume lalu hitung ulang`,
        });
      }
    }
    return dto;
  });

  const effRounding = effectiveRounding(project.info);
  const request: NextComputeRequest = {
    schemaVersion: NEXT_COMPUTE_SCHEMA_VERSION,
    projectId: project.id,
    info: {
      name: project.info.name,
      lokasi: project.info.lokasi,
      tahun: project.info.tahun,
      pemilik: project.info.pemilik,
      sumberHarga: project.info.sumberHarga,
      acuan: project.info.acuan,
    },
    master,
    local: {
      resources: (project.customResources ?? []).map((r) => snapshotResource(r, factor, "next-local", project)),
      analyses: (project.customAhsp ?? []).map((a) => snapshotAnalysis(a, "next-local")),
    },
    priceOv: { ...(project.priceOv ?? {}) },
    project: {
      name: project.info.name,
      address: project.info.lokasi,
      owner: project.info.pemilik,
      period: String(project.info.tahun),
      overhead: project.info.overhead || 0,
      profit: project.info.profit || 0,
      tax: project.info.ppn || 0,
      rounding: effRounding.multiple,
      roundDown: effRounding.roundDown,
      smkk: 0,
      items,
    },
  };
  return { request, builderIssues };
}

export interface VersionedSummary {
  /** A — subtotal sebelum pajak (direct + markup proyek sekali + smkk). */
  a: number;
  /** X — ppnExcluded kanonis (Token [NONPPN] pada Item.source; pra-markup). */
  x: number;
  dpp: number;
  ppnRate: number;
  pajak: number;
  /** Total sebelum pembulatan proyek (D pada rekap). */
  totalAkhir: number;
  /** Total sesudah pembulatan proyek kanonis (E pada rekap). */
  bulat: number;
  pembulatan: number;
  /** RAP basis komponen langsung kanonis. */
  rap: number;
  taxableItems: number;
  nonTaxItems: number;
  direct: number;
  markupAmount: number;
  totalBeforeRounding: number;
}

/** Peta respons kanonis (TS/Rust sama bentuknya) -> ringkasan tampil rekap/status/audit. */
export function summaryFromComputeSuccess(project: Project, response: NextComputeSuccess): VersionedSummary {
  let nonTaxItems = 0;
  let taxableItems = 0;
  for (const item of project.items) {
    if (item.type !== "item") continue;
    if (hasNonppnSource(item.source ?? "")) nonTaxItems++;
    else taxableItems++;
  }
  return {
    a: response.subtotal,
    x: response.ppnExcluded,
    dpp: response.taxBase,
    ppnRate: project.info.ppn || 0,
    pajak: response.taxAmount,
    totalAkhir: response.totalBeforeRounding,
    bulat: response.total,
    pembulatan: response.roundingApplied,
    rap: response.componentDirect,
    taxableItems,
    nonTaxItems,
    direct: response.direct,
    markupAmount: response.markupAmount,
    totalBeforeRounding: response.totalBeforeRounding,
  };
}
