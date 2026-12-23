// MOCK BIM ADAPTER — model struktur sintetis (bukan koneksi Revit/IFC asli).
// Elemen dibangkitkan dari parameter grid; kuantitas pekerjaan diturunkan dari dimensi elemen lewat Measurement Rules.
import type { ElFilter, Measure, ModelElement, Project, VolKind, VolRow } from "./types";
import { volRowValue } from "./volume";

export type BimEl = ModelElement;

export const GRID_X = [0, 6, 12, 18, 24];
export const GRID_Y = [0, 5, 10, 15];
export const LEVELS = [
  { name: "Lantai 1", z: 0, h: 4.0, top: "Lantai 2" },
  { name: "Lantai 2", z: 4.0, h: 3.6, top: "Lantai 3" },
  { name: "Lantai 3", z: 7.6, h: 3.6, top: "Atap" },
];
export const BESI_RATIO: Record<string, number> = { Pondasi: 110, Sloof: 140, Kolom: 180, Balok: 170, Pelat: 105 };
export const BIM_CATS = ["Pondasi", "Sloof", "Kolom", "Balok", "Pelat"];

function build(): BimEl[] {
  const out: BimEl[] = [];
  let id = 310000;
  const ax = "ABCDE";
  const add = (e: Omit<BimEl, "id">) => out.push({ ...e, id: (id += 7) });
  // Footplat
  GRID_X.forEach((gx, i) =>
    GRID_Y.forEach((gy, j) =>
      add({ cat: "Pondasi", type: "F1 160×160", level: "Pondasi", mark: `F1-${ax[i]}${j + 1}`, x: gx - 0.8, y: gy - 0.8, z: -1.5, dx: 1.6, dy: 1.6, dz: 0.4, b: 1.6, h: 0.4, len: 1.6 }),
    ),
  );
  const beams = (level: string, zTop: number, cat: string, tx: string, bx: number, hx: number, ty: string, by: number, hy: number) => {
    GRID_Y.forEach((gy, j) => {
      for (let i = 0; i < GRID_X.length - 1; i++)
        add({ cat, type: tx, level, mark: `${tx.split(" ")[0]}-${level.replace("Lantai ", "L")}-${ax[i]}${ax[i + 1]}${j + 1}`, x: GRID_X[i], y: gy - bx / 2, z: zTop - hx, dx: 6, dy: bx, dz: hx, b: bx, h: hx, len: 6 });
    });
    GRID_X.forEach((gx, i) => {
      for (let j = 0; j < GRID_Y.length - 1; j++)
        add({ cat, type: ty, level, mark: `${ty.split(" ")[0]}-${level.replace("Lantai ", "L")}-${ax[i]}${j + 1}${j + 2}`, x: gx - by / 2, y: GRID_Y[j], z: zTop - hy, dx: by, dy: 5, dz: hy, b: by, h: hy, len: 5 });
    });
  };
  // Sloof (penampang sama di kedua arah)
  beams("Pondasi", 0, "Sloof", "S1 25×40", 0.25, 0.4, "S1 25×40", 0.25, 0.4);
  LEVELS.forEach((lv) => {
    GRID_X.forEach((gx, i) =>
      GRID_Y.forEach((gy, j) =>
        add({ cat: "Kolom", type: "K1 40×40", level: lv.name, mark: `K1-${lv.name.replace("Lantai ", "L")}-${ax[i]}${j + 1}`, x: gx - 0.2, y: gy - 0.2, z: lv.z, dx: 0.4, dy: 0.4, dz: lv.h, b: 0.4, h: 0.4, len: lv.h }),
      ),
    );
    const zt = lv.z + lv.h;
    beams(lv.top, zt, "Balok", "B1 30×50", 0.3, 0.5, "B2 25×40", 0.25, 0.4);
    for (let i = 0; i < GRID_X.length - 1; i++)
      for (let j = 0; j < GRID_Y.length - 1; j++)
        add({ cat: "Pelat", type: "S1 t=12", level: lv.top, mark: `S1-${lv.top.replace("Lantai ", "L")}-${ax[i]}${j + 1}`, x: GRID_X[i], y: GRID_Y[j], z: zt - 0.12, dx: 6, dy: 5, dz: 0.12, b: 5, h: 0.12, len: 6 });
  });
  return out;
}

export const MODEL: BimEl[] = build();
export const EL_MAP = new Map(MODEL.map((e) => [e.id, e]));

