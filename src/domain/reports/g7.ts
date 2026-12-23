// G7 Dokumen60 — ID 51-60 BIM. Satu sumber: modelForProject + matchEls/measureEl/volRowsFor/diffModel (bim.ts),
// activities/itemVolume/Row.price (compute.ts). Tanpa impor dari panels. Kuantitas beda satuan tidak pernah dijumlah.
import { diffModel, elementSignature, matchEls, measureEl, modelForProject, ruleFor, volRowsFor } from "../bim";
import { activities, itemVolume } from "../compute";
import type { Measure, ModelElement, WorkItem } from "../types";
import { canonItemPrice, doc, groupSumUnitSafe, heldSection, pcell, pctcell, pctOf, scl } from "./contract";
import type { Cell, ReportBuilder, ReportCtx, Section } from "./contract";

const MEASURES: Measure[] = ["beton", "bekisting", "besi"];
const MEASURE_UNIT: Record<Measure, string> = { beton: "m³", bekisting: "m²", besi: "kg" };
const MAX_ROWS = 500;

const modelOf = (ctx: ReportCtx): ModelElement[] => modelForProject(ctx.p);

function sourceTrace(ctx: ReportCtx, model: ModelElement[]): string {
  const b = ctx.p.bim;
  const src = b?.source ?? "simulated";
  const rev = b?.revision ?? 1;
  const fromElements = !!b?.elements?.length;
  const asal = fromElements ? `elemen proyek p.bim.elements (${b!.elements!.length})` : `model bawaan simulatedRevision(${rev})`;
  const label = src === "simulated" || !fromElements ? " · MODEL SIMULASI bawaan — bukan model Revit asli" : "";
  return `Model BIM: sumber "${src}" revisi ${rev} · ${model.length} elemen · ${asal}${label}.`;
}

function steelRatioOf(ctx: ReportCtx, cat: string, m: Measure): number | undefined {
  const id = ruleFor(cat, m)?.id;
  return id ? ctx.p.bim?.rules?.find((r) => r.id === id)?.steelRatio : undefined;
}
/** Σ measureEl atas elemen (rasio besi override per kategori dihormati). */
function qtyOfEls(ctx: ReportCtx, els: ModelElement[], m: Measure): number {
  return els.reduce((s, e) => s + measureEl(e, m, steelRatioOf(ctx, e.cat, m)), 0);
}
const unitOf = (cat: string, m: Measure): string => ruleFor(cat, m)?.unit ?? MEASURE_UNIT[m];
const elItems = (ctx: ReportCtx): WorkItem[] => ctx.p.items.filter((it) => it.type === "item" && !!it.el);
const measuresOf = (it: WorkItem): Measure[] => {
  if (it.measure) return [it.measure];
  const ruled = MEASURES.filter((m) => ruleFor(it.el!.cat, m));
  return ruled.length ? ruled : [...MEASURES];
};
const pathOf = (ctx: ReportCtx, id: string): string => ctx.c.byId.get(id)?.path ?? "—";
/** Harga satuan pekerjaan: kanonis (termasuk alokasi markup proyek) bila konteks kanonis ada. */
const priceOf = (ctx: ReportCtx, it: WorkItem): number => {
  const row = ctx.c.byId.get(it.id);
  return row ? canonItemPrice(ctx, row) : 0;
};
const priceLabel = (ctx: ReportCtx, it: WorkItem): string =>
  it.ahsp ? `AHSP ${it.ahsp} (ahspCalc via compute Row.price)` : priceOf(ctx, it) > 0 ? "harga langsung (compute Row.price)" : "— belum ada harga —";

function skippedTrace(ctx: ReportCtx): string {
  const skipped = ctx.p.items.filter((it) => it.type === "item" && !it.el);
  if (!skipped.length) return "Tidak ada item tanpa el yang dilewati.";
  const shown = skipped.slice(0, 10).map((i) => i.id).join(", ");
  return `${skipped.length} item tanpa el dilewati (tidak dihitung sebagai QTO BIM): ${shown}${skipped.length > 10 ? " …" : ""} — petakan el di BIM Center bila item tersebut berbasis model.`;
}
function noElBlocker(): string {
  return "Belum ada pekerjaan ber-el terpetakan ke model — petakan filter elemen (el: kategori/tipe/level + besaran) pada pekerjaan di BIM Center, lalu ambil kuantitas BIM.";
}
const held = (title: string, msg: string): Section => heldSection(title, msg);
const listShort = (xs: string[], n = 8): string => xs.slice(0, n).join(", ") + (xs.length > n ? ` … (+${xs.length - n})` : "");

