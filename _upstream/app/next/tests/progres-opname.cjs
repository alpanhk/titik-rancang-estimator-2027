/* Uji target terpisah: penyatuan progres panel lama (p.prog) & register opname.
   Jalankan: node tests/progres-opname.cjs   (tanpa dependensi npm; memakai type-stripping Node >=22.6
   pada salinan domain di direktori temp, alias "@/"" ditulis ulang ke path relatif). */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const ROOT = path.join(__dirname, "..");
const FILES = {
  "src/domain/types.ts": "domain/types.ts",
  "src/domain/volume.ts": "domain/volume.ts",
  "src/domain/compute.ts": "domain/compute.ts",
  "src/domain/n3canonical.ts": "domain/n3canonical.ts",
  "src/domain/integration.ts": "domain/integration.ts",
  "src/data/master.ts": "data/master.ts",
};
const REWRITES = [
  [/from\s+"@\/data\/master"/g, 'from "../data/master.ts"'],
  [/from\s+"@\/domain\/(types|compute|volume|integration)"/g, 'from "../domain/$1.ts"'],
  [/from\s+"\.\/(types|compute|volume|integration|n3canonical)"/g, 'from "./$1.ts"'],
];

const fails = [];
let n = 0;
const check = (name, cond, extra = "") => {
  n++;
  if (cond) console.log(`ok ${n} - ${name}`);
  else { fails.push(name); console.log(`FAIL ${n} - ${name} ${extra}`); }
};
const eq = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && Math.abs(a - b) < 1e-9);

