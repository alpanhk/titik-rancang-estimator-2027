// G6 Dokumen60 (ID 44–50): CPM, Resource Histogram, Biaya rencana aktual, EVM,
// Proyeksi biaya akhir, Cash flow aktual, Final Account.
// Satu sumber: fungsi domain integration.ts/compute.ts apa adanya — tanpa total paralel.
import { activities } from "../compute";
import { cashFlow, criticalPath, fmtDate, resourceHistogram, weekDate } from "../integration";
import { evmAcTrace, evmAt, evmBasisTrace, type AcSource } from "../evm";
import {
  canonDirectAmount,
  canonItemAmount,
  dcell,
  doc,
  heldSection,
  num,
  pctcell,
  pctOf,
  scl,
  sumOf,
  type Cell,
  type ReportBuilder,
  type ReportCtx,
  type Section,
} from "./contract";

const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const dateOf = (ctx: ReportCtx, week: number, end = false): string => fmtDate(weekDate(ctx.p, week, end));
const leavesAt = (ctx: ReportCtx, week?: number) => activities(ctx.p, week).filter((a) => !a.summary);
const canonOpts = (ctx: ReportCtx) => ctx.canon ? { totalOf: (r: (typeof ctx.c.rows)[number]) => canonItemAmount(ctx, r), directOf: (r: (typeof ctx.c.rows)[number]) => canonDirectAmount(ctx, r) } : undefined;
const money = (label: string) => ({ label, kind: "money" as const });
// Sel turunan hanya diberi formula bila nilainya terukur. Nilai hilang tetap teks "—"
// (bukan formula IF(...,0,...) yang di Excel berubah menjadi 0 dan berbeda dari layar).
const dcellOrDash = (v: number | null, i: number, j: number): Cell => (v == null ? "—" : dcell(v, i, j));
const pctcellOrDash = (v: number | null, i: number, j: number): Cell => (v == null ? "—" : pctcell(v, i, j));
const acSourceText = (s: AcSource): string =>
  s === "actualEntries" ? "entri bertanggal" : s === "legacy" ? "biaya lama" : s === "campuran" ? "keduanya" : "tidak ada";