// ---------- 51 BIM QTO ----------
const b51: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const items = elItems(ctx);
  const traces = [sourceTrace(ctx, model), skippedTrace(ctx)];
  if (!items.length)
    return doc(ctx, "51", "BIM QTO", "BIM", "Kuantitas BIM per pekerjaan terpetakan (filter el × besaran) dari elemen model.", [held("BIM QTO", noElBlocker())], { blockers: [noElBlocker()], traces });
  const rows: Cell[][] = [];
  const zeroMatch: string[] = [];
  for (const it of items) {
    const els = matchEls(it.el, model);
    if (!els.length) zeroMatch.push(it.id);
    for (const m of measuresOf(it)) {
      const rule = ruleFor(it.el!.cat, m);
      const qRows = volRowsFor(it.el!, m, it.id, model, steelRatioOf(ctx, it.el!.cat, m));
      rows.push([
        pathOf(ctx, it.id), it.id, it.name, it.el!.cat, it.el!.type ?? "semua tipe", it.el!.level ?? "semua level",
        m, rule ? `${rule.id} — ${rule.besaran}` : `— tanpa aturan ${it.el!.cat}/${m}`, unitOf(it.el!.cat, m),
        els.length, qRows.length, qtyOfEls(ctx, els, m),
      ]);
    }
  }
  if (zeroMatch.length) traces.push(`Pekerjaan ber-el tanpa elemen cocok di model saat ini (kuantitas 0, bukan dihilangkan): ${listShort(zeroMatch)}.`);
  traces.push("Kuantitas = Σ measureEl(elemen cocok matchEls(item.el), besaran) (bim.ts); jumlah baris QTO = volRowsFor(...).length. Item tanpa el dilewati (lihat jejak).");
  return doc(ctx, "51", "BIM QTO", "BIM", "Kuantitas BIM per pekerjaan terpetakan (filter el × besaran) dari elemen model.", [{
    title: "QTO per pekerjaan ber-el",
    columns: [
      { label: "WBS", kind: "text" }, { label: "ID pekerjaan" }, { label: "Uraian" }, { label: "Kategori" },
      { label: "Tipe filter" }, { label: "Level filter" }, { label: "Besaran" }, { label: "Aturan ukur" },
      { label: "Satuan", unit: "" }, { label: "Elemen cocok", kind: "num" }, { label: "Baris QTO", kind: "num" }, { label: "Kuantitas BIM", kind: "num" },
    ],
    rows,
  }], { traces });
};

// ---------- 52 Material Take-Off ----------
const b52: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const traces = [sourceTrace(ctx, model)];
  const flat: { key: string; cat: string; type: string; measure: Measure; unit: string; qty: number }[] = [];
  const unruled = new Set<string>();
  for (const e of model) for (const m of MEASURES) {
    const r = ruleFor(e.cat, m);
    if (!r) { unruled.add(e.cat); continue; }
    flat.push({ key: `${e.cat}|${e.type}|${m}|${r.unit}`, cat: e.cat, type: e.type, measure: m, unit: r.unit, qty: measureEl(e, m, steelRatioOf(ctx, e.cat, m)) });
  }
  if (unruled.size) traces.push(`Kategori tanpa Measurement Rules (${[...unruled].join(", ")}) tidak masuk take-off — tidak dikarang aturannya.`);
  if (!flat.length) {
    const msg = "Tidak ada elemen berkategori beraturan (RULES) pada model — periksa kategori elemen model terhadap BIM_CATS/RULES.";
    traces.push("Take-off diturunkan langsung dari elemen model × RULES (measureEl), bukan penjumlahan ulang WorkItem agar elemen tidak terhitung ganda.");
    return doc(ctx, "52", "Material Take-Off", "BIM", "Agregat beton/bekisting/besi per kategori dan tipe/ukuran elemen.", [held("Material Take-Off", msg)], { blockers: [msg], traces });
  }
  const counts = new Map<string, number>();
  for (const f of flat) counts.set(f.key, (counts.get(f.key) ?? 0) + 1);
  const rows: Cell[][] = groupSumUnitSafe(flat, (f) => f.key, (f) => f.qty).map((g) => {
    const [cat, type, measure, unit] = g.unit.split("|");
    return [cat, type, measure, unit, counts.get(g.unit) ?? 0, g.total];
  });
  traces.push("Diturunkan langsung dari elemen model × RULES (measureEl per elemen), dikelompokkan per kategori+tipe/ukuran+besaran; satuan berbeda (m³/m²/kg) tidak dijumlahkan (groupSumUnitSafe).");
  return doc(ctx, "52", "Material Take-Off", "BIM", "Agregat beton/bekisting/besi per kategori dan tipe/ukuran elemen.", [{
    title: "Take-off bahan per kategori + tipe/ukuran",
    columns: [{ label: "Kategori" }, { label: "Tipe / ukuran" }, { label: "Besaran" }, { label: "Satuan" }, { label: "Jumlah elemen", kind: "num" }, { label: "Kuantitas", kind: "num" }],
    rows,
  }], { traces });
};