export function simulatedRevision(rev = 1): BimEl[] {
  if (rev <= 1) return MODEL;
  return MODEL.map((e) => {
    let out = { ...e };
    if (rev >= 2 && e.cat === "Balok" && e.type.startsWith("B1")) out = { ...out, h: .55, dz: .55, z: e.z - .05, type: "B1 30×55" };
    if (rev >= 3 && e.cat === "Kolom" && e.level === "Lantai 3") out = { ...out, b: .45, h: .45, dx: .45, dy: .45, type: "K1 45×45" };
    if (rev >= 3 && e.cat === "Pelat" && e.level === "Atap") out = { ...out, h: .13, dz: .13, z: e.z - .01, type: "S1 t=13" };
    return out;
  });
}
export const modelForProject = (p?: Project | null) => p?.bim?.elements?.length ? p.bim.elements : simulatedRevision(p?.bim?.revision ?? 1);
export function matchEls(f?: ElFilter | null, model: BimEl[] = MODEL): BimEl[] {
  if (!f) return [];
  return model.filter((e) => elMatches(e, f) || (e.cat===f.cat && (!f.level || e.level===f.level) && !!f.type && e.type.split(" ")[0]===f.type.split(" ")[0]));
}
export const elementSignature = (e:BimEl) => [e.cat,e.type,e.level,e.mark,e.x,e.y,e.z,e.dx,e.dy,e.dz,e.b,e.h,e.len].join("|");
export interface ModelChange { id:number; kind:"baru"|"hilang"|"berubah"; label:string }
export function diffModel(before: Record<string,string>, current:BimEl[]):ModelChange[] {
  const cur=new Map(current.map(e=>[String(e.id),e])); const out:ModelChange[]=[];
  for(const e of current){const old=before[String(e.id)]; if(!old)out.push({id:e.id,kind:"baru",label:`${e.mark} · ${e.type}`}); else if(old!==elementSignature(e))out.push({id:e.id,kind:"berubah",label:`${e.mark} · ${e.type} · ${e.level}`});}
  for(const id of Object.keys(before)) if(!cur.has(id)) out.push({id:Number(id),kind:"hilang",label:before[id].split("|").slice(0,4).join(" · ")});
  return out;
}
export function parseIfcStep(text:string){
  const entities:{id:string;type:string;name:string}[]=[];
  const re=/#(\d+)\s*=\s*(IFC[A-Z0-9_]+)\(([^;]*)\)\s*;/gi; let m:RegExpExecArray|null;
  const keep=/BEAM|COLUMN|SLAB|FOOTING|PILE|WALL|DOOR|WINDOW|ROOF|STAIR/i;
  while((m=re.exec(text)) && entities.length<20000){ if(!keep.test(m[2]))continue; const quoted=[...m[3].matchAll(/'([^']*)'/g)].map(x=>x[1]); entities.push({id:m[1],type:m[2].toUpperCase(),name:quoted[1]||quoted[0]||`#${m[1]}`});}
  return entities;
}
export function validateConnector(raw:unknown):BimEl[]|string{
  const arr=Array.isArray(raw)?raw:(raw as {elements?:unknown})?.elements;
  if(!Array.isArray(arr))return "JSON konektor harus berupa array elements";
  if(arr.length>100000)return "Model melebihi 100.000 elemen";
  const seen=new Set<number>(); const out:BimEl[]=[];
  for(const [i,x] of arr.entries()){ if(!x||typeof x!=="object")return `Elemen ${i+1} tidak valid`; const e=x as Record<string,unknown>; const nums=["id","x","y","z","dx","dy","dz","b","h","len"] as const;
    if(nums.some(k=>typeof e[k]!=="number"||!Number.isFinite(e[k])))return `Elemen ${i+1}: dimensi/posisi harus numerik`;
    if(seen.has(e.id as number))return `ID elemen ganda ${e.id}`; seen.add(e.id as number);
    out.push({id:e.id as number,cat:String(e.cat||"Lainnya"),type:String(e.type||"Tanpa tipe"),level:String(e.level||"—"),mark:String(e.mark||e.id),x:e.x as number,y:e.y as number,z:e.z as number,dx:e.dx as number,dy:e.dy as number,dz:e.dz as number,b:e.b as number,h:e.h as number,len:e.len as number,globalId:e.globalId?String(e.globalId):undefined,material:e.material?String(e.material):undefined});
  } return out;
}
export const elMatches = (e: BimEl, f?: ElFilter | null) => !!f && e.cat === f.cat && (!f.type || e.type === f.type) && (!f.level || e.level === f.level);

export interface Rule {
  id: string;
  cat: string;
  measure: Measure;
  besaran: string;
  kind: VolKind;
  unit: string;
  ahsp: string;
}

// Satu elemen → beberapa pekerjaan (beton m³, bekisting m², pembesian kg).
export const RULES: Rule[] = [
  { id: "MR-01", cat: "Pondasi", measure: "beton", besaran: "Volume = P × L × T", kind: "plt", unit: "m³", ahsp: "B.02" },
  { id: "MR-02", cat: "Pondasi", measure: "bekisting", besaran: "Selimut = 2 × (L + T) × tebal", kind: "keliling", unit: "m²", ahsp: "B.04" },
  { id: "MR-03", cat: "Pondasi", measure: "besi", besaran: "Berat = Volume × 110 kg/m³", kind: "faktor", unit: "kg", ahsp: "B.03" },
  { id: "MR-04", cat: "Sloof", measure: "beton", besaran: "Volume = L × b × h", kind: "plt", unit: "m³", ahsp: "B.02" },
  { id: "MR-05", cat: "Sloof", measure: "bekisting", besaran: "Dua sisi = 2 × h × L", kind: "sisi2", unit: "m²", ahsp: "B.04" },
  { id: "MR-06", cat: "Sloof", measure: "besi", besaran: "Berat = Volume × 140 kg/m³", kind: "faktor", unit: "kg", ahsp: "B.03" },
  { id: "MR-07", cat: "Kolom", measure: "beton", besaran: "Volume = H × b × h", kind: "plt", unit: "m³", ahsp: "B.02" },
  { id: "MR-08", cat: "Kolom", measure: "bekisting", besaran: "Selimut = 2 × (b + h) × H", kind: "keliling", unit: "m²", ahsp: "B.05" },
  { id: "MR-09", cat: "Kolom", measure: "besi", besaran: "Berat = Volume × 180 kg/m³", kind: "faktor", unit: "kg", ahsp: "B.03" },
  { id: "MR-10", cat: "Balok", measure: "beton", besaran: "Volume = L × b × h", kind: "plt", unit: "m³", ahsp: "B.02" },
  { id: "MR-11", cat: "Balok", measure: "bekisting", besaran: "Tiga sisi = (b + 2h) × L", kind: "balok3", unit: "m²", ahsp: "B.06" },
  { id: "MR-12", cat: "Balok", measure: "besi", besaran: "Berat = Volume × 170 kg/m³", kind: "faktor", unit: "kg", ahsp: "B.03" },
  { id: "MR-13", cat: "Pelat", measure: "beton", besaran: "Volume = P × L × tebal", kind: "plt", unit: "m³", ahsp: "B.02" },
  { id: "MR-14", cat: "Pelat", measure: "bekisting", besaran: "Luas = P × L", kind: "pl", unit: "m²", ahsp: "B.07" },
  { id: "MR-15", cat: "Pelat", measure: "besi", besaran: "Berat = Volume × 105 kg/m³", kind: "faktor", unit: "kg", ahsp: "B.03" },
];

export const ruleFor = (cat: string, m: Measure) => RULES.find((r) => r.cat === cat && r.measure === m);

function rowFor(e: BimEl, m: Measure, n: number, id: string, ket: string, steelRatio?: number): VolRow {
  const rule = ruleFor(e.cat, m);
  const kind: VolKind = rule?.kind ?? "plt";
  const base: VolRow = { id, ket, kind, n, p: e.len, l: e.b, t: e.h, src: "bim" };
  if (e.cat === "Pondasi" && m === "bekisting") return { ...base, p: e.h, l: e.b, t: e.len };
  if (e.cat === "Kolom" && m === "bekisting") return { ...base, p: e.len, l: e.b, t: e.h };
  if (m === "besi") return { ...base, k: steelRatio ?? BESI_RATIO[e.cat] ?? 120 };
  return base;
}

/** Kuantitas satu elemen untuk satu jenis ukuran. */
export const measureEl = (e: BimEl, m: Measure, steelRatio?: number) => volRowValue(rowFor(e, m, 1, "x", "", steelRatio));

/** Baris rincian volume hasil pengelompokan elemen berdimensi sama. */
export function volRowsFor(f: ElFilter, m: Measure, idPrefix: string, model: BimEl[] = MODEL, steelRatio?: number): VolRow[] {
  const groups = new Map<string, { e: BimEl; n: number }>();
  matchEls(f, model).forEach((e) => {
    const k = `${e.type}|${e.b}|${e.h}|${e.len}`;
    const g = groups.get(k);
    if (g) g.n++;
    else groups.set(k, { e, n: 1 });
  });
  return [...groups.values()].map((g, i) => rowFor(g.e, m, g.n, `${idPrefix}-v${i + 1}`, `${g.e.type} · ${g.e.level} · L=${String(g.e.len).replace(".", ",")} m`));
}