// ---------- 44 CPM ----------
const report44: ReportBuilder = (ctx) => {
  const { p, c } = ctx;
  const cpm = criticalPath(p);
  const leaves = leavesAt(ctx);
  const traces = [
    `CPM: criticalPath(p) atas ${leaves.length} aktivitas daun terjadwal; tanggal dari kalender p.schedule.calendar via weekDate/fmtDate.`,
    `Durasi proyek CPM = finish criticalPath (${r3(cpm.finish)} minggu); durasi rencana p.info.durasi = ${p.info.durasi} minggu.`,
  ];
  const blockers = cpm.errors.map(
    (e) => `CPM ditahan: ${e} Perbaiki dependensi siklus pada jadwal; aktivitas siklus mempertahankan tanggal manual.`,
  );
  if (!leaves.length) {
    return doc(ctx, "44", "CPM", "Pengendalian", "Jadwal CPM per aktivitas daun: ES/EF/LS/LF, float, jalur kritis, dan durasi proyek.",
      [heldSection("CPM ditahan", "Belum ada aktivitas terjadwal daun — buat jadwal dari WBS dan isi p.sched lebih dulu.")],
      { blockers: [...blockers, "Belum ada aktivitas terjadwal daun (p.sched kosong pada baris group) — buat jadwal lebih dulu."], traces });
  }
  const deps = p.schedule?.dependencies ?? [];
  if (!deps.length) traces.push("Tanpa dependensi: ES/EF dari tanggal manual p.sched; criticalPath menandai tidak ada aktivitas kritis (critical hanya bila ada dependensi).");
  const rows = leaves.map((a) => {
    const n = cpm.nodes.get(a.id);
    const es = r3(n?.es ?? a.start), ef = r3(n?.ef ?? a.end), ls = r3(n?.ls ?? a.start), lf = r3(n?.lf ?? a.end);
    return [
      a.row.name,
      a.row.no,
      r3(a.end - a.start),
      es, ef, ls, lf,
      r3(n?.float ?? 0),
      n?.critical ? "Kritis" : "—",
      dateOf(ctx, es),
      dateOf(ctx, ef, true),
    ];
  });
  const criticalSorted = [...cpm.nodes.values()].filter((n) => n.critical)
    .sort((x, y) => x.es - y.es || String(c.byId.get(x.id)?.no ?? "").localeCompare(String(c.byId.get(y.id)?.no ?? "")));
  const criticalPathText = criticalSorted.length
    ? criticalSorted.map((n) => `${c.byId.get(n.id)?.no ?? ""} ${c.byId.get(n.id)?.name ?? n.id}`).join(" → ")
    : "— (tidak ada jalur kritis; CPM menandai kritis hanya bila ada dependensi)";
  const sections: Section[] = [
    {
      title: "CPM per aktivitas daun",
      note: "ES/EF hitung maju minggu proyek; LS/LF hitung mundur dari finish CPM. Float = LS − ES.",
      columns: [
        { label: "Aktivitas", kind: "text" }, { label: "WBS", kind: "text" },
        { label: "Durasi (mg)", unit: "minggu", kind: "num" },
        { label: "ES (mg)", unit: "minggu", kind: "num" }, { label: "EF (mg)", unit: "minggu", kind: "num" },
        { label: "LS (mg)", unit: "minggu", kind: "num" }, { label: "LF (mg)", unit: "minggu", kind: "num" },
        { label: "Float (mg)", unit: "minggu", kind: "num" }, { label: "Status", kind: "text" },
        { label: "Mulai (ES)", kind: "date" }, { label: "Selesai (EF)", kind: "date" },
      ],
      rows,
    },
    {
      title: "Ringkasan CPM",
      columns: [{ label: "Uraian", kind: "text" }, { label: "Nilai", kind: "text" }],
      rows: [
        ["Durasi proyek CPM (minggu selesai)", r3(cpm.finish)],
        ["Durasi rencana proyek p.info.durasi (minggu)", p.info.durasi],
        ["Aktivitas daun terjadwal", leaves.length],
        ["Aktivitas kritis", criticalSorted.length],
        ["Jalur kritis (urut ES)", criticalPathText],
        ["Dependensi terjadwal", deps.length],
      ],
    },
  ];
  return doc(ctx, "44", "CPM", "Pengendalian", "Jadwal CPM per aktivitas daun: ES/EF/LS/LF, float, jalur kritis, dan durasi proyek.",
    sections, { blockers, traces });
};

// ---------- 45 Resource Histogram ----------
const report45: ReportBuilder = (ctx) => {
  const hist = resourceHistogram(ctx.p, canonOpts(ctx));
  const leaves = leavesAt(ctx);
  const traces = [
    "Resource Histogram: resourceHistogram(p) — laborOH per aktivitas dari activityResources (komponen upah AHSP × volume, dibagi prorata overlap minggu), crew = laborOH / hari kerja kalender.",
    "plannedCost = increment biaya langsung rencana (row.totalDirect) minggu ini; plannedValue = increment nilai rencana (row.total) minggu ini — bukan kumulatif; pengakumulasian hanya di ID 46.",
  ];
  if (!leaves.length) {
    return doc(ctx, "45", "Resource Histogram", "Pengendalian", "Kebutuhan tenaga (OH/regu) dan biaya rencana per minggu dari histogram sumber daya.",
      [heldSection("Resource Histogram ditahan", "Belum ada aktivitas terjadwal daun — buat jadwal dari WBS lebih dulu; histogram kosong tidak ditampilkan sebagai laporan.")],
      { blockers: ["Belum ada aktivitas terjadwal daun (p.sched kosong pada baris group) — buat jadwal lebih dulu."], traces });
  }
  const sections: Section[] = [{
    title: "Histogram sumber daya per minggu",
    note: "plannedValue pada baris ini adalah nilai minggu ini (increment).",
    columns: [
      { label: "Minggu ke-", kind: "num" }, { label: "Tanggal mulai", kind: "date" },
      { label: "Labor (OH)", unit: "OH", kind: "num" }, { label: "Regu rata-rata", unit: "orang", kind: "num" },
      money("Biaya langsung rencana (Rp/minggu)"), money("Nilai rencana plannedValue (Rp/minggu ini)"),
    ],
    rows: hist.map((w) => [w.week + 1, dateOf(ctx, w.week), w.laborOH, w.crew, w.plannedCost, w.plannedValue]),
    foot: [[
      "TOTAL", "",
      scl(sumOf(hist.map((w) => w.laborOH)), 2),
      "—",
      scl(sumOf(hist.map((w) => w.plannedCost)), 4),
      scl(sumOf(hist.map((w) => w.plannedValue)), 5),
    ]],
  }];
  return doc(ctx, "45", "Resource Histogram", "Pengendalian", "Kebutuhan tenaga (OH/regu) dan biaya rencana per minggu dari histogram sumber daya.",
    sections, { traces });
};