// ---------- 53 Pemetaan Revit AHSP WBS ----------
const b53: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const items = elItems(ctx);
  const traces = [sourceTrace(ctx, model), skippedTrace(ctx)];
  const mappedIds = new Set<number>();
  for (const it of items) for (const e of matchEls(it.el, model)) mappedIds.add(e.id);
  const unmapped = model.filter((e) => !mappedIds.has(e.id));
  const unGroups = new Map<string, { cat: string; type: string; level: string; n: number; ex: string[] }>();
  for (const e of unmapped) {
    const k = `${e.cat}|${e.type}|${e.level}`;
    const g = unGroups.get(k) ?? { cat: e.cat, type: e.type, level: e.level, n: 0, ex: [] };
    g.n++; if (g.ex.length < 3) g.ex.push(`${e.mark} (#${e.id})`);
    unGroups.set(k, g);
  }
  const unmappedSection: Section = {
    title: "Catatan: elemen tanpa pemetaan pekerjaan",
    columns: [{ label: "Kategori" }, { label: "Tipe" }, { label: "Level" }, { label: "Jumlah elemen", kind: "num" }, { label: "Contoh" }],
    rows: [...unGroups.values()].map((g) => [g.cat, g.type, g.level, g.n, g.ex.join(", ")]),
  };
  if (!items.length) {
    const msg = noElBlocker();
    traces.push(`${unmapped.length} dari ${model.length} elemen belum terpetakan ke pekerjaan mana pun (seksi catatan).`);
    return doc(ctx, "53", "Pemetaan Revit AHSP WBS", "BIM", "Pemetaan elemen model ke pekerjaan WBS, kode AHSP, dan besaran ukurnya.", unmapped.length ? [unmappedSection] : [held("Pemetaan Revit AHSP WBS", msg)], { blockers: [msg], traces });
  }
  const rows: Cell[][] = [];
  for (const it of items) for (const m of measuresOf(it)) {
    const rule = ruleFor(it.el!.cat, m);
    rows.push([it.el!.cat, it.el!.type ?? "semua tipe", it.el!.level ?? "semua level", pathOf(ctx, it.id), it.id, it.name, it.ahsp ?? rule?.ahsp ?? "—", m, rule ? `${rule.id} — ${rule.besaran}` : "— tanpa aturan", unitOf(it.el!.cat, m)]);
  }
  traces.push(unmapped.length ? `${unmapped.length} dari ${model.length} elemen belum cocok dengan filter el pekerjaan mana pun — tercantum di seksi catatan, tidak dihapus dari hitungan model.` : `Seluruh ${model.length} elemen model cocok dengan filter el minimal satu pekerjaan.`);
  traces.push("Kode AHSP = item.ahsp bila terisi, selain itu ahsp aturan RULES untuk kategori×besaran (bim.ts).");
  return doc(ctx, "53", "Pemetaan Revit AHSP WBS", "BIM", "Pemetaan elemen model ke pekerjaan WBS, kode AHSP, dan besaran ukurnya.", [
    {
      title: "Pemetaan elemen → pekerjaan WBS → AHSP",
      columns: [{ label: "Kategori elemen" }, { label: "Tipe filter" }, { label: "Level filter" }, { label: "WBS" }, { label: "ID pekerjaan" }, { label: "Uraian" }, { label: "Kode AHSP" }, { label: "Besaran" }, { label: "Aturan ukur" }, { label: "Satuan" }],
      rows,
    },
    ...(unmapped.length ? [unmappedSection] : []),
  ], { traces });
};

