"use client";
// Cari & ganti (Ctrl+H). Satu transaksi undo, bekerja lintas seluruh proyek dan melaporkan jumlah penggantian.
import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useStore } from "@/core/store";
import { appStore, toast } from "@/state/app";
import { getProject, mutate } from "@/state/project";
import { selectItem } from "@/state/ui";
import { useComputed } from "@/state/project";
import { openPanel } from "@/state/layout";

export function FindReplace() {
  const open = useStore(appStore, (s) => s.findReplace);
  if (!open) return null;
  return <FindReplaceInner />;
}

function FindReplaceInner() {
  const p = useComputed();
  const pr = getProject();
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [field, setField] = useState<"all" | "name" | "unit" | "ahsp" | "code" | "loc" | "cat">("all");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const close = () => appStore.set({ findReplace: false });
  const prevFocus = useRef<HTMLElement | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    prevFocus.current = document.activeElement as HTMLElement | null;
    formRef.current?.querySelector<HTMLInputElement>('[data-field="find"]')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Tab" && formRef.current) {
        const focusables = Array.from(formRef.current.querySelectorAll<HTMLElement>("input:not(:disabled), select:not(:disabled), button:not(:disabled)"));
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const prev = prevFocus.current;
      if (prev && prev.isConnected) setTimeout(() => prev.focus({ preventScroll: true }), 0);
    };
  }, []);
  const count = () => {
    if (!pr || !find) return 0;
    const needle = caseSensitive ? find : find.toLowerCase();
    let n = 0;
    for (const it of pr.items) {
      const hay = field === "all" ? [it.name, it.unit ?? "", it.ahsp ?? "", it.code ?? "", it.loc ?? "", it.cat ?? ""] : [it[field] ?? ""];
      if (hay.some((h) => (caseSensitive ? h.includes(needle) : h.toLowerCase().includes(needle)))) n++;
    }
    return n;
  };
  const apply = () => {
    if (!pr || !find) return toast("Isi teks yang dicari");
    const needle = caseSensitive ? find : find.toLowerCase();
    let n = 0;
    mutate(`Ganti "${find}" → "${replace}"`, (proj) => {
      const items = proj.items.map((it) => {
        const sub = (t: string) => {
          if (caseSensitive) return t.split(find).join(replace);
          const out = t;
          // ganti global tanpa regex
          let result = "";
          let rest = out;
          let idx: number;
          while ((idx = rest.toLowerCase().indexOf(needle)) >= 0) {
            result += rest.slice(0, idx) + replace;
            rest = rest.slice(idx + needle.length);
          }
          return result + rest;
        };
        let changed = false;
        const doIt = (s?: string) => {
          if (s === undefined) return s;
          const has = caseSensitive ? s.includes(needle) : s.toLowerCase().includes(needle);
          if (!has) return s;
          changed = true;
          return sub(s);
        };
        const out = { ...it };
        if (field === "all" || field === "name") out.name = doIt(out.name)!;
        if (field === "all" || field === "unit") out.unit = doIt(out.unit);
        if (field === "all" || field === "ahsp") out.ahsp = doIt(out.ahsp);
        if (field === "all" || field === "code") out.code = doIt(out.code);
        if (field === "all" || field === "loc") out.loc = doIt(out.loc);
        if (field === "all" || field === "cat") out.cat = doIt(out.cat);
        if (changed) n++;
        return out;
      });
      return { ...proj, items };
    });
    toast(`${n} baris diperbarui — Ctrl+Z untuk mengurungkan`);
    close();
  };
  const jump = () => {
    if (!pr || !find || !p) return;
    const needle = caseSensitive ? find : find.toLowerCase();
    const active = p.rows.find((r) => (caseSensitive ? r.name.includes(needle) : r.name.toLowerCase().includes(needle)));
    if (active) {
      openPanel("doc.rab");
      selectItem(active.id, true);
      close();
    } else toast("Tidak ada hasil di uraian pekerjaan");
  };
  const matches = count();
  return (
    <div className="dlg-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form
        ref={formRef}
        className="dlg"
        role="dialog"
        aria-modal="true"
        onKeyDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <div className="dlg-h">Cari &amp; Ganti</div>
        <label>
          <span>Cari</span>
          <input data-field="find" value={find} placeholder="teks yang dicari…" onChange={(e) => setFind(e.target.value)} />
        </label>
        <label>
          <span>Ganti dengan</span>
          <input data-field="replace" value={replace} placeholder="pengganti…" onChange={(e) => setReplace(e.target.value)} />
        </label>
        <div className="find-opts">
          <label className="find-col">
            <span>Pada kolom</span>
            <select data-field="field" value={field} onChange={(e) => setField(e.target.value as typeof field)}>
              <option value="all">Semua</option>
              <option value="name">Uraian</option>
              <option value="unit">Satuan</option>
              <option value="ahsp">Kode AHSP</option>
              <option value="code">Kode pekerjaan</option>
              <option value="loc">Lokasi</option>
              <option value="cat">Kategori</option>
            </select>
          </label>
          <label className="chk find-case">
            <input type="checkbox" data-field="case" checked={caseSensitive} onChange={(e) => setCaseSensitive(e.target.checked)} /> Peka kapital
          </label>
        </div>
        <p className="muted small">{find ? `${matches} baris cocok. Pergantian berlaku ke seluruh proyek dan menjadi satu transaksi undo.` : ""}</p>
        <div className="dlg-act">
          <button type="button" className="btn" onClick={jump} title="Loncat ke hasil pertama di lembar RAB">
            <Search /> Temukan
          </button>
          <button type="button" className="btn" onClick={close}>
            Batal
          </button>
          <button type="submit" className="btn primary" data-act="fr-apply" disabled={!find || !matches}>
            Ganti semua ({matches})
          </button>
        </div>
      </form>
    </div>
  );
}