// ---------- 46 Biaya rencana aktual ----------
// Setiap baris = evmAt(p, w) pada minggu yang sama: PV/AC kumulatif baris w identik
// dengan laporan 47 untuk minggu w — tidak ada seri PV/AC paralel.
const report46: ReportBuilder = (ctx) => {
  const { p } = ctx;
  const leaves = leavesAt(ctx);
  const entries = (p.commercial?.actualEntries ?? []).filter(
    (x) => x && isFinite(x.week) && isFinite(x.amount),
  );
  const horizon = Math.max(
    1,
    Math.ceil(Math.max(p.info.durasi, ...leaves.map((a) => a.end))),
    ctx.week + 1,
    ...entries.map((x) => Math.floor(x.week) + 1),
  );
  const series = Array.from({ length: horizon }, (_, w) => evmAt(p, w));
  const atReport = series[Math.min(horizon - 1, Math.max(0, Math.floor(ctx.week)))];
  const traces = [
    "PV kumulatif per baris = earnedValue(p, minggu).pv pada basis biaya langsung yang sama dengan laporan 47 (bukan nilai kontrak termasuk OHP); AC kumulatif = earnedValue(p, minggu).ac (p.act legacy + actualEntries ≤ minggu via actualCostAt).",
    "Nomor minggu = INDEKS MINGGU DOMAIN 0-based yang sama dengan reportWeekOf/Status minggu dan parameter activities()/earnedValue()/actualCostAt() — bukan nomor minggu tampilan 1-based, sehingga entri minggu 28 tampil di baris 28.",
    `Baris minggu laporan (${atReport.week}) identik dengan laporan 47: PV Rp${atReport.pv}, AC Rp${atReport.ac}.`,
    evmBasisTrace(atReport),
    evmAcTrace(atReport),
  ];
  if (!leaves.length) {
    return doc(ctx, "46", "Biaya rencana aktual", "Pengendalian", "Perbandingan mingguan PV kumulatif rencana terhadap AC kumulatif aktual dari satu sumber biaya tercatat.",
      [heldSection("Biaya rencana aktual ditahan", "Belum ada aktivitas terjadwal daun — buat jadwal dari WBS lebih dulu.")],
      { blockers: ["Belum ada aktivitas terjadwal daun (p.sched kosong pada baris group) — buat jadwal lebih dulu."], traces });
  }
  const blockers: string[] = [];
  if (atReport.ac === 0) blockers.push("Belum ada biaya aktual tercatat pada minggu laporan — catat biaya aktual sebelum memakai perbandingan ini sebagai final.");
  const rows: Cell[][] = series.map((m, w) => {
    const prev = w ? series[w - 1] : null;
    return [
      w, dateOf(ctx, w),
      m.pv - (prev?.pv ?? 0), m.pv,
      m.ac - (prev?.ac ?? 0), m.ac,
      pctcellOrDash(pctOf(m.ac, m.pv), 5, 3),
      m.pv - m.ac,
    ];
  });
  const last = series[series.length - 1];
  const sections: Section[] = [{
    title: "PV kumulatif rencana vs AC kumulatif aktual per minggu (indeks minggu domain 0-based)",
    note: "PV dan AC tiap baris berasal dari modul EVM yang sama dengan laporan 47 pada minggu yang sama; basis biaya langsung/RAP.",
    columns: [
      { label: "Minggu (indeks domain)", kind: "num" }, { label: "Tanggal mulai", kind: "date" },
      money("PV minggu ini (Rp)"), money("PV kumulatif (Rp)"),
      money("AC minggu ini (Rp)"), money("AC kumulatif (Rp)"),
      { label: "AC thd PV kumulatif", unit: "%", kind: "pct" },
      money("Selisih PV−AC kumulatif (Rp)"),
    ],
    rows,
    foot: [[
      "TOTAL", "",
      scl(sumOf(rows.map((r) => r[2] as number)), 2), last.pv,
      scl(sumOf(rows.map((r) => r[4] as number)), 4), last.ac,
      "—", last.pv - last.ac,
    ]],
  }];
  return doc(ctx, "46", "Biaya rencana aktual", "Pengendalian", "Perbandingan mingguan PV kumulatif rencana terhadap AC kumulatif aktual dari satu sumber biaya tercatat.",
    sections, { blockers, traces });
};