// ---------- 54 Volume per lantai zona bangunan ----------
const b54: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const traces = [sourceTrace(ctx, model)];
  const flat: { key: string; level: string; measure: Measure; unit: string; qty: number }[] = [];
  const unruled = new Set<string>();
  for (const e of model) for (const m of MEASURES) {
    if (!ruleFor(e.cat, m)) unruled.add(e.cat);
    flat.push({ key: `${e.level}|${m}|${unitOf(e.cat, m)}`, level: e.level, measure: m, unit: unitOf(e.cat, m), qty: measureEl(e, m, steelRatioOf(ctx, e.cat, m)) });
  }
  if (!flat.length) {
    const msg = "Model kosong — tidak ada elemen untuk direkap per level.";
    return doc(ctx, "54", "Volume per lantai zona bangunan", "BIM", "Volume model per level × besaran, satuan terpisah.", [held("Volume per lantai zona bangunan", msg)], { blockers: [msg], traces });
  }
  if (unruled.size) traces.push(`Kategori ${[...unruled].join(", ")} tanpa aturan khusus tetap diukur measureEl bawaan (plt/faktor default bim.ts) — periksa RULES bila kategori ini baru.`);
  const counts = new Map<string, number>();
  for (const f of flat) counts.set(f.key, (counts.get(f.key) ?? 0) + 1);
  const rows: Cell[][] = groupSumUnitSafe(flat, (f) => f.key, (f) => f.qty).map((g) => {
    const [level, measure, unit] = g.unit.split("|");
    return [level, measure, unit, counts.get(g.unit) ?? 0, g.total];
  });
  traces.push("groupSumUnitSafe atas measureEl semua elemen model per (level, besaran, satuan); level dari ModelElement.level apa adanya.");
  return doc(ctx, "54", "Volume per lantai zona bangunan", "BIM", "Volume model per level × besaran, satuan terpisah.", [{
    title: "Volume per level",
    columns: [{ label: "Level" }, { label: "Besaran" }, { label: "Satuan" }, { label: "Jumlah elemen", kind: "num" }, { label: "Kuantitas", kind: "num" }],
    rows,
  }], { traces });
};

// ---------- 55 Perubahan kuantitas versi model ----------
function parseSignature(sig: string): ModelElement | null {
  const p = sig.split("|");
  if (p.length < 13) return null;
  const n = p.slice(4, 13).map(Number);
  if (n.some((v) => !isFinite(v))) return null;
  return { id: 0, cat: p[0], type: p[1], level: p[2], mark: p[3], x: n[0], y: n[1], z: n[2], dx: n[3], dy: n[4], dz: n[5], b: n[6], h: n[7], len: n[8] };
}
const b55: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const snap = ctx.p.bim?.snapshot;
  const traces = [sourceTrace(ctx, model)];
  if (!snap?.signatures || !Object.keys(snap.signatures).length) {
    const msg = "Belum ada snapshot model pembanding — ambil snapshot dulu di BIM Center (tombol Snapshot), lalu perubahan versi model dapat dibandingkan.";
    traces.push("diffModel hanya dapat berjalan bila p.bim.snapshot.signatures tersimpan; tanpa snapshot laporan ditahan, bukan dibuatkan pembanding kosong.");
    return doc(ctx, "55", "Perubahan kuantitas versi model", "BIM", "Selisih elemen dan kuantitas model kini terhadap snapshot tersimpan.", [held("Perubahan kuantitas versi model", msg)], { blockers: [msg], traces });
  }
  const changes = diffModel(snap.signatures, model);
  traces.push(`Snapshot revisi ${snap.revision} (${Object.keys(snap.signatures).length} signature) dibandingkan dengan model kini revisi ${ctx.p.bim?.revision ?? 1} via diffModel.`);
  const sections: Section[] = [{
    title: "Perubahan elemen",
    columns: [{ label: "Jenis perubahan" }, { label: "ID elemen", kind: "num" }, { label: "Keterangan" }],
    rows: changes.length ? changes.map((c) => [c.kind, c.id, c.label]) : [["—", "—", "Tidak ada perubahan elemen terhadap snapshot."]],
  }];
  const oldEls = Object.values(snap.signatures).map(parseSignature);
  if (oldEls.some((e) => e === null)) {
    traces.push("Signature snapshot tidak seluruhnya terbaca sebagai dimensi elemen (format selain elementSignature bim.ts) — kuantitas lama tidak direkonstruksi; laporan hanya menampilkan status perubahan, tanpa mengarang selisih.");
  } else {
    const keys = new Set<string>();
    const agg = (els: ModelElement[]) => {
      const m = new Map<string, { cat: string; measure: Measure; unit: string; qty: number }>();
      for (const e of els) for (const ms of MEASURES) {
        const k = `${e.cat}|${ms}`;
        keys.add(k);
        const cur = m.get(k) ?? { cat: e.cat, measure: ms, unit: unitOf(e.cat, ms), qty: 0 };
        cur.qty += measureEl(e, ms, steelRatioOf(ctx, e.cat, ms));
        m.set(k, cur);
      }
      return m;
    };
    const oldAgg = agg(oldEls as ModelElement[]);
    const newAgg = agg(model);
    const rows: Cell[][] = [...keys].sort().map((k) => {
      const o = oldAgg.get(k); const n = newAgg.get(k);
      const ref = n ?? o!;
      return [ref.cat, ref.measure, ref.unit, o?.qty ?? 0, n?.qty ?? 0, (n?.qty ?? 0) - (o?.qty ?? 0)];
    });
    sections.push({
      title: "Selisih kuantitas per kategori (lama dari signature snapshot)",
      columns: [{ label: "Kategori" }, { label: "Besaran" }, { label: "Satuan" }, { label: "Kuantitas lama (snapshot)", kind: "num" }, { label: "Kuantitas kini", kind: "num" }, { label: "Selisih (kini − lama)", kind: "num" }],
      rows,
    });
    traces.push("Kuantitas lama direkonstruksi dari dimensi yang tersimpan pada signature snapshot (cat|type|level|mark|x|y|z|dx|dy|dz|b|h|len — elementSignature bim.ts), lalu diukur ulang dengan measureEl yang sama; elemen baru terhitung dari 0 dan elemen hilang ke 0.");
  }
  return doc(ctx, "55", "Perubahan kuantitas versi model", "BIM", "Selisih elemen dan kuantitas model kini terhadap snapshot tersimpan.", sections, { traces });
};

