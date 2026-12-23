"use client";
// Pemilih cakupan Kurva S yang SAMA dipakai Dokumen 29 (Parameter Laporan) dan
// panel Kendali Multi-RAB. Daftar opsi hanya di sini agar UI tidak menyimpang
// dari laporan/ekspor; penafsiran nilainya di domain/multiO7.resolveScheduleScope.
import type { Project } from "@/domain/types";

/** Kunci setelan UI bersama: satu pilihan mengendalikan pratinjau, Kendali, dan ekspor. */
export const SCHEDULE_SCOPE_KEY = "lap.scheduleScope";
/**
 * Satu nilai bawaan untuk semua pembaca kunci di atas. Panel Kendali secara
 * historis menampilkan gabungan seluruh proyek; memakai bawaan berbeda di
 * Dokumen 29 (dulu "aktif") membuat dua panel menampilkan cakupan berbeda
 * padahal pengguna belum memilih apa pun.
 */
export const SCHEDULE_SCOPE_DEFAULT = "semua";

export function ScheduleScopeSelect({ p, value, onChange, testId }: {
  p: Project;
  value: string;
  onChange: (v: string) => void;
  testId?: string;
}) {
  const buildings = (p.multiRab?.nodes ?? []).filter((n) => n.kind === "gedung");
  // Nilai gedung lama tetap tampil (dinonaktifkan) agar pengguna tahu kenapa kosong,
  // bukan diam-diam diganti ke cakupan lain.
  const stale = value.startsWith("gedung:") && !buildings.some((n) => `gedung:${n.id}` === value);
  return (
    <select className="ni" value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} aria-label="Cakupan Kurva S">
      <option value="aktif">RAB aktif</option>
      <option value="gedung-aktif">Gedung aktif</option>
      <option value="semua">Seluruh proyek</option>
      {stale && <option value={value} disabled>Gedung sebelumnya tidak tersedia</option>}
      {buildings.map((n) => (
        <option key={n.id} value={`gedung:${n.id}`}>Gedung: {n.name}</option>
      ))}
    </select>
  );
}