// ---------- 47 EVM ----------
const report47: ReportBuilder = (ctx) => {
  const m = evmAt(ctx.p, ctx.week);
  const leaves = leavesAt(ctx, ctx.week);
  const traces = [
    `EVM: evmAt(p, minggu laporan ${m.week}) → earnedValue(p, ${m.week}) sekali; BAC/RAP dari Σ biaya langsung daun terjadwal (${leaves.length} daun); PV kumulatif linear, EV dari progres terpadu minggu laporan, AC dari actualCostAt aktivitas daun.`,
    evmBasisTrace(m),
    evmAcTrace(m),
    "Minggu laporan memakai indeks domain 0-based (reportWeekOf) yang sama dengan laporan 46 dan 48, bukan nomor minggu tampilan.",
    m.missing.length
      ? `Indikator tidak terukur (ditulis "—", bukan 1 atau 0): ${m.missing.map((x) => `${x.field} (${x.reason})`).join("; ")}.`
      : "Semua indikator EVM terukur pada minggu laporan.",
    "Pilihan rumus: CPI = EV/AC, SPI = EV/PV, TCPI = (BAC−EV)/(BAC−AC), EAC = BAC/CPI, ETC = maks(0, EAC−AC), VAC = BAC−EAC, forecast durasi = durasi/SPI; pembagi nol menghasilkan null (bukan fallback 1).",
    "Pembanding laporan lama: CommercialDoc EVM (control.tsx) menampilkan indikator yang sama; laporan evm lama (laporan.tsx) hanya subset tanpa CV/SV/VAC/TCPI/%selesai/%terpakai. Laporan ini menampilkan seluruhnya dari earnedValue yang sama.",
  ];
  if (!leaves.length) {
    return doc(ctx, "47", "EVM", "Pengendalian", "Indikator earned value pada minggu laporan: BAC, PV, EV, AC, CPI/SPI, varian, dan proyeksi awal EAC/ETC/VAC/TCPI.",
      [heldSection("EVM ditahan", "Belum ada aktivitas terjadwal daun — buat jadwal dari WBS lebih dulu.")],
      { blockers: ["Belum ada aktivitas terjadwal daun (p.sched kosong pada baris group) — EVM tidak dapat dihitung."], traces });
  }
  const blockers: string[] = [];
  if (m.ac === 0) blockers.push("AC = 0 pada minggu laporan — CPI dan TCPI tidak terukur; catat biaya aktual lebih dulu sebelum final.");
  if (m.bac === 0) blockers.push("BAC/RAP = 0 — tidak ada nilai rencana aktivitas terjadwal; periksa jadwal dan harga pekerjaan.");
  const detail: [string, number | string, string][] = [
    ["BAC (RAP)", m.bac, "Rp — Σ biaya langsung daun terjadwal (basis RAP)"],
    ["PV (planned value)", m.pv, "Rp — kumulatif rencana linear s.d. minggu laporan"],
    ["EV (earned value)", m.ev, "Rp — Σ biaya langsung × progres terpadu"],
    ["AC (actual cost)", m.ac, `Rp — biaya aktual aktivitas daun pada minggu laporan (sumber: ${acSourceText(m.acSource)})`],
    ["CPI", m.cpiMeasured ?? "—", "EV / AC (— bila AC = 0)"],
    ["SPI", m.spiMeasured ?? "—", "EV / PV (— bila PV = 0)"],
    ["CV", m.cv, "Rp — EV − AC"],
    ["SV", m.sv, "Rp — EV − PV"],
    ["EAC", m.eacMeasured ?? "—", "Rp — BAC / CPI (— bila CPI tidak terukur)"],
    ["ETC", m.etcMeasured ?? "—", "Rp — maks(0, EAC − AC)"],
    ["VAC", m.vacMeasured ?? "—", "Rp — BAC − EAC"],
    ["TCPI", m.tcpiMeasured ?? "—", "(BAC − EV) / (BAC − AC) (— bila BAC = AC)"],
    ["% selesai", m.pctCompleteMeasured ?? "—", "% — EV / BAC"],
    ["% terpakai", m.pctSpentMeasured ?? "—", "% — AC / BAC"],
    ["Forecast durasi", m.forecastMeasured ?? "—", "minggu — durasi rencana / SPI (— bila SPI tidak terukur)"],
    ["Minggu laporan", m.week, "indeks minggu domain 0-based (sama dengan Status minggu)"],
    ["Sumber AC", acSourceText(m.acSource), "entri bertanggal | biaya lama | keduanya | tidak ada"],
    ["Data hilang", m.missing.length ? m.missing.map((x) => x.field).join(", ") : "tidak ada", "indikator yang ditulis “—” beserta alasan pada jejak audit"],
  ];
  const sections: Section[] = [
    {
      title: `Indikator EVM (minggu laporan ${m.week})`,
      columns: [
        money("BAC (Rp)"), money("PV (Rp)"), money("EV (Rp)"), money("AC (Rp)"),
        { label: "CPI", kind: "num" }, { label: "SPI", kind: "num" },
        money("CV (Rp)"), money("SV (Rp)"), money("EAC (Rp)"), money("ETC (Rp)"), money("VAC (Rp)"),
        { label: "TCPI", kind: "num" },
        { label: "% selesai", unit: "%", kind: "pct" }, { label: "% terpakai", unit: "%", kind: "pct" },
        { label: "Forecast durasi (mg)", unit: "minggu", kind: "num" },
      ],
      rows: [[
        m.bac, m.pv, m.ev, m.ac,
        dcellOrDash(m.cpiMeasured, 2, 3), dcellOrDash(m.spiMeasured, 2, 1),
        m.cv, m.sv,
        m.eacMeasured ?? "—", m.etcMeasured ?? "—", m.vacMeasured ?? "—", m.tcpiMeasured ?? "—",
        pctcellOrDash(m.pctCompleteMeasured, 2, 0), pctcellOrDash(m.pctSpentMeasured, 3, 0),
        m.forecastMeasured ?? "—",
      ]],
    },
    {
      title: "Uraian indikator EVM",
      columns: [{ label: "Indikator", kind: "text" }, { label: "Nilai", kind: "num" }, { label: "Rumus / sumber", kind: "text" }],
      rows: detail.map(([a, b, c]) => [a, b, c]),
    },
  ];
  return doc(ctx, "47", "EVM", "Pengendalian", "Indikator earned value pada minggu laporan: BAC, PV, EV, AC, CPI/SPI, varian, dan proyeksi awal EAC/ETC/VAC/TCPI.",
    sections, { blockers, traces });
};