// ---------- 56 Validasi duplikasi BIM ----------
const b56: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const traces = [sourceTrace(ctx, model)];
  const groupsOf = (keyOf: (e: ModelElement) => string | null) => {
    const m = new Map<string, ModelElement[]>();
    for (const e of model) { const k = keyOf(e); if (k) m.set(k, [...(m.get(k) ?? []), e]); }
    return [...m.entries()].filter(([, v]) => v.length > 1);
  };
  const idDup = groupsOf((e) => String(e.id));
  const gidDup = groupsOf((e) => (e.globalId?.trim() ? e.globalId : null));
  const sigDup = groupsOf((e) => elementSignature(e));
  const withGid = model.filter((e) => e.globalId?.trim()).length;
  traces.push(`Diperiksa apa adanya: ${model.length} elemen — ber-globalId ${withGid}, tanpa globalId ${model.length - withGid} (globalId hanya ada pada model konektor/IFC; model simulasi bawaan umumnya tanpa globalId).`);
  const excess = (gs: [string, ModelElement[]][]) => gs.reduce((s, [, v]) => s + (v.length - 1), 0);
  const summary: Section = {
    title: "Ringkasan validasi",
    columns: [{ label: "Jenis pemeriksaan" }, { label: "Elemen diperiksa", kind: "num" }, { label: "Kelompok duplikat", kind: "num" }, { label: "Kelebihan elemen", kind: "num" }],
    rows: [
      ["ID numerik", model.length, idDup.length, excess(idDup)],
      ["globalId", withGid, gidDup.length, excess(gidDup)],
      ["Signature elemen (posisi+dimensi+tipe sama persis)", model.length, sigDup.length, excess(sigDup)],
    ],
  };
  const detail: Cell[][] = [];
  const pushDetail = (jenis: string, entries: [string, ModelElement[]][]) => {
    for (const [k, v] of entries) detail.push([jenis, k.length > 90 ? `${k.slice(0, 87)}…` : k, v.length, v.slice(0, 3).map((e) => `${e.mark} (#${e.id})`).join(", ")]);
  };
  pushDetail("ID numerik", idDup); pushDetail("globalId", gidDup); pushDetail("Signature elemen", sigDup);
  const sections: Section[] = [summary];
  if (detail.length) {
    if (detail.length > MAX_ROWS) traces.push(`Rincian duplikasi dibatasi ${MAX_ROWS} baris (menampilkan ${MAX_ROWS} dari ${detail.length} kelompok) — perbaiki sumber modelnya; ringkasan tetap penuh.`);
    sections.push({
      title: "Rincian duplikasi terdeteksi",
      columns: [{ label: "Jenis duplikasi" }, { label: "Kunci / contoh ID" }, { label: "Jumlah kemunculan", kind: "num" }, { label: "Contoh elemen" }],
      rows: detail.slice(0, MAX_ROWS),
    });
  } else traces.push("Tidak ditemukan duplikasi pada ketiga pemeriksaan.");
  return doc(ctx, "56", "Validasi duplikasi BIM", "BIM", "Pemeriksaan duplikat ID, globalId, dan signature antar elemen model.", sections, { traces });
};

