"use client";
// Komponen bersama panel: bilah konteks (mengikuti / mengunci pekerjaan), placeholder kosong, util angka.
import { Lock, LockOpen, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cls } from "@/core/cls";
import { fmt } from "@/core/format";
import type { Row } from "@/domain/compute";
import { useComputed, useProject } from "@/state/project";
import { selectItem, toggleLock, useCtx, usePid } from "@/state/ui";
import { uiStore } from "@/state/ui";
import { useStore } from "@/core/store";

export interface PanelProps {
  panelId: string;
}

/** Baris konteks sebuah panel: pekerjaan aktif, atau pekerjaan yang dikunci. */
export function useCtxRow(panelId: string) {
  const p = useProject();
  const c = useComputed();
  const { id, locked } = useCtx(panelId);
  const row = id && c ? (c.byId.get(id) ?? null) : null;
  return { p, c, row, locked };
}

export function ContextBar({ panelId, row, extra }: { panelId: string; row: Row | null; extra?: ReactNode }) {
  const { locked } = useCtx(panelId);
  return (
    <div className={cls("ctxbar", locked && "locked")}>
      <button
        className="ctx-lock"
        data-lock={panelId}
        title={locked ? "Konteks TERKUNCI pada pekerjaan ini — klik untuk kembali mengikuti pilihan aktif" : "Mengikuti pekerjaan aktif — klik untuk mengunci panel ini pada pekerjaan sekarang (membandingkan dua pekerjaan)"}
        onClick={() => toggleLock(panelId)}
      >
        {locked ? <Lock /> : <LockOpen />}
      </button>
      {locked && <b className="ctx-tag">TERKUNCI</b>}
      {row ? (
        <button className="ctx-item" onClick={() => selectItem(row.id, true)} title="Tampilkan baris ini di RAB">
          <span className="ctx-no">{row.path}</span>
          <span className="ctx-name">{row.name || "(tanpa uraian)"}</span>
        </button>
      ) : (
        <span className="ctx-none">Belum ada pekerjaan dipilih</span>
      )}
      <span className="grow" />
      {extra}
    </div>
  );
}

export function Empty({ icon: I, title, children }: { icon?: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {I && <I className="empty-ico" />}
      <div className="empty-t">{title}</div>
      {children && <div className="empty-b">{children}</div>}
    </div>
  );
}

export function LockBadge({ id }: { id: string }) {
  const p = usePid();
  const locked = useStore(uiStore, (s) => !!s.v[`${p}:lock:${id}`]);
  return locked ? (
    <span className="tab-lock" title="Konteks panel terkunci">
      <Lock />
    </span>
  ) : null;
}

export const N = ({ v, d = 2 }: { v: number; d?: number }) => <>{fmt(v, d)}</>;
export const SimTag = ({ children = "SIMULASI" }: { children?: ReactNode }) => <span className="simtag">{children}</span>;
