"use client";
// Pemilih lembar RAB untuk panel yang menampilkan satu lembar; proyek tunggal tidak memerlukannya.
import { switchSheet } from "@/domain/multiO";
import { sheetModels } from "@/domain/projectModel";
import { toast } from "@/state/app";
import { multiBlockStore, mutateMulti, useProject } from "@/state/project";

export function PilihLembar() {
  const p = useProject();
  if (!p?.multiRab) return null;
  const lembar = sheetModels(p), gedung = [...new Set(lembar.map((s) => s.buildingName))];
  return (
    <label className="pilih-lembar">Lembar RAB
      <select value={p.multiRab.activeId} onChange={(e) => { const id = e.target.value; if (!mutateMulti("Pindah lembar", (q) => switchSheet(q, id))) toast(multiBlockStore.get().reason ?? "Lembar tidak dapat dibuka"); }}>
        {gedung.map((g) => <optgroup key={g} label={g}>{lembar.filter((s) => s.buildingName === g).map((s) => <option key={s.sheetId} value={s.sheetId}>{s.buildingName} / {s.name}</option>)}</optgroup>)}
      </select>
    </label>
  );
}