// ---------- 57 Volume BIM vs manual ----------
const b57: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const items = elItems(ctx);
  const traces = [sourceTrace(ctx, model), skippedTrace(ctx)];
  if (!items.length)
    return doc(ctx, "57", "Volume BIM vs manual", "BIM", "Pembandingan kuantitas BIM dengan volume manual pekerjaan (vol/qty).", [held("Volume BIM vs manual", noElBlocker())], { blockers: [noElBlocker()], traces });
  const rows: Cell[][] = [];
  for (const it of items) {
    const els = matchEls(it.el, model);
    for (const m of measuresOf(it)) {
      const bimQty = qtyOfEls(ctx, els, m);
      const manual: number | null = it.measure ? itemVolume(it, ctx.p) : null;
      const selisih = manual != null ? bimQty - manual : null;
      const pct = manual != null && manual > 0 && selisih != null ? pctOf(selisih, manual) : null;
      rows.push([
        pathOf(ctx, it.id), it.id, it.name, it.ahsp ?? ruleFor(it.el!.cat, m)?.ahsp ?? "—", m, unitOf(it.el!.cat, m),
        bimQty, manual ?? "—", selisih ?? "—", pctcell(pct, 8, 7),
      ]);
    }
  }
  traces.push("Volume BIM = Σ measureEl elemen cocok (matchEls item.el); volume manual = itemVolume(item) dari rincian vol atau qty langsung (compute.ts) — pekerjaan yang vol-nya hasil sinkron BIM Center akan berselisih 0 secara wajar. Selisih % hanya bila manual > 0.");
  return doc(ctx, "57", "Volume BIM vs manual", "BIM", "Pembandingan kuantitas BIM dengan volume manual pekerjaan (vol/qty).", [{
    title: "BIM vs manual per pekerjaan ber-el",
    columns: [
      { label: "WBS" }, { label: "ID pekerjaan" }, { label: "Uraian" }, { label: "Kode AHSP" }, { label: "Besaran" }, { label: "Satuan" },
      { label: "Volume BIM", kind: "num" }, { label: "Volume manual", kind: "num" }, { label: "Selisih (BIM − manual)", kind: "num" }, { label: "Selisih %", kind: "pct" },
    ],
    rows,
  }], { traces });
};

// ---------- 58 Biaya per elemen ----------
const b58: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const items = elItems(ctx);
  const traces = [sourceTrace(ctx, model), skippedTrace(ctx)];
  if (!items.length)
    return doc(ctx, "58", "Biaya per elemen", "BIM", "Biaya kelompok elemen: kuantitas QTO × harga satuan pekerjaan terpetakan.", [held("Biaya per elemen", noElBlocker())], { blockers: [noElBlocker()], traces });
  type G = { cat: string; type: string; measure: Measure; unit: string; qty: number; price: number; item: WorkItem };
  const groups = new Map<string, G>();
  for (const it of items) {
    const els = matchEls(it.el, model);
    for (const m of measuresOf(it)) for (const e of els) {
      const k = `${it.id}|${e.cat}|${e.type}|${m}`;
      const g = groups.get(k) ?? { cat: e.cat, type: e.type, measure: m, unit: unitOf(e.cat, m), qty: 0, price: priceOf(ctx, it), item: it };
      g.qty += measureEl(e, m, steelRatioOf(ctx, e.cat, m));
      groups.set(k, g);
    }
  }
  const all = [...groups.values()].sort((a, b) => `${a.cat}|${a.type}|${a.measure}|${a.item.id}`.localeCompare(`${b.cat}|${b.type}|${b.measure}|${b.item.id}`));
  const rows: Cell[][] = [];
  const blockers: string[] = [];
  let totalPriced = 0;
  for (const g of all.slice(0, MAX_ROWS)) {
    const priced = g.price > 0;
    const cost = priced ? g.qty * g.price : null;
    if (priced) totalPriced += cost!;
    else blockers.push(`Kelompok ${g.cat} ${g.type} (${g.measure}) pekerjaan ${g.item.id} (${pathOf(ctx, g.item.id)}): harga satuan belum terpetakan — isi kode AHSP yang valid atau harga langsung pada pekerjaan tersebut.`);
    rows.push([g.cat, g.type, g.measure, g.unit, g.qty, priced ? g.price : "—", cost != null ? pcell(cost, 4, 5) : "—", pathOf(ctx, g.item.id), g.item.id, g.item.ahsp ?? ruleFor(g.cat, g.measure)?.ahsp ?? "—"]);
  }
  if (all.length > MAX_ROWS) traces.push(`Kelompok elemen dibatasi maks ${MAX_ROWS} baris (menampilkan ${MAX_ROWS} dari ${all.length} kelompok).`);
  traces.push(`Harga satuan dari compute Row.price (ahspCalc total bila ber-AHSP, selain itu harga langsung) — sumber per baris: ${listShort([...new Set(items.map((i) => priceLabel(ctx, i)))], 4)}. Biaya adalah kuantitas QTO agregat per kategori/tipe, bukan per elemen individual.`);
  const foot: Cell[][] = totalPriced > 0 ? [["TOTAL (kelompok ber-harga saja)", "", "", "", "", "", scl(totalPriced, 6), "", "", ""]] : [];
  return doc(ctx, "58", "Biaya per elemen", "BIM", "Biaya kelompok elemen: kuantitas QTO × harga satuan pekerjaan terpetakan.", [{
    title: `Biaya per kelompok elemen (maks ${MAX_ROWS} baris)`,
    columns: [
      { label: "Kategori" }, { label: "Tipe elemen" }, { label: "Besaran" }, { label: "Satuan" }, { label: "Kuantitas QTO", kind: "num" },
      { label: "Harga satuan (Rp)", kind: "money" }, { label: "Biaya (Rp)", kind: "money" }, { label: "WBS" }, { label: "ID pekerjaan" }, { label: "Kode AHSP" },
    ],
    rows, foot,
  }], { blockers, traces, terbilang: !blockers.length && totalPriced > 0 ? totalPriced : null });
};

