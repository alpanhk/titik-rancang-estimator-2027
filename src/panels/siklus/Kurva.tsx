"use client";
import { fmt } from "@/core/format";
import type { TitikKurva } from "@/domain/siklus/hitung";

/** Kurva S rencana (garis putus) dan realisasi (garis tebal) dengan penanda minggu status. */
export function Kurva({ data, tinggi = 230 }: { data: readonly TitikKurva[]; tinggi?: number }) {
  const W = 720, H = tinggi, L = 38, R = 14, T = 12, B = 26, n = Math.max(1, data.length - 1), x = (i: number) => L + (i / n) * (W - L - R), y = (v: number) => T + (1 - v / 100) * (H - T - B);
  const ada = data.filter((d) => d.real !== null), akhir = ada[ada.length - 1], garis = (a: readonly TitikKurva[], f: (d: TitikKurva) => number) => a.map((d, i) => `${i ? "L" : "M"}${x(d.minggu).toFixed(1)} ${y(f(d)).toFixed(1)}`).join("");
  const rencana = akhir ? data[akhir.minggu]?.rencana ?? 0 : 0, langkah = n > 40 ? 8 : 4, kanan = akhir ? x(akhir.minggu) > W - 190 : false;
  return (
    <figure className="sk-kurva">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={akhir ? `Kurva S. Minggu ${akhir.minggu}: rencana ${fmt(rencana)}%, realisasi ${fmt(akhir.real ?? 0)}%` : "Kurva S rencana"}>
        {[0, 25, 50, 75, 100].map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="g" /><text x={L - 6} y={y(v) + 3.5} textAnchor="end">{v}%</text></g>)}
        {data.filter((d) => d.minggu % langkah === 0).map((d) => <text key={d.minggu} x={x(d.minggu)} y={H - 8} textAnchor="middle">{d.minggu}</text>)}
        <path d={garis(data, (d) => d.rencana)} className="r" />
        {ada.length > 1 && <path d={garis(ada, (d) => d.real ?? 0)} className="n" />}
        {akhir && akhir.minggu > 0 && <g><line x1={x(akhir.minggu)} x2={x(akhir.minggu)} y1={T} y2={H - B} className="s" /><circle cx={x(akhir.minggu)} cy={y(akhir.real ?? 0)} r={4} className="t" /><text className="k" x={x(akhir.minggu) + (kanan ? -8 : 8)} y={y(akhir.real ?? 0) + 18} textAnchor={kanan ? "end" : "start"}>Minggu {akhir.minggu}: {fmt(akhir.real ?? 0)}%</text></g>}
      </svg>
      <figcaption><span className="kr" /> Rencana <span className="kn" /> Realisasi opname <span className="muted">sumbu mendatar: minggu</span></figcaption>
    </figure>
  );
}