function baseProject() {
  return {
    id: "P-UJI", hasModel: false, notes: {}, sched: {}, prog: {}, act: {},
    info: { name: "Uji", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 10, minggu: 8, luas: 0, lantai: 1 },
    items: [
      { id: "G1", level: 0, type: "group", name: "Bab Satu" },
      { id: "I1", level: 1, type: "item", name: "Pek A", unit: "unit", price: 1000, qty: 10 },
      { id: "G2", level: 0, type: "group", name: "Bab Dua" },
      { id: "I2", level: 1, type: "item", name: "Pek B", unit: "unit", price: 3000, qty: 10 },
    ],
  };
}
function fixture(minggu, extra) {
  const p = baseProject();
  p.info.minggu = minggu;
  p.sched = { G1: { start: 0, dur: 10 }, G2: { start: 0, dur: 10 } };
  Object.assign(p, extra || {});
  return structuredClone(p); // objek baru: hindari memo WeakMap antar-skenario
}
const actOf = (acts, id) => acts.find((a) => a.id === id);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "prog-opname-"));
  try {
    for (const [src, dest] of Object.entries(FILES)) {
      const out = path.join(tmp, dest);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      let text = fs.readFileSync(path.join(ROOT, src), "utf8");
      for (const [re, rep] of REWRITES) text = text.replace(re, rep);
      fs.writeFileSync(out, text);
    }
    const compute = await import(pathToFileURL(path.join(tmp, "domain/compute.ts")).href);
    const integ = await import(pathToFileURL(path.join(tmp, "domain/integration.ts")).href);
    const { activities, effectiveProgressAt, withProgressAt, progressSnapshotAt } = compute;
    const { earnedValue, cumulativeOpname, makeTerm } = integ;
    check("api resolver tersedia (effectiveProgressAt/withProgressAt/progressSnapshotAt)", !!effectiveProgressAt && !!withProgressAt && !!progressSnapshotAt);

    // 1) Fallback data lama: hanya p.prog, tanpa register opname.
    {
      const p = fixture(8, { prog: { G1: 40, G2: 77 } });
      const acts = activities(p);
      check("fallback legacy dipakai bila tak ada opname <= minggu laporan", eq(actOf(acts, "G1").prog, 40) && eq(actOf(acts, "G2").prog, 77), JSON.stringify(acts.map((a) => a.prog)));
      check("sumber fallback ditandai legacy", actOf(acts, "G1").progSource === "legacy");
      check("cumulativeOpname ikut fallback legacy (40% x 10.000 + 77% x 30.000)", eq(cumulativeOpname(p), 4000 + 23100), String(cumulativeOpname(p)));
    }
    // 2) Opname <= minggu laporan menang atas legacy; opname masa depan tidak bocor.
    {
      const p = fixture(8, {
        prog: { G1: 40 },
        commercial: { opname: [
          { id: "OP-5", week: 5, activityId: "G1", pct: 60, note: "" },
          { id: "OP-9", week: 9, activityId: "G1", pct: 95, note: "" },
        ] },
      });
      check("minggu laporan 8: opname minggu 5 (60) menang, minggu 9 (95) tidak tampil", eq(actOf(activities(p), "G1").prog, 60), String(actOf(activities(p), "G1")?.prog));
      check("permintaan minggu 10: opname minggu 9 ikut terpakai", eq(actOf(activities(p, 10), "G1").prog, 95));
      check("permintaan minggu 4: legacy lama (40), opname 5/9 tidak bocor ke masa lalu", eq(actOf(activities(p, 4), "G1").prog, 40));
      check("cumulativeOpname(8) dibatasi minggu laporan", eq(cumulativeOpname(p, 8), 6000), String(cumulativeOpname(p, 8)));
      check("cumulativeOpname() default = minggu laporan proyek, bukan Infinity", eq(cumulativeOpname(p), 6000), String(cumulativeOpname(p)));
    }
    // 3) Minggu sama: entri terakhir dalam register menang (bukan nilai maks).
    {
      const p = fixture(8, { commercial: { opname: [
        { id: "OP-A", week: 5, activityId: "G1", pct: 10, note: "" },
        { id: "OP-B", week: 5, activityId: "G1", pct: 70, note: "" },
      ] } });
      check("minggu sama, urutan [10,70] -> 70", eq(actOf(activities(p), "G1").prog, 70));
      const q = fixture(8, { commercial: { opname: [
        { id: "OP-B", week: 5, activityId: "G1", pct: 70, note: "" },
        { id: "OP-A", week: 5, activityId: "G1", pct: 10, note: "" },
      ] } });
      check("minggu sama, urutan [70,10] -> 10 (terakhir menang)", eq(actOf(activities(q), "G1").prog, 10));
      const r = fixture(8, { commercial: { opname: [
        { id: "OP-7", week: 7, activityId: "G1", pct: 80, note: "" },
        { id: "OP-5", week: 5, activityId: "G1", pct: 10, note: "" },
      ] } });
      check("minggu lebih awal yang muncul belakangan tidak menimpa minggu 7", eq(actOf(activities(r), "G1").prog, 80));
    }
    // 4) Panel lama menulis ke register yang sama (withProgressAt = jalur setProgress).
    {
      const p = fixture(8, {
        prog: { G1: 40 },
        commercial: { opname: [{ id: "OP-5", week: 5, activityId: "G1", pct: 60, note: "" }] },
      });
      check("withProgressAt tersedia untuk jalur panel lama", typeof withProgressAt === "function");
      if (withProgressAt) {
        const p2 = withProgressAt(p, "G1", 75, 5, "edit panel lama", "OP-PANEL-5");
        check("edit panel lama minggu sama (5) menang atas opname minggu 5 sebelumnya", eq(effectiveProgressAt(p2, "G1", 5).pct, 75) && effectiveProgressAt(p2, "G1", 5).entryId === "OP-PANEL-5");
        check("edit minggu 5 tidak bocor ke tampilan minggu 4 (legacy 40)", eq(effectiveProgressAt(p2, "G1", 4).pct, 40));
        check("legacy scalar tidak ditulis balik oleh withProgressAt (fallback lama utuh)", eq(p2.prog.G1, 40));
        const p3 = withProgressAt(p2, "G1", 90, 9, "edit panel lama", "OP-PANEL-9");
        check("edit minggu 9 tidak bocor ke laporan minggu 8", eq(effectiveProgressAt(p3, "G1", 8).pct, 75));
        check("edit minggu 9 tampil pada laporan minggu 9", eq(effectiveProgressAt(p3, "G1", 9).pct, 90));
      }
    }
    // 5) Biaya aktual masa depan tidak bocor (termasuk lewat EVM).
    {
      const p = fixture(8, {
        act: { G1: 1000 },
        commercial: { actualEntries: [
          { id: "AC-3", week: 3, activityId: "G1", category: "X", amount: 2000, note: "" },
          { id: "AC-9", week: 9, activityId: "G1", category: "X", amount: 99999, note: "" },
        ] },
      });
      check("activities(minggu 8).actual = legacy 1000 + entri <=8 (2000)", eq(actOf(activities(p), "G1").actual, 3000), String(actOf(activities(p), "G1")?.actual));
      check("earnedValue(minggu 8).ac tidak memuat aktual minggu 9", eq(earnedValue(p, 8).ac, 3000), String(earnedValue(p, 8).ac));
      check("earnedValue(minggu 10).ac memuat aktual minggu 9", eq(earnedValue(p, 10).ac, 102999));
    }
    // 6) EVM pada minggu lampau identik dengan proyek tanpa data masa depan.
    {
      const withFuture = fixture(8, {
        prog: { G1: 40 },
        commercial: {
          opname: [{ id: "OP-9", week: 9, activityId: "G1", pct: 95, note: "" }],
          actualEntries: [{ id: "AC-9", week: 9, activityId: "G1", category: "X", amount: 99999, note: "" }],
        },
      });
      const clean = fixture(8, { prog: { G1: 40 } });
      const a = earnedValue(withFuture, 4), b = earnedValue(clean, 4);
      check("EV/AC minggu 4 tidak berubah oleh data minggu 9", eq(a.ev, b.ev) && eq(a.ac, b.ac) && eq(a.pv, b.pv), `${a.ev}/${a.ac} vs ${b.ev}/${b.ac}`);
    }
    // 7) Agregat induk memakai progres terpadu berbobot nilai.
    {
      const p = fixture(8, { prog: { G2: 77 }, commercial: { opname: [{ id: "OP-5", week: 5, activityId: "G1", pct: 60, note: "" }] } });
      const ev = earnedValue(p, 8);
      check("EV = 60% x 10.000 + 77% x 30.000 = 29.100", eq(ev.ev, 6000 + 23100), String(ev.ev));
    }
    // 8) Snapshot baseline konsisten dengan resolver pada minggu laporan.
    {
      const p = fixture(8, {
        prog: { G1: 40, G2: 77 },
        commercial: { opname: [
          { id: "OP-5", week: 5, activityId: "G1", pct: 60, note: "" },
          { id: "OP-9", week: 9, activityId: "G1", pct: 95, note: "" },
        ] },
      });
      check("progressSnapshotAt tersedia untuk baseline", typeof progressSnapshotAt === "function");
      if (progressSnapshotAt) {
        const snap8 = progressSnapshotAt(p);
        check("snapshot minggu 8: G1=60 (tanpa 95 masa depan), G2=77 (fallback)", eq(snap8.G1, 60) && eq(snap8.G2, 77), JSON.stringify(snap8));
        const snap4 = progressSnapshotAt(p, 4);
        check("snapshot minggu 4: G1=40 legacy", eq(snap4.G1, 40));
      }
    }
    // 9) Termin: previous tidak memasukkan termin masa depan.
    {
      const p = fixture(8, {
        commercial: {
          opname: [{ id: "OP-5", week: 5, activityId: "G1", pct: 60, note: "" }],
          terms: [{ id: "TRM-9", name: "Termin masa depan", week: 9, gross: 5000, retention: 0, downPayment: 0, previous: 0, net: 5000 }],
        },
      });
      const t = makeTerm(p, "Termin uji", 8);
      check("makeTerm(8): previous hanya termin <= 8, gross = opname kumulatif 8", eq(t.previous, 0) && eq(t.gross, 6000), `${t.previous}/${t.gross}`);
    }
    // 10) Cache per minggu: objek sama, minggu berbeda, hasil berbeda dan konsisten saat kembali.
    {
      const p = fixture(8, { prog: { G1: 40 }, commercial: { opname: [
        { id: "OP-5", week: 5, activityId: "G1", pct: 60, note: "" },
        { id: "OP-9", week: 9, activityId: "G1", pct: 95, note: "" },
      ] } });
      const first4 = actOf(activities(p, 4), "G1").prog;
      const at8 = actOf(activities(p, 8), "G1").prog;
      const back4 = actOf(activities(p, 4), "G1").prog;
      check("cache activities per-minggu tidak tercampur", eq(first4, 40) && eq(at8, 60) && eq(back4, 40), `${first4}/${at8}/${back4}`);
    }
    // 11) Kompresi & data rusak: pct di luar rentang dijepit; minggu NaN diabaikan.
    {
      const p = fixture(8, { prog: { G1: 40 }, commercial: { opname: [
        { id: "OP-X", week: 5, activityId: "G1", pct: 150, note: "" },
        { id: "OP-N", week: NaN, activityId: "G1", pct: 1, note: "" },
      ] } });
      check("pct 150 dijepit ke 100; entri minggu NaN diabaikan", eq(actOf(activities(p), "G1").prog, 100), String(actOf(activities(p), "G1")?.prog));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(fails.length ? `\n${fails.length} GAGAL dari ${n} uji` : `\nSEMUA ${n} UJI LULUS`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error("FATAL", e); process.exit(1); });