// ---------- 59/60 Jadwal bersama ----------
interface LeafBlock { id: string; start: number; end: number; items: WorkItem[]; elemIds: Set<number> }
function leafBlocks(ctx: ReportCtx, model: ModelElement[]): LeafBlock[] {
  const leaves = activities(ctx.p).filter((a) => !a.summary);
  return leaves.map((a) => {
    const its = ctx.c.rows
      .filter((r) => r.type === "item" && r.item.el)
      .filter((r) => { let cur = r; while (cur.parent) { if (cur.parent === a.id) return true; const par = ctx.c.byId.get(cur.parent); if (!par) break; cur = par; } return false; })
      .map((r) => r.item);
    const elemIds = new Set<number>();
    for (const it of its) for (const e of matchEls(it.el, model)) elemIds.add(e.id);
    return { id: a.id, start: a.start, end: a.end, items: its, elemIds };
  });
}
const activeInWeek = (b: LeafBlock, w: number): boolean => (b.end > b.start ? w >= b.start && w < b.end : w === b.start);
function weekRange(ctx: ReportCtx, blocks: LeafBlock[]): { from: number; to: number } {
  const maxEnd = blocks.reduce((s, b) => Math.max(s, b.end), 0);
  return { from: 0, to: Math.max(maxEnd - 1, ctx.p.info.durasi || 0, 0) };
}
function scheduleBlockers(blocks: LeafBlock[], nameOf: (id: string) => string = (id) => id): { blockers: string[]; mapped: LeafBlock[] } {
  const mapped = blocks.filter((b) => b.elemIds.size > 0);
  const unmapped = blocks.filter((b) => b.elemIds.size === 0);
  const blockers: string[] = [];
  if (!blocks.length) blockers.push("Belum ada jadwal aktivitas — susun jadwal WBS (sched) lebih dulu agar elemen dapat ditempatkan per minggu.");
  if (unmapped.length) blockers.push(`Blokir sebagian: aktivitas terjadwal tanpa elemen BIM terpetakan: ${listShort(unmapped.map((b) => nameOf(b.id)))} — petakan el pada pekerjaan di bawah aktivitas tersebut.`);
  return { blockers, mapped };
}

const b59: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const blocks = leafBlocks(ctx, model);
  const { blockers, mapped } = scheduleBlockers(blocks, (id) => ctx.c.byId.get(id)?.name ?? "(aktivitas)");
  const traces = [sourceTrace(ctx, model), "Elemen aktif per minggu = gabungan unik elemen dari pekerjaan ber-el di bawah aktivitas daun (activities) yang jendela minggunya menutup minggu itu: minggu w aktif bila start ≤ w < end (end = start+durasi aktivitas induknya). Kolom Aktivitas aktif memakai nama aktivitas; ID internal tetap tersimpan di data proyek untuk audit."];
  if (!mapped.length) {
    const msg = blockers.join(" ") || "Tidak ada elemen terpetakan pada jadwal — petakan el pekerjaan.";
    return doc(ctx, "59", "Simulasi BIM 4D", "BIM", "Elemen model aktif per minggu mengikuti jadwal WBS terpetakan.", [held("Simulasi BIM 4D", msg)], { blockers, traces });
  }
  const { from, to } = weekRange(ctx, blocks);
  const rows: Cell[][] = [];
  for (let w = from; w <= to; w++) {
    const active = blocks.filter((b) => activeInWeek(b, w));
    const elems = new Set<number>(); const its = new Set<string>();
    for (const b of active) { b.elemIds.forEach((x) => elems.add(x)); b.items.forEach((i) => its.add(i.id)); }
    rows.push([w, elems.size, active.map((b) => ctx.c.byId.get(b.id)?.name ?? "(aktivitas)").join(", ") || "—", its.size]);
  }
  return doc(ctx, "59", "Simulasi BIM 4D", "BIM", "Elemen model aktif per minggu mengikuti jadwal WBS terpetakan.", [{
    title: "Elemen aktif per minggu",
    columns: [{ label: "Minggu", kind: "num" }, { label: "Elemen aktif unik", kind: "num" }, { label: "Aktivitas aktif" }, { label: "Pekerjaan ber-el aktif", kind: "num" }],
    rows,
  }], { blockers, traces });
};