// ---------- 48 Proyeksi biaya akhir ----------
const report48: ReportBuilder = (ctx) => {
  const m = evmAt(ctx.p, ctx.week);
  const leaves = leavesAt(ctx, ctx.week);
  const cpiV = m.cpiMeasured;
  const eac1 = m.eacMeasured; // BAC/CPI
  const eac2 = m.ac + (m.bac - m.ev); // AC+(BAC-EV)
  const etc1 = m.etcMeasured;
  const vac1 = m.vacMeasured;
  const etc2 = eac2 - m.ac;
  const vac2 = m.bac - eac2;
  const tcpiV = m.tcpiMeasured;
  const traces = [
    `Proyeksi biaya akhir dari EVM minggu laporan ${m.week} (evmAt → earnedValue(p, ${m.week}) sekali); EAC varian 1 = BAC/CPI, varian 2 = AC+(BAC−EV), keduanya tampil berlabel rumus.`,
    evmBasisTrace(m),
    evmAcTrace(m),
    "Pilihan rumus EAC: varian utama BAC/CPI (dipakai ETC/VAC utama), pembanding AC+(BAC−EV); tidak ada pemilihan otomatis diam-diam.",
    "Minggu laporan memakai indeks domain 0-based (reportWeekOf) yang sama dengan laporan 46 dan 47.",
    m.missing.length
      ? `Indikator tidak terukur (ditulis "—"): ${m.missing.map((x) => `${x.field} (${x.reason})`).join("; ")}.`
      : "Semua komponen proyeksi terukur pada minggu laporan.",
  ];
  if (!leaves.length) {
    return doc(ctx, "48", "Proyeksi biaya akhir", "Pengendalian", "Proyeksi biaya akhir proyek dari EVM dengan dua varian rumus EAC berlabel.",
      [heldSection("Proyeksi biaya akhir ditahan", "Belum ada aktivitas terjadwal daun — buat jadwal dari WBS lebih dulu.")],
      { blockers: ["Belum ada aktivitas terjadwal daun (p.sched kosong pada baris group) — proyeksi tidak dapat dihitung."], traces });
  }
  const blockers: string[] = [];
  if (m.ac === 0) blockers.push("AC = 0 — belum ada biaya aktual; proyeksi aktual ditahan, catat biaya aktual lebih dulu.");
  if (m.bac === 0) blockers.push("BAC/RAP = 0 — tidak ada nilai rencana aktivitas terjadwal; proyeksi tidak dapat dihitung.");
  if (cpiV === 0) blockers.push("CPI = 0 (EV = 0) — EAC rumus BAC/CPI tidak terdefinisi; hanya EAC AC+(BAC−EV) yang aritmetis tampil, final tetap ditahan.");
  const dash = (v: number | null) => (v === null ? "—" : v);
  const sections: Section[] = [
    {
      title: `Proyeksi biaya akhir (minggu laporan ${m.week})`,
      columns: [
        money("BAC (Rp)"), money("EV (Rp)"), money("AC (Rp)"), { label: "CPI", kind: "num" },
        money("EAC — BAC/CPI (Rp)"), money("EAC — AC+(BAC−EV) (Rp)"),
        money("ETC — BAC/CPI (Rp)"), money("VAC — BAC/CPI (Rp)"), { label: "TCPI", kind: "num" },
      ],
      rows: [[
        m.bac, m.ev, m.ac, dcellOrDash(cpiV, 1, 2),
        dcellOrDash(eac1, 0, 3), eac2,
        dash(etc1), dash(vac1), dash(tcpiV),
      ]],
    },
    {
      title: "Uraian varian proyeksi",
      columns: [{ label: "Komponen", kind: "text" }, { label: "Nilai", kind: "num" }, { label: "Rumus", kind: "text" }],
      rows: [
        ["EAC — varian BAC/CPI", dash(eac1), "BAC / CPI"],
        ["ETC — varian BAC/CPI", dash(etc1), "EAC(BAC/CPI) − AC (tak negatif)"],
        ["VAC — varian BAC/CPI", dash(vac1), "BAC − EAC(BAC/CPI)"],
        ["EAC — varian AC+(BAC−EV)", eac2, "AC + (BAC − EV)"],
        ["ETC — varian AC+(BAC−EV)", etc2, "EAC(AC+(BAC−EV)) − AC = BAC − EV"],
        ["VAC — varian AC+(BAC−EV)", vac2, "BAC − EAC(AC+(BAC−EV)) = EV − AC"],
        ["Sisa pekerjaan (BAC−EV)", m.bac - m.ev, "Rp — BAC − EV"],
        ["TCPI", dash(tcpiV), "(BAC − EV) / (BAC − AC)"],
        ["CPI", dash(cpiV), "EV / AC"],
      ],
    },
  ];
  return doc(ctx, "48", "Proyeksi biaya akhir", "Pengendalian", "Proyeksi biaya akhir proyek dari EVM dengan dua varian rumus EAC berlabel.",
    sections, { blockers, traces });
};

