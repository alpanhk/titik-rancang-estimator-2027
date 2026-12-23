// G4 Dokumen60 (ID 27–33): WBS, bar chart, Kurva S, jadwal material/tenaga/alat, rencana cash flow.
// Satu sumber data: compute()/activities()/sCurve() + activityResources/cashFlow (integration.ts).
// Tanpa total paralel; uang (Rp) boleh dijumlah, OH/crew tidak dicampur satuan lain.
import { activities, ahspCalc, ohpPct, projectResources, sCurve, type Act } from "../compute";
import { activityResources, calendarOf, cashFlow, fmtDate, weekDate, type ActivityResources } from "../integration";
import { kendaliO, resolveScheduleScope } from "../multiO7";
import { canonicalAnalysisForCode } from "../n3canonical";
import { canonDirectAmount, canonGroupAmount, canonItemAmount, descendantItemRows, doc, heldSection, itemRows, scl, sumidx, type ReportBuilder, type ReportCtx } from "./contract";

const clamp01 = (x: number): number => (isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
const fin0 = (v: number): number => (typeof v === "number" && isFinite(v) ? v : 0);
const weekOf = (ctx: ReportCtx): number => fin0(ctx.week) > 0 ? fin0(ctx.week) : 0;
const signRoleOf = (ctx: ReportCtx): string | undefined => {
  const s = ctx.p.info?.pemilik?.trim();
  return s ? s : undefined;
};
const leavesOf = (ctx: ReportCtx): Act[] => activities(ctx.p, weekOf(ctx)).filter((a) => !a.summary);
const infoDurasi = (ctx: ReportCtx): number => {
  const d = ctx.p.info?.durasi;
  return typeof d === "number" && isFinite(d) && d > 0 ? d : 0;
};
const maxEnd = (leaves: Act[]): number => leaves.reduce((m, a) => Math.max(m, fin0(a.end)), 0);
/** Minggu bar/item 0..durasi-1; durasi info 0 -> ikut aktivitas terpanjang. Selalu >= 1 kolom. */
const barWeekCount = (ctx: ReportCtx, leaves: Act[]): number => {
  const d = infoDurasi(ctx);
  const n = d > 0 ? Math.ceil(d) : Math.ceil(maxEnd(leaves));
  return Math.max(1, n);
};
/** t terakhir Kurva S (baris 0..t); durasi info 0 -> ceil(end terpanjang). */
const curveLastT = (ctx: ReportCtx, leaves: Act[]): number => {
  const d = infoDurasi(ctx);
  return d > 0 ? Math.floor(d) : Math.ceil(maxEnd(leaves));
};
const overlapW = (a: Act, w: number): number => Math.max(0, Math.min(fin0(a.end), w + 1) - Math.max(fin0(a.start), w));
/** Share aktivitas pada minggu w: overlap/durasi; durasi 0 -> penuh di minggu floor(start) (tidak hilang, bukan NaN). */
const shareAt = (a: Act, w: number): number => {
  const dur = fin0(a.end) - fin0(a.start);
  if (dur > 1e-9) return overlapW(a, w) / dur;
  return Math.floor(Math.max(0, fin0(a.start))) === w ? 1 : 0;
};
const hasUsableAhsp = (ctx: ReportCtx): boolean =>
  itemRows(ctx.c).some((r) => {
    if (!r.ahsp) return false;
    const calc = ahspCalc(r.ahsp, ohpPct(ctx.p), ctx.p.priceOv, ctx.p);
    return !!calc && calc.lines.length > 0;
  });

/** Komponen sumber daya kanonis per aktivitas (pembagi komponen diterapkan mesin kanonis). */
function canonActivityResources(ctx: ReportCtx, activityId: string): ActivityResources | undefined {
  if (!ctx.canon?.request) return undefined;
  const actRow = ctx.c.byId.get(activityId);
  if (!actRow) return undefined;
  const desc = actRow.type === "item" ? [actRow] : descendantItemRows(ctx.c, actRow);
  const resById = new Map(projectResources(ctx.p).map((r) => [r.id, r]));
  let laborOH = 0, material = 0, equipment = 0, direct = 0;
  for (const r of desc) {
    direct += canonDirectAmount(ctx, r);
    if (!r.ahsp) continue;
    const calc = canonicalAnalysisForCode(ctx.canon.request, r.ahsp);
    if (!calc) continue;
    for (const l of calc.lines) {
      const kind = resById.get(l.code)?.kind;
      const effCoef = l.divisor !== 0 ? l.coef / l.divisor : l.coef;
      if (kind === "upah") laborOH += r.volume * effCoef;
      else if (kind === "bahan") material += r.volume * l.amount;
      else if (kind === "alat") equipment += r.volume * l.amount;
    }
  }
  return { laborOH, material, equipment, direct, items: desc.length };
}

interface WeeklySeries { values: number[]; fallback: boolean }
/** Distribusi linear per minggu (pola resourceHistogram). Tanpa daun terjadwal: item AHSP dibagi merata ke horizon (trace asumsi). */
function weeklySeries(ctx: ReportCtx, pick: (r: ActivityResources) => number): WeeklySeries {
  const leaves = leavesOf(ctx);
  const fallback = leaves.length === 0;
  const d = infoDurasi(ctx);
  const n = fallback
    ? Math.max(1, Math.ceil(d))
    : Math.max(1, Math.ceil(Math.max(d, maxEnd(leaves))));
  const values = new Array<number>(n).fill(0);
  if (!fallback) {
    for (const a of leaves) {
      const total = fin0(pick(canonActivityResources(ctx, a.id) ?? activityResources(ctx.p, ctx.c, a.id)));
      if (!total) continue;
      for (let w = 0; w < n; w++) values[w] += total * shareAt(a, w);
    }
  } else {
    const share = 1 / n;
    for (const r of itemRows(ctx.c)) {
      const total = fin0(pick(canonActivityResources(ctx, r.id) ?? activityResources(ctx.p, ctx.c, r.id)));
      if (!total) continue;
      for (let w = 0; w < n; w++) values[w] += total * share;
    }
  }
  return { values, fallback };
}
const weeklyTraces = (fallback: boolean, what: string): string[] => [
  `${what} per minggu = Σ activityResources(daun) × overlap([start,end),[w,w+1))/durasi — distribusi linear dalam aktivitas (pola resourceHistogram integration.ts); aktivitas durasi 0 dibebankan penuh pada minggu mulainya agar tidak hilang/tidak NaN.`,
  ...(fallback
    ? ["Tanpa aktivitas terjadwal: kebutuhan sumber daya item didistribusikan linear merata ke seluruh minggu horizon apa adanya (asumsi dinyatakan di sini; bukan jadwal CPM)."]
    : []),
];

// ---------- 27 WBS ----------
const wbs: ReportBuilder = (ctx) => {
  const { c } = ctx;
  const title = "WBS";
  const purpose = "Struktur rincian kerja dari bab sampai item beserta kode WBS, ID item, dan bobot biaya tiap baris.";
  if (!c.rows.length || c.nItems === 0) {
    const msg = "Belum ada pekerjaan pada RAB — struktur WBS kosong. Isi bab/subbab dan pekerjaan terlebih dahulu, lalu laporan ini dapat diterbitkan.";
    return doc(ctx, "27", title, "Pelaksanaan", purpose, [heldSection(title, msg)], { blockers: [msg], signRole: signRoleOf(ctx) });
  }
  const total = ctx.canon ? fin0(ctx.sum.a) : fin0(c.total);
  const rows = c.rows.map((r) => {
    const amt = canonGroupAmount(ctx, r);
    const bobot = total > 0 ? (amt / total) * 100 : null;
    // ID internal (Row.id) tidak dicetak di bagian klien; kolom Kode hanya kode pekerjaan pengguna.
    return [r.no, r.path, r.name, r.level, r.item.code ?? "", amt, bobot];
  });
  const topIdx = c.rows.flatMap((r, i) => (r.level === 0 ? [i] : []));
  const blockers = total > 0
    ? []
    : ["Total biaya proyek masih Rp0 sehingga bobot biaya (%) tidak dapat dihitung — periksa volume dan harga satuan/AHSP pekerjaan, lalu terbitkan ulang laporan ini."];
  return doc(ctx, "27", title, "Pelaksanaan", purpose, [{
    title,
    columns: [
      { label: "No" },
      { label: "Kode WBS" },
      { label: "Uraian" },
      { label: "Level", kind: "num" },
      { label: "Kode" },
      { label: "Jumlah (Rp)", kind: "money", unit: "Rp" },
      { label: "Bobot biaya (%)", kind: "pct", unit: "%" },
    ],
    rows,
    foot: [["Total proyek", "", "", "", "", sumidx(total, 5, topIdx), ""]],
  }], {
    blockers,
    signRole: signRoleOf(ctx),
    traces: [
      "Sumber baris: c.rows hasil compute() apa adanya (pohon bab/sub/item); Kode WBS = Row.path, Level = Row.level.",
      "ID internal baris (Row.id) sengaja tidak dicetak di bagian klien; kolom Kode hanya memuat kode pekerjaan pengguna bila ada. ID tetap tersimpan di data proyek dan tersedia untuk lampiran audit.",
      "Jumlah (Rp) = Row.total (agregat kelompok sudah dihitung compute(); item = volume × harga satuan) — bukan hitung ulang. Bobot biaya = Row.total / c.total × 100 sebagai nilai cache domain (penyebut total proyek compute()); footer Total proyek = SUM baris level-0 (sumidx) agar tidak menumpuk bab+item.",
    ],
  });
};

// ---------- 28 Time schedule bar chart ----------
const barChart: ReportBuilder = (ctx) => {
  const title = "Time schedule bar chart";
  const purpose = "Bar chart jadwal aktivitas daun per minggu berdasarkan mulai, selesai, dan durasi aktivitasnya.";
  const leaves = leavesOf(ctx);
  if (!leaves.length) {
    const msg = "Belum ada aktivitas terjadwal — buat jadwal dari WBS di panel Jadwal/Planning & CPM (jadwal per bab/subbab daun) terlebih dahulu, lalu bar chart dapat ditampilkan.";
    return doc(ctx, "28", title, "Pelaksanaan", purpose, [heldSection(title, msg)], { blockers: [msg], signRole: signRoleOf(ctx) });
  }
  const n = barWeekCount(ctx, leaves);
  const columns = [
    { label: "Aktivitas" },
    { label: "Mulai", kind: "date" as const },
    { label: "Selesai", kind: "date" as const },
    { label: "Durasi (minggu)", kind: "num" as const, unit: "minggu" },
    ...Array.from({ length: n }, (_, w) => ({ label: `Minggu ${w}` })),
  ];
  const rows = leaves.map((a) => [
    a.row.name,
    fmtDate(weekDate(ctx.p, fin0(a.start))),
    fmtDate(weekDate(ctx.p, fin0(a.end), true)),
    fin0(a.end) - fin0(a.start),
    ...Array.from({ length: n }, (_, w) => (shareAt(a, w) > 0 ? "█" : "")),
  ]);
  return doc(ctx, "28", title, "Pelaksanaan", purpose, [{
    title,
    note: `Matriks minggu 0–${n - 1}: "█" bila aktivitas menutupi sebagian minggu itu (overlap).`,
    columns,
    rows,
  }], {
    signRole: signRoleOf(ctx),
    traces: [
      "Sumber aktivitas: activities(p, weekLaporan) daun (!summary) — hanya bab/subbab yang memiliki sched pada p.sched; summary induk tidak digambar ulang.",
      `Tanggal dari kalender proyek: Mulai = fmtDate(weekDate(start)), Selesai = fmtDate(weekDate(end, true)) (konvensi laporan schedule lama); jumlah kolom minggu = info.durasi (${infoDurasi(ctx) || "0 → ceil(end aktivitas terpanjang)"}), indeks minggu 0-based.`,
      "Sel matriks \"█\" teks biasa bila overlap [start,end) ∩ [w,w+1) > 0; aktivitas durasi 0 terisi pada minggu floor(start).",
    ],
  });
};

// ---------- 29 Kurva S rencana aktual ----------
const sCurveReport: ReportBuilder = (ctx) => {
  const title = "Kurva S rencana aktual";
  const purpose = "Kurva S kumulatif rencana dan aktual per minggu beserta nilai rencana (PV) dalam rupiah.";
  // Cakupan ditafsirkan sekali di sumber yang sama dengan pemilih UI dan panel
  // Kendali (multiO7.resolveScheduleScope): "aktif" memakai jalur RAB aktif lama,
  // cakupan lain memakai kurva lintas RAB, dan nilai tak dikenal ditahan dengan
  // alasan — tidak jatuh diam-diam ke RAB aktif.
  const scope = ctx.p.multiRab ? resolveScheduleScope(ctx.p, ctx.scheduleScope) : null;
  if (scope?.error) {
    return doc(ctx, "29", title, "Pelaksanaan", purpose, [heldSection(title, scope.error)], { blockers: [scope.error] });
  }
  if (scope && scope.mode !== "aktif") {
    const k = kendaliO(ctx.p, scope.rootId !== undefined ? { rootId: scope.rootId } : {});
    const blockers = k.issues.filter((i) => i.level === "error").map((i) => i.message);
    if (!k.sheets.some((sheet) => sheet.activities > 0 && sheet.startDate)) blockers.push("Tidak ada RAB terjadwal dengan kalender yang sah.");
    const coverage = k.coverage;
    const missing = coverage.flatMap(c => c.unscheduledItems.map(item => [c.path, item.name, item.amount, item.reason]));
    return doc(ctx, "29", title, "Pelaksanaan", purpose, [{
      title: `${scope.buildingName ?? "Seluruh proyek"} — Kurva S lintas RAB`,
      note: "Bobot berdasarkan nilai RAB dalam cakupan sebelum PPN. Minggu mengikuti kalender cakupan; PV menunjukkan biaya langsung terjadwal. Pekerjaan belum terjadwal tidak diberi durasi otomatis.",
      columns: [{ label: "Minggu", kind: "num" }, { label: "Tanggal mulai", kind: "date" }, { label: "Rencana kumulatif", kind: "pct" }, { label: "Aktual kumulatif", kind: "pct" }, { label: "PV kumulatif", kind: "money" }],
      rows: k.points.map(pt => [pt.week, pt.startDate, pt.planPct, pt.progressPct, pt.planCost]),
    }, {
      title: "Cakupan jadwal per RAB (biaya langsung)",
      columns: [{ label: "RAB" }, { label: "Anggaran", kind: "money" }, { label: "Terjadwal", kind: "money" }, { label: "Belum terjadwal", kind: "money" }, { label: "Pekerjaan belum terjadwal", kind: "num" }],
      rows: coverage.map(c => [c.path, c.budget, c.scheduled, c.unscheduled, c.unscheduledItems.length]),
    }, ...(missing.length ? [{
      title: "Pekerjaan belum terjadwal",
      columns: [{ label: "RAB" }, { label: "Pekerjaan" }, { label: "Biaya langsung", kind: "money" as const }, { label: "Alasan" }],
      rows: missing,
    }] : [])], { blockers, signRole: signRoleOf(ctx), traces: k.issues.map(i => i.message) });
  }
  const leaves = leavesOf(ctx);
  if (!leaves.length) {
    const msg = "Belum ada aktivitas terjadwal — buat jadwal dari WBS di panel Jadwal/Planning & CPM terlebih dahulu, lalu kurva S dapat dihitung.";
    return doc(ctx, "29", title, "Pelaksanaan", purpose, [heldSection(title, msg)], { blockers: [msg], signRole: signRoleOf(ctx) });
  }
  const wk = weekOf(ctx);
  const last = curveLastT(ctx, leaves);
  const planS = sCurve(ctx.p, wk);
  const totBill = leaves.reduce((s, a) => s + canonItemAmount(ctx, a.row), 0);
  const planPct = (t: number): number => {
    // Bila konteks kanonis ada, bobot rencana adalah jumlah kanonis teralokasi (sCurve legacy
    // berbobot total lama) — jalur fallback di bawah tetap dipakai untuk semua t.
    const fromS = ctx.canon ? undefined : planS[t];
    if (typeof fromS === "number" && isFinite(fromS)) return fromS;
    // Perluasan pola sCurve yang persis sama bila info.durasi = 0 (sCurve domain berhenti di t=0).
    return totBill > 0
      ? (leaves.reduce((s, a) => s + canonItemAmount(ctx, a.row) * clamp01((t - fin0(a.start)) / Math.max(1, fin0(a.end) - fin0(a.start))), 0) / totBill) * 100
      : 0;
  };
  const pvAt = (t: number): number =>
    leaves.reduce((s, a) => s + canonDirectAmount(ctx, a.row) * clamp01((t - fin0(a.start)) / Math.max(1, fin0(a.end) - fin0(a.start))), 0);
  const actualPct = (t: number): number => {
    // Progres efektif dibatasi minggu laporan (min(t, wk)) — opname sesudah minggu laporan tidak bocor ke kurva.
    const acts = activities(ctx.p, Math.min(t, wk)).filter((a) => !a.summary);
    const tot = acts.reduce((s, a) => s + canonItemAmount(ctx, a.row), 0);
    return tot > 0 ? (acts.reduce((s, a) => s + canonItemAmount(ctx, a.row) * fin0(a.prog), 0) / tot) : 0;
  };
  const rows = Array.from({ length: last + 1 }, (_, t) => [
    t,
    planPct(t),
    actualPct(t),
    pvAt(t),
  ]);
  return doc(ctx, "29", title, "Pelaksanaan", purpose, [{
    title,
    note: "Cakupan: RAB aktif. Rencana didistribusikan secara linear dalam aktivitas; tanpa progres aktual, aktual tampil 0%.",
    columns: [
      { label: "Minggu", kind: "num" },
      { label: "Rencana (% kumulatif)", kind: "pct", unit: "%" },
      { label: "Aktual (% kumulatif)", kind: "pct", unit: "%" },
      { label: "Rencana Rp (PV)", kind: "money", unit: "Rp" },
    ],
    rows,
    foot: [["Total rencana (PV akhir)", "", "", pvAt(last)]],
  }], {
    signRole: signRoleOf(ctx),
    traces: [
      "Rencana % kumulatif = sCurve(p) per minggu t=0..durasi (bila info.durasi 0, horizon mengikuti aktivitas terpanjang dengan rumus identik): Σ row.total×clamp01((t-start)/max(1,durasi-aktivitas)) / Σ row.total daun ×100 — distribusi linear dalam aktivitas.",
      `Aktual % pada minggu t memakai progres efektif activities(p, min(t, mingguLaporan=${wk})) (register opname ≤ minggu itu, fallback progres lama), dibobot row.total daun; tanpa progres aktual >0 nilainya 0 jujur, tidak meniru kurva rencana.`,
      "Rencana Rp (PV) = Σ row.totalDirect daun × clamp01((t-start)/max(1,durasi)) — basis biaya langsung/RAP daun (pola earnedValue.pv di integration.ts), nilai cache domain per minggu (PV kumulatif, bukan SUM kolom).",
    ],
  });
};

// ---------- 30/31/32 Jadwal sumber daya mingguan ----------
function weeklyReport(
  ctx: ReportCtx,
  id: string,
  title: string,
  purpose: string,
  metric: "material" | "laborOH" | "equipment",
): ReturnType<ReportBuilder> {
  const labelMingguan = metric === "material" ? "Jadwal material" : metric === "laborOH" ? "Jadwal tenaga" : "Jadwal alat";
  const blockerMsg = `Belum ada AHSP yang terpakai pada pekerjaan proyek — ${labelMingguan.toLowerCase()} tidak dapat dihitung tanpa analisa harga satuan. Pilih kode AHSP pada pekerjaan (panel Database/RAB), lalu terbitkan ulang laporan ini.`;
  if (!hasUsableAhsp(ctx)) {
    return doc(ctx, id, title, "Pelaksanaan", purpose, [heldSection(title, blockerMsg)], { blockers: [blockerMsg], signRole: signRoleOf(ctx) });
  }
  const series = weeklySeries(ctx, (r) => fin0(r[metric]));
  const perDay = Math.max(1, calendarOf(ctx.p).workdays.length || 1);
  const total = series.values.reduce((s, v) => s + fin0(v), 0);
  const traces = weeklyTraces(series.fallback, metric === "laborOH"
    ? "Tenaga (OH) dari activityResources(daun).laborOH"
    : metric === "material"
      ? "Material (Rp bahan) dari activityResources(daun).material"
      : "Alat (Rp) dari activityResources(daun).equipment");

  if (metric === "laborOH") {
    const rows = series.values.map((v, w) => [w, fin0(v), fin0(v) / perDay]);
    return doc(ctx, id, title, "Pelaksanaan", purpose, [{
      title,
      columns: [
        { label: "Minggu", kind: "num" },
        { label: "Tenaga kerja (OH)", kind: "num", unit: "OH" },
        { label: "Crew indikasi (orang)", kind: "num", unit: "orang" },
      ],
      rows,
      foot: [["Total tenaga kerja", scl(total, 1), ""]],
    }], {
      signRole: signRoleOf(ctx),
      traces: [
        ...traces,
        `Crew indikasi per minggu = OH minggu itu / hari kerja kalender (${perDay} hari dari calendarOf().workdays) — pola resourceHistogram.crew; crew mingguan adalah rata-rata orang dan TIDAK dijumlahkan ke footer.`,
      ],
    });
  }
  const isMaterial = metric === "material";
  const rows = series.values.map((v, w) => [w, fin0(v)]);
  return doc(ctx, id, title, "Pelaksanaan", purpose, [{
    title,
    columns: [
      { label: "Minggu", kind: "num" },
      { label: isMaterial ? "Material (Rp)" : "Alat (Rp)", kind: "money", unit: "Rp" },
    ],
    rows,
    foot: [[isMaterial ? "Total material" : "Total alat", scl(total, 1)]],
  }], { signRole: signRoleOf(ctx), traces });
}

const materialSchedule: ReportBuilder = (ctx) =>
  weeklyReport(ctx, "30", "Jadwal material", "Kebutuhan biaya material per minggu dari distribusi linear komponen bahan AHSP aktivitas.", "material");
const laborSchedule: ReportBuilder = (ctx) =>
  weeklyReport(ctx, "31", "Jadwal tenaga", "Kebutuhan tenaga kerja (OH) per minggu beserta indikasi crew dari kalender proyek.", "laborOH");
const equipmentSchedule: ReportBuilder = (ctx) =>
  weeklyReport(ctx, "32", "Jadwal alat", "Kebutuhan biaya peralatan per minggu dari distribusi linear komponen alat AHSP aktivitas.", "equipment");

// ---------- 33 Rencana cash flow ----------
const cashFlowReport: ReportBuilder = (ctx) => {
  const title = "Rencana cash flow";
  const purpose = "Rencana arus kas mingguan (planned) beserta kumulatifnya berdasarkan biaya langsung aktivitas terjadwal.";
  if (!leavesOf(ctx).length) {
    const msg = "Belum ada aktivitas terjadwal — buat jadwal dari WBS di panel Jadwal/Planning & CPM terlebih dahulu, lalu rencana cash flow dapat dihitung.";
    return doc(ctx, "33", title, "Pelaksanaan", purpose, [heldSection(title, msg)], { blockers: [msg], signRole: signRoleOf(ctx) });
  }
  const weeks = cashFlow(ctx.p, ctx.canon ? { directOf: (r) => canonDirectAmount(ctx, r) } : undefined);
  let cum = 0;
  const rows = weeks.map((w) => {
    cum += fin0(w.planned);
    return [w.week, fin0(w.planned), cum];
  });
  const rap = fin0(ctx.sum.rap);
  return doc(ctx, "33", title, "Pelaksanaan", purpose, [{
    title,
    columns: [
      { label: "Minggu", kind: "num" },
      { label: "Rencana (planned)", kind: "money", unit: "Rp" },
      { label: "Kumulatif rencana (Rp)", kind: "money", unit: "Rp" },
    ],
    rows,
    foot: [["Total rencana (RAP proyek)", scl(rap, 1), rap]],
  }], {
    signRole: signRoleOf(ctx),
    terbilang: rap,
    traces: [
      "Planned per minggu = cashFlow(p).planned (integration.ts): Σ row.totalDirect daun × overlap(minggu)/durasi — basis biaya langsung, horizon mengikuti durasi/akhir aktivitas domain.",
      "Kumulatif rencana = jumlah berjalan planned pada baris ini (bukan CashWeek.cumulative yang merupakan neto pembayaran−aktual).",
      "Footer total = summarize().rap (= compute().totalDirect proyek). Bila masih ada pekerjaan di luar aktivitas terjadwal, jumlah planned daun terjadwal dapat lebih kecil dari footer RAP — selisih itu pekerjaan tak terjadwal, bukan angka hilang.",
    ],
  });
};

export const G4: Record<string, ReportBuilder> = {
  "27": wbs,
  "28": barChart,
  "29": sCurveReport,
  "30": materialSchedule,
  "31": laborSchedule,
  "32": equipmentSchedule,
  "33": cashFlowReport,
};