const b60: ReportBuilder = (ctx) => {
  const model = modelOf(ctx);
  const blocks = leafBlocks(ctx, model);
  const { blockers, mapped } = scheduleBlockers(blocks, (id) => ctx.c.byId.get(id)?.name ?? "(aktivitas)");
  const traces = [sourceTrace(ctx, model), "Rantai biaya: elemen (matchEls filter item.el) → pekerjaan WBS di bawah aktivitas → harga satuan compute Row.price (ahspCalc/harga langsung) → kuantitas QTO ΣmeasureEl → nilai pekerjaan, lalu dibagi merata pada minggu aktif aktivitas [start,end) (distribusi linear yang sama dengan activities/sCurve domain — tanpa asumsi distribusi lain)."];
  const itemCost = new Map<string, number>();
  for (const b of blocks) for (const it of b.items) {
    if (itemCost.has(it.id)) continue;
    const price = priceOf(ctx, it);
    const qty = it.measure ? qtyOfEls(ctx, matchEls(it.el, model), it.measure) : 0;
    if (!(price > 0)) blockers.push(`Rantai biaya putus pada pekerjaan ${it.id} (${pathOf(ctx, it.id)}): harga satuan belum terpetakan (AHSP tidak valid/harga langsung kosong) — nilai minggu yang memuat pekerjaan ini tidak lengkap.`);
    else if (!it.measure) blockers.push(`Rantai biaya putus pada pekerjaan ${it.id} (${pathOf(ctx, it.id)}): besaran (measure) belum ditetapkan pada filter el — kuantitas QTO per besaran tidak dapat ditentukan tanpa mengarang.`);
    itemCost.set(it.id, price > 0 && it.measure ? qty * price : 0);
  }
  if (!mapped.length) {
    const msg = "Tidak ada aktivitas terjadwal ber-elemen terpetakan — rantai biaya 5D tidak dapat dibentuk.";
    return doc(ctx, "60", "Integrasi biaya BIM 5D", "BIM", "Nilai QTO terpetakan per minggu: elemen → pekerjaan → AHSP → biaya.", [held("Integrasi biaya BIM 5D", msg)], { blockers: blockers.length ? blockers : [msg], traces });
  }
  const { from, to } = weekRange(ctx, blocks);
  const rows: Cell[][] = [];
  let cumulative = 0;
  for (let w = from; w <= to; w++) {
    const active = blocks.filter((b) => activeInWeek(b, w));
    let value = 0; const elems = new Set<number>();
    for (const b of active) {
      b.elemIds.forEach((x) => elems.add(x));
      const leafTotal = b.items.reduce((s, it) => s + (itemCost.get(it.id) ?? 0), 0);
      const dur = Math.max(1, b.end - b.start);
      value += b.end > b.start ? leafTotal / dur : leafTotal;
    }
    cumulative += value;
    rows.push([w, value, cumulative, elems.size, active.map((b) => b.id).join(", ") || "—"]);
  }
  const foot: Cell[][] = cumulative > 0 ? [["TOTAL", scl(cumulative, 1), cumulative, "", ""]] : [];
  return doc(ctx, "60", "Integrasi biaya BIM 5D", "BIM", "Nilai QTO terpetakan per minggu: elemen → pekerjaan → AHSP → biaya.", [{
    title: "Nilai QTO terjadwal per minggu",
    columns: [{ label: "Minggu", kind: "num" }, { label: "Nilai QTO terjadwal (Rp)", kind: "money" }, { label: "Kumulatif (Rp)", kind: "money" }, { label: "Elemen aktif unik", kind: "num" }, { label: "Aktivitas aktif" }],
    rows, foot,
  }], { blockers, traces, terbilang: !blockers.length && cumulative > 0 ? cumulative : null });
};

export const G7: Record<string, ReportBuilder> = {
  "51": b51, "52": b52, "53": b53, "54": b54, "55": b55,
  "56": b56, "57": b57, "58": b58, "59": b59, "60": b60,
};
