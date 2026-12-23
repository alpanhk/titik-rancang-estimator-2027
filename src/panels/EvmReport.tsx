"use client";
// Komponen tampilan EVM (ID 47) untuk panels/laporan.tsx.
// Disiapkan oleh A14; panels/laporan.tsx milik integrator A23 TIDAK diubah dari sini.
// Sumber angka: builder G6 "47" yang sama dengan ekspor Excel (ctxOf60 → evmAt → earnedValue),
// sehingga layar, XLSX dan PDF tidak dapat menampilkan angka EVM yang berbeda.
import { useMemo } from "react";
import { fmt } from "@/core/format";
import { ctxOf60 } from "@/domain/reports";
import { G6 } from "@/domain/reports/g6";
import { cellVal, type Cell, type Column } from "@/domain/reports/contract";
import type { Project } from "@/domain/types";

const fmtCell = (cell: Cell, kind?: Column["kind"]): string => {
  const v = cellVal(cell);
  if (v === null) return "—";
  if (typeof v !== "number") return String(v);
  if (kind === "pct") return `${fmt(v, 2)}%`;
  if (kind === "money" || kind === "num") return fmt(v, 2);
  return String(v);
};

/**
 * Isi laporan EVM (ID 47) dari satu builder G6.
 * Penyisipan yang disarankan di panels/laporan.tsx (lihat S/A14/api.md):
 * di cabang `else if (effId === "47")`, ganti tabel indikator legacy dengan
 * `<EvmReportView p={p} />` dan pertahankan tabel cash flow bila masih diinginkan.
 */
export function EvmReportView({ p }: { p: Project }) {
  const doc = useMemo(() => G6["47"](ctxOf60(p)), [p]);
  return (
    <div data-evm-report="47">
      {doc.blockers.length > 0 && (
        <div className="notice bad" data-report-blocked role="alert">
          Final ditahan — {doc.blockers.join(" ")}
        </div>
      )}
      {doc.sections.map((sec, si) => (
        <div className="blk" key={si}>
          {sec.title && <h3>{sec.title}</h3>}
          {sec.note && <p className="muted">{sec.note}</p>}
          <table>
            <thead>
              <tr>
                {sec.columns.map((col, ci) => (
                  <th key={ci} className={col.kind && col.kind !== "text" ? "num" : undefined} style={col.width ? { width: col.width } : undefined}>
                    {col.label}
                    {col.unit ? ` (${col.unit})` : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sec.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((cell, ci) => (
                    <td key={ci} className={sec.columns[ci]?.kind && sec.columns[ci]?.kind !== "text" ? "num" : undefined}>
                      {fmtCell(cell, sec.columns[ci]?.kind)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <details className="audit-lampiran">
        <summary>Lampiran audit — jejak sumber perhitungan</summary>
        {doc.traces.map((t, i) => (
          <p key={i} className="muted">
            {t}
          </p>
        ))}
      </details>
    </div>
  );
}
