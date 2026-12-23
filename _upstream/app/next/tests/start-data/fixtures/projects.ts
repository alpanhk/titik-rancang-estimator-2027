// Pembangun proyek sintetis untuk artefak START_DATA. Tidak memakai data pengguna.
import { emptyProject } from "../../../src/data/sample";
import { addNode, enableMulti, replaceSheet } from "../../../src/domain/multiO";
import type { Project, VolRow } from "../../../src/domain/types";
import { legacyVolToTable } from "../../../src/domain/volumeP1";

/** Proyek tunggal dengan dua baris pekerjaan dan metadata jadwal/progres. */
export function simpleProject(id = "P-SEDERHANA", extra: Partial<Project> = {}): Project {
  const base = emptyProject(id, `Proyek ${id}`, "", false);
  return {
    ...base,
    items: [
      { id: "WI-A", level: 1, type: "item", name: "Galian tanah", unit: "m3", qty: 2, price: 1000 },
      { id: "WI-B", level: 1, type: "item", name: "Pasangan bata", unit: "m2", qty: 3, price: 2000 },
    ],
    notes: { "WI-A": "catatan A" },
    sched: { "WI-A": { start: 1, dur: 2 } },
    prog: { "WI-A": 25 },
    act: { "WI-A": 500 },
    ...extra,
  };
}

/** Baris rincian lama (bentuk sebelum tabel fleksibel), termasuk medan opsional. */
export function legacyVolRows(): VolRow[] {
  return [
    { id: "VR-1", ket: "Panjang", kind: "p", n: 1, p: 12.5 },
    { id: "VR-2", ket: "Lebar", kind: "pl", n: 2, p: 3, l: 2, unit: "m", dec: 2 },
    { id: "VR-3", ket: "Kurang", kind: "n", n: -1.5 },
  ];
}

/** Proyek dengan data volume P (tabel fleksibel) pada baris pertama. */
export function volumeProject(id = "P-VOLUME"): Project {
  const p = simpleProject(id);
  p.items[0] = { ...p.items[0], volTables: [legacyVolToTable(legacyVolRows())] };
  return p;
}

/** Proyek multi-RAB: satu lokasi → gedung → RAB dengan sheet terisi. */
export function multiProject(id = "P-MULTI"): Project {
  let p = enableMulti(simpleProject(id), "RAB Induk");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lokasi Uji" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "R1", parentId: "G1", kind: "rab", name: "RAB Uji" });
  p = replaceSheet(p, "R1", simpleProject(`${id}-R1`));
  return p;
}