// ---------- 49 Cash flow aktual ----------
const report49: ReportBuilder = (ctx) => {
  const { p } = ctx;
  const flow = cashFlow(p, canonOpts(ctx));
  const leaves = leavesAt(ctx);
  const com = p.commercial ?? {};
  const hasCommercial = (com.actualEntries?.length ?? 0) > 0 || (com.terms?.length ?? 0) > 0 || (com.payments?.length ?? 0) > 0;
  const traces = [
    "Cash flow aktual: cashFlow(p) — planned = rencana biaya langsung linear per minggu (pembanding berlabel rencana, basis totalDirect); actual = actualEntries per minggu; billing = terms.net per minggu; payment = payments.amount per minggu; net = payment − actual; cumulative = kumulatif net.",
  ];
  if (!leaves.length && !hasCommercial) {
    return doc(ctx, "49", "Cash flow aktual", "Pengendalian", "Arus kas mingguan aktual: biaya aktual, tagihan, pembayaran, bersih, dan kumulatif.",
      [heldSection("Cash flow aktual ditahan", "Belum ada jadwal maupun entri komersial (actualEntries/terms/payments) — isi lebih dulu.")],
      { blockers: ["Belum ada aktivitas terjadwal maupun entri komersial — arus kas tidak dapat disajikan."], traces });
  }
  const sections: Section[] = [{
    title: "Cash flow mingguan",
    columns: [
      { label: "Minggu ke-", kind: "num" }, { label: "Tanggal mulai", kind: "date" },
      money("Rencana planned (Rp)"), money("Aktual (Rp)"), money("Tagihan billing neto (Rp)"),
      money("Pembayaran (Rp)"), money("Bersih net (Rp)"), money("Kumulatif (Rp)"),
    ],
    rows: flow.map((w) => [w.week + 1, dateOf(ctx, w.week), w.planned, w.actual, w.billing, w.payment, w.net, w.cumulative]),
    foot: [[
      "TOTAL", "",
      scl(sumOf(flow.map((w) => w.planned)), 2), scl(sumOf(flow.map((w) => w.actual)), 3),
      scl(sumOf(flow.map((w) => w.billing)), 4), scl(sumOf(flow.map((w) => w.payment)), 5),
      scl(sumOf(flow.map((w) => w.net)), 6),
      flow.length ? flow[flow.length - 1].cumulative : 0,
    ]],
  }];
  return doc(ctx, "49", "Cash flow aktual", "Pengendalian", "Arus kas mingguan aktual: biaya aktual, tagihan, pembayaran, bersih, dan kumulatif.",
    sections, { traces });
};

// ---------- 50 Final Account ----------
const report50: ReportBuilder = (ctx) => {
  const { p, sum } = ctx;
  const terms = p.commercial?.terms ?? [];
  const payments = p.commercial?.payments ?? [];
  const paidByTerm = new Map<string, number>();
  for (const pay of payments) {
    const amt = num(pay.amount) ?? 0;
    paidByTerm.set(pay.termId, (paidByTerm.get(pay.termId) ?? 0) + amt);
  }
  const totalGross = sumOf(terms.map((t) => num(t.gross) ?? 0));
  const totalRetention = sumOf(terms.map((t) => num(t.retention) ?? 0));
  const totalDp = sumOf(terms.map((t) => num(t.downPayment) ?? 0));
  const totalNet = sumOf(terms.map((t) => num(t.net) ?? 0));
  const totalPaid = sumOf(payments.map((x) => num(x.amount) ?? 0));
  const sisa = totalNet - totalPaid;
  const traces = [
    "Final Account: rekonsiliasi dari p.commercial.terms (gross/retention/downPayment/net) dan p.commercial.payments.amount; nilai kontrak = sum.a dari summarize() (sebelum pajak).",
    "Status pelepasan: hanya dinyatakan lunas tagihan neto bila payments menutup total tagih neto; model tidak memiliki entri pelepasan retensi terpisah, sehingga pelepasan retensi tidak dinyatakan terjadi hanya dari payments.",
    `ID internal termin/pembayaran tidak dicetak di bagian klien; daftar untuk audit: ${[...terms.map((t) => String(t.id ?? "—")), ...payments.map((x) => String(x.id ?? "—"))].join(", ") || "—"}.`,
  ];
  const blockers: string[] = [];
  if (!payments.length) blockers.push("Final account ditahan: belum ada pembayaran tercatat (payments kosong) — catat pembayaran per termin sebelum menyatakan sisa/lunas.");
  if (!terms.length) blockers.push("Final account ditahan: belum ada termin/tagihan tercatat (terms kosong) — terbitkan termin dari opname lebih dulu.");
  if (terms.length && payments.length && sisa < 0) blockers.push(`Pembayaran melebihi total tagih neto sebesar Rp${Math.abs(sisa)} — periksa kembali payments/terms.`);
  const status = !terms.length
    ? "Belum dapat dinyatakan lunas — belum ada termin/tagihan tercatat."
    : !payments.length
      ? `Belum lunas — belum ada pembayaran tercatat; sisa tagih neto Rp${sisa}, retensi Rp${totalRetention} ditahan pada termin, pelepasan belum dapat dinyatakan.`
      : sisa > 0
        ? `Belum lunas — sisa tagih neto Rp${sisa}; retensi Rp${totalRetention} ditahan pada termin, pelepasan belum dinyatakan.`
        : `Lunas tagihan neto — pembayaran menutup total tagih neto; retensi Rp${totalRetention} ditahan pada termin dan pelepasan retensi tidak dinyatakan terjadi dari payments (model tidak memiliki entri pelepasan retensi terpisah).`;
  if (!terms.length && !payments.length) {
    return doc(ctx, "50", "Final Account", "Pengendalian", "Rekonsiliasi akhir tagihan termin terhadap pembayaran dan nilai kontrak.",
      [heldSection("Final Account ditahan", "Belum ada termin maupun pembayaran tercatat — catat termin dari opname dan pembayaran per termin lebih dulu.")],
      { blockers, traces, terbilang: null });
  }
  const sections: Section[] = [
    {
      title: "Rekonsiliasi final",
      columns: [{ label: "Uraian", kind: "text" }, money("Nilai (Rp)"), { label: "Keterangan", kind: "text" }],
      rows: [
        ["Nilai kontrak (sebelum pajak)", sum.a, "nilai kontrak awal sebelum pajak"],
        ["Total gross termin", totalGross, "jumlah gross termin tersimpan"],
        ["Selisih total gross termin − nilai kontrak", totalGross - sum.a, "gross termin dikurangi nilai kontrak"],
        ["Total tagih neto (termin.net)", totalNet, "Σ terms.net"],
        ["Total dibayar (payments.amount)", totalPaid, "Σ payments.amount"],
        ["Sisa tagihan neto belum dibayar", sisa, "total tagih neto − total dibayar"],
        ["Total retensi ditahan (termin.retention)", totalRetention, "Σ terms.retention"],
        ["Total downPayment termin", totalDp, "Σ terms.downPayment (potongan dari neto termin)"],
      ],
    },
    {
      // K-F-01: status panjang dipisah dari tabel angka agar kolom uang tidak
      // melebar (teks nowrap di kolom "Nilai (Rp)" pernah membuat 1057 px).
      title: "Status pelunasan / pelepasan retensi",
      columns: [{ label: "Uraian", kind: "text" }, { label: "Status", kind: "text" }],
      rows: [["Status pelunasan / pelepasan retensi", status]],
    },
    {
      title: "Rincian termin",
      columns: [
        { label: "Termin", kind: "text" }, { label: "Minggu", kind: "num" },
        money("Gross (Rp)"), money("Retensi (Rp)"), money("DownPayment (Rp)"), money("Neto (Rp)"),
        money("Dibayar (Rp)"), money("Sisa termin (Rp)"),
      ],
      rows: terms.map((t) => {
        const paid = paidByTerm.get(t.id) ?? 0;
        // Satu basis minggu dengan panel termin & laporan 42: minggu tersimpan (0-based proyek), bukan +1.
        return [t.name, num(t.week) ?? "—", num(t.gross) ?? 0, num(t.retention) ?? 0,
          num(t.downPayment) ?? 0, num(t.net) ?? 0, paid, (num(t.net) ?? 0) - paid];
      }),
      foot: terms.length ? [[
        "TOTAL", "",
        scl(totalGross, 2), scl(totalRetention, 3), scl(totalDp, 4), scl(totalNet, 5), scl(totalPaid, 6), sisa,
      ]] : [],
    },
  ];
  if (payments.length) {
    sections.push({
      title: "Rincian pembayaran",
      columns: [
        { label: "Minggu", kind: "num" }, { label: "Termin", kind: "text" },
        money("Jumlah (Rp)"), { label: "Catatan", kind: "text" },
      ],
      rows: payments.map((x) => {
        const term = terms.find((t) => t.id === x.termId);
        // ID internal tidak dicetak di bagian klien; tetap tersedia di data proyek/lampiran audit.
        return [num(x.week) ?? "—", term ? term.name : "Termin tidak dikenal", num(x.amount) ?? 0, x.note ?? ""];
      }),
      foot: [["TOTAL", "", scl(totalPaid, 2), ""]],
    });
  }
  return doc(ctx, "50", "Final Account", "Pengendalian", "Rekonsiliasi akhir tagihan termin terhadap pembayaran dan nilai kontrak.",
    sections, { blockers, traces, terbilang: terms.length ? totalNet : null, signRole: p.info.pemilik || undefined });
};

export const G6: Record<string, ReportBuilder> = {
  "44": report44,
  "45": report45,
  "46": report46,
  "47": report47,
  "48": report48,
  "49": report49,
  "50": report50,
};
