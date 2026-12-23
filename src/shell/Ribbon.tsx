"use client";
// Ribbon bertab yang ringkas. Isi tab hanya merujuk id perintah pada Command Registry.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronsRight, ChevronUp, FilePlus2, Rows2, Rows3, X } from "lucide-react";
import { cls } from "@/core/cls";
import { useStore } from "@/core/store";
import { SAMPLE_ID } from "@/data/sample";
import { CMD, newProjectDialog } from "@/registry/commands";
import { PANEL_MAP } from "@/registry/meta";
import { appStore, openMenu, type MenuItem } from "@/state/app";
import { layoutStore } from "@/state/layout";
import { projectStore, useProject } from "@/state/project";
import { uiStore } from "@/state/ui";

type Col = string | string[];
interface RGroup {
  label: string;
  cols: Col[];
}
interface RTab {
  id: string;
  label: string;
  groups: RGroup[];
  ctx?: boolean;
}

// Pedoman ribbon Microsoft: paling banyak 7 tab inti, 3–6 perintah per grup, tidak ada perintah yang muncul di dua tab.
// Register dan dokumen per peran berada di menu ruang kerja masing-masing, bukan di ribbon.
const TABS: RTab[] = [
  { id: "proyek", label: "Proyek", groups: [
    { label: "Proyek", cols: ["open:doc.siklus", "open:doc.paket", "open:tool.info"] },
    { label: "Ruang kerja", cols: ["open:doc.perencana", "open:doc.pengawas", "open:doc.kontraktor"] },
    { label: "Versi", cols: [["cloud.save", "open:doc.cloud", "open:doc.banding"]] },
  ] },
  { id: "rab", label: "RAB", groups: [
    { label: "Lembar", cols: ["open:doc.rab", "open:doc.volume", "open:doc.rekap"] },
    { label: "Sisipkan", cols: ["rab.addItem", ["rab.addBab", "rab.addSub", "rab.delete"], ["rab.paste", "rab.importXlsx"]] },
    { label: "Susun baris", cols: [["rab.up", "rab.down", "rab.find"], ["rab.indent", "rab.outdent", "rab.goto"]] },
    { label: "Pekerjaan terpilih", cols: ["open:tool.ahsp", ["open:tool.props", "open:tool.note", "open:tool.valid"]] },
  ] },
  { id: "harga", label: "Harga & Analisis", groups: [
    { label: "Harga satuan", cols: ["open:doc.ahsp", "open:doc.database", "open:tool.hsd", ["open:tool.db", "open:tool.resources", "open:tool.pustaka"]] },
    { label: "Analisis & tender", cols: ["an.menu", "open:doc.tender", "open:tool.chart"] },
  ] },
  { id: "jadwal", label: "Jadwal & Biaya", groups: [
    { label: "Jadwal", cols: ["open:doc.jadwal", "open:doc.planning", "jadwal.kurva"] },
    { label: "Pengendalian", cols: ["open:doc.kontrol", "open:doc.commercial", "open:tool.cost"] },
  ] },
  { id: "dokumen", label: "Dokumen", groups: [
    { label: "Dokumen", cols: ["dok.daftar", "open:doc.exportStudio", "open:doc.data"] },
    { label: "Keluaran", cols: ["lap.print", ["lap.pdf", "lap.csv"]] },
  ] },
  { id: "bim", label: "BIM", groups: [
    { label: "Model", cols: ["open:doc.bim", "open:tool.bim", ["open:tool.els", "open:tool.elprop", "open:tool.rules"]] },
    { label: "Sumber", cols: [["bim.sync", "bim.ifc", "bim.link"]] },
    { label: "Tampilan model", cols: [["bim.rotL", "bim.rotR", "bim.iso"]] },
    { label: "Simulasi 4D", cols: ["open:tool.tl", ["tl.play", "tl.model"]] },
  ] },
  { id: "tampilan", label: "Tampilan", groups: [
    { label: "Susunan panel", cols: ["ws.menu", ["ws.saveAs", "ws.reset", "ws.lock"]] },
    { label: "Panel", cols: ["view.panels", ["view.max", "window.detachPanel", "ws.rescue"]] },
    { label: "Bantuan", cols: ["help.open", ["view.palette", "open:tool.hist", "view.ribbonMode"]] },
  ] },
  { id: "ctx.volume", label: "Alat Volume", ctx: true, groups: [
    { label: "Perhitungan", cols: ["vol.addRow", "open:tool.calc", "open:tool.bbs"] },
    { label: "Data volume", cols: [["open:tool.volp5", "open:tool.volref", "open:tool.volaudit"], ["open:tool.volexport", "rab.goto"]] },
  ] },
];

/** Tab ribbon mengikuti lembar yang dibuka; saat pengguna sedang di tab Tampilan, tab tidak dipindahkan. */
const TAB_LEMBAR: Record<string, string> = {
  "doc.siklus": "proyek", "doc.paket": "proyek", "doc.perencana": "proyek", "doc.pengawas": "proyek", "doc.kontraktor": "proyek", "doc.cloud": "proyek", "doc.banding": "proyek", "doc.rab": "rab", "doc.volume": "rab", "doc.rekap": "rab",
  "doc.ahsp": "harga", "doc.database": "harga", "doc.analisis": "harga", "doc.tender": "harga", "doc.jadwal": "jadwal", "doc.planning": "jadwal", "doc.kontrol": "jadwal", "doc.commercial": "jadwal", "doc.dokumen": "dokumen", "doc.exportStudio": "dokumen", "doc.data": "dokumen", "doc.bim": "bim",
};

const below = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 2 };
};

// Ikon-saja pada mode ribbon satu baris ringkas agar seluruh tab (termasuk Estimasi & Tampilan) muat utuh di 1280 px tanpa kliping.
const COMPACT_ICON_ONLY = new Set([
  "rab.delete", "rab.up", "rab.down", "rab.outdent", "rab.indent", "rab.find",
  "rab.expandAll", "rab.collapseAll", "rab.goto", "view.max", "bim.rotL", "bim.rotR",
  "ws.saveAs", "ws.rename", "ws.delete", "ws.rescue", "view.ribbonMode", "view.ribbon", "view.palette",
  "open:tool.hist", "ctx.lock",
]);
const COMPACT_LABEL: Record<string, string> = {
  "rab.addItem": "Pekerjaan",
  "rab.addBab": "Bab",
  "rab.addSub": "Sub",
  "rab.paste": "Tempel",
  "open:tool.ahsp": "AHSP",
  "open:doc.volume": "Volume",
  "open:tool.volp5": "Param",
  "open:tool.volref": "Referensi",
  "open:tool.volaudit": "Audit",
  "open:tool.volexport": "Ekspor",
  "open:tool.props": "Properti",
  "open:tool.note": "Catatan",
  "open:tool.valid": "Validasi",
  "open:tool.calc": "Kalkulator",
  "open:tool.info": "Info",
  "open:tool.resources": "SDA",
  "open:tool.nav": "Navigator",
  "open:doc.rab": "RAB",
  "open:doc.ahsp": "Analisa",
  "open:doc.rekap": "Rekap",
  "open:doc.database": "Database",
  "open:tool.db": "Master",
  "vol.addRow": "Baris",
  "ws.estimasi": "Estimasi",
  "ws.analisa": "Analisa",
  "ws.qto": "QTO",
  "ws.bim": "BIM",
  "ws.plan": "Plan",
  "ws.lapor": "Lapor",
  "ws.lock": "Kunci",
  "ws.menu": "Workspace",
  "view.panels": "Panel",
};
const PRIMARY_CMD = new Set(["rab.addItem"]);

function RButton({ id, large, compact, onRun }: { id: string; large?: boolean; compact?: boolean; onRun: () => void }) {
  const c = CMD.get(id);
  if (!c) return null;
  const en = c.enabled ? c.enabled() : true;
  const on = c.checked ? c.checked() : false;
  const iconOnly = !!compact && COMPACT_ICON_ONLY.has(id) && !c.menu;
  const label = compact && COMPACT_LABEL[id] ? COMPACT_LABEL[id] : (c.short ?? c.title);
  const I = c.icon;
  return (
    <button
      className={cls("rbtn", compact ? "cp" : large ? "lg" : "sm", iconOnly && "io", PRIMARY_CMD.has(id) && "pri", on && "on")}
      disabled={!en}
      data-cmd={id}
      aria-label={iconOnly ? c.title : undefined}
      title={`${c.title}${c.keys ? ` (${c.keys})` : ""}${c.tip ? `\n${c.tip}` : ""}`}
      onClick={(e) => {
        if (c.menu) openMenu(below(e.currentTarget), c.menu());
        else {
          c.run();
          onRun();
        }
      }}
    >
      <I className="main" />
      {!iconOnly && (
        <span>
          {label}
          {c.menu && <ChevronDown className="caret" />}
        </span>
      )}
    </button>
  );
}

function Group({ g, compact, onRun }: { g: RGroup; compact?: boolean; onRun: () => void }) {
  return (
    <div className={cls("rg", compact && "cp")} title={compact ? g.label : undefined}>
      <div className="rg-cols">
        {compact
          ? g.cols.flat().map((id) => <RButton key={id} id={id} compact onRun={onRun} />)
          : g.cols.map((col, i) =>
              typeof col === "string" ? (
                <RButton key={i} id={col} large onRun={onRun} />
              ) : (
                <div key={i} className="rcol">
                  {col.map((id) => (
                    <RButton key={id} id={id} onRun={onRun} />
                  ))}
                </div>
              ),
            )}
      </div>
      <div className="rg-l">{compact && g.label === "Rincian pekerjaan aktif" ? "Rincian" : g.label}</div>
    </div>
  );
}

function RibbonBody({ tab, floating, compact, onRun }: { tab: RTab; floating: boolean; compact: boolean; onRun: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const meas = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(tab.groups.length);
  useLayoutEffect(() => {
    const el = ref.current;
    const me = meas.current;
    if (!el || !me) return;
    const calc = () => {
      const avail = el.clientWidth - 6;
      const ws = Array.from(me.children).map((x) => (x as HTMLElement).offsetWidth);
      if (ws.reduce((a, b) => a + b, 0) <= avail) return setVisible(ws.length);
      let sum = 0;
      let n = 0;
      for (; n < ws.length; n++) {
        if (sum + ws[n] > avail - 74) break;
        sum += ws[n];
      }
      setVisible(n);
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tab.id, compact]);
  const hidden = tab.groups.slice(visible);
  const overflowMenu = (): MenuItem[] =>
    hidden.flatMap((g) => [
      { head: g.label } as MenuItem,
      ...g.cols.flat().flatMap((id): MenuItem[] => {
        const c = CMD.get(id);
        if (!c) return [];
        if (c.menu) return c.menu();
        return [{ label: c.title, icon: c.icon, keys: c.keys, disabled: c.enabled ? !c.enabled() : false, checked: c.checked ? c.checked() : false, run: c.run }];
      }),
    ]);
  return (
    <div className={cls("rb-body", compact && "cp", floating && "floating")} ref={ref}>
      <div className="rb-measure" ref={meas} aria-hidden>
        {tab.groups.map((g) => (
          <Group key={g.label} g={g} compact={compact} onRun={() => undefined} />
        ))}
      </div>
      {tab.groups.slice(0, visible).map((g) => (
        <Group key={g.label} g={g} compact={compact} onRun={onRun} />
      ))}
      {hidden.length > 0 && (
        <button className="rb-more" data-act="ribbon-more" title={`Perintah lainnya: ${hidden.map((g) => g.label).join(", ")}`} onClick={(e) => openMenu(below(e.currentTarget), overflowMenu())}>
          <ChevronsRight />
          <span>Lainnya</span>
        </button>
      )}
    </div>
  );
}

export function Ribbon() {
  const ls = useStore(layoutStore, (s) => s);
  const p = useProject();
  useStore(projectStore, (s) => s);
  useStore(uiStore, (s) => s.v);
  const [peek, setPeek] = useState(false);
  const compact = ls.ribbonCompact === true;
  const ctxId = ls.focus ? PANEL_MAP.get(ls.focus)?.ctx : undefined;
  const tabs = TABS.filter((t) => !t.ctx || t.id === ctxId);
  const cur = tabs.find((t) => t.id === ls.ribbonTab) ?? tabs[0];
  const wrap = useRef<HTMLDivElement>(null);
  const fokus = ls.focus;
  useEffect(() => { const t = fokus ? TAB_LEMBAR[fokus] : undefined; if (t && layoutStore.get().ribbonTab !== "tampilan" && layoutStore.get().ribbonTab !== t) layoutStore.set({ ribbonTab: t }); }, [fokus]);
  useEffect(() => {
    if (!peek) return;
    const on = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!wrap.current?.contains(t) && !t?.closest?.(".ctx-menu")) setPeek(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPeek(false);
      }
    };
    window.addEventListener("pointerdown", on, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", on, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [peek]);
  const toggle = () => layoutStore.set({ ribbonCollapsed: !ls.ribbonCollapsed });
  const toggleMode = () => layoutStore.set({ ribbonCompact: !compact, ribbonCollapsed: false });
  const showSampleHint = !!p && p.id === SAMPLE_ID && ls.hint;
  return (
    <div className={cls("ribbon", compact && "cp")} ref={wrap}>
      <div className="rb-tabs">
        <button className="rb-file" data-act="file" title="Proyek baru, buka, simpan, ekspor, reset simulasi" onClick={() => appStore.set({ file: !appStore.get().file })}>
          Berkas
        </button>
        <div className="rb-tablist" role="tablist" aria-label="Tab Ribbon">
        {tabs.map((t, ti) => (
          <button
            key={t.id}
            role="tab"
            tabIndex={t.id === cur.id ? 0 : -1}
            aria-selected={t.id === cur.id && (!ls.ribbonCollapsed || peek)}
            className={cls("rb-tab", t.id === cur.id && (!ls.ribbonCollapsed || peek) && "on", t.ctx && "ctx")}
            data-rtab={t.id}
            title={t.ctx ? "Tab kontekstual — muncul sesuai panel yang sedang aktif" : "Klik ganda untuk menciutkan / menampilkan ribbon"}
            onClick={() => {
              if (ls.ribbonCollapsed) setPeek(!(peek && t.id === cur.id));
              layoutStore.set({ ribbonTab: t.id });
            }}
            onDoubleClick={toggle}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
                e.preventDefault();
                const ni = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (ti + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
                const nt = tabs[ni];
                layoutStore.set({ ribbonTab: nt.id });
                wrap.current?.querySelector<HTMLButtonElement>(`[data-rtab="${nt.id}"]`)?.focus();
              }
            }}
          >
            {t.label}
          </button>
        ))}
        </div>
        <span className="grow" />
        {showSampleHint && (
          <span className="rb-hint" title="Anda sedang membuka proyek contoh. Semua perubahan tersimpan di browser ini saja.">
            <span className="rb-hint-t">Proyek contoh</span>
            <button className="rb-hint-new" data-act="hint-new" onClick={newProjectDialog}>
              <FilePlus2 /> Proyek baru
            </button>
            <button className="rb-hint-x" aria-label="Tutup pemberitahuan proyek contoh" title="Tutup" onClick={() => layoutStore.set({ hint: false })}>
              <X />
            </button>
          </span>
        )}
        <button
          className="rb-col"
          data-act="ribbon-mode"
          aria-label={compact ? "Ubah ke ribbon klasik" : "Ubah ke ribbon satu baris ringkas"}
          title={compact ? "Ribbon satu baris ringkas aktif — klik untuk mode klasik" : "Ribbon klasik aktif — klik untuk mode satu baris ringkas"}
          onClick={toggleMode}
        >
          {compact ? <Rows2 /> : <Rows3 />}
        </button>
        <button
          className="rb-col"
          data-act="ribbon-collapse"
          aria-label={ls.ribbonCollapsed ? "Tampilkan ribbon" : "Ciutkan ribbon"}
          title={ls.ribbonCollapsed ? "Tampilkan ribbon (Ctrl+F1)" : "Ciutkan ribbon (Ctrl+F1)"}
          onClick={toggle}
        >
          {ls.ribbonCollapsed ? <ChevronDown /> : <ChevronUp />}
        </button>
      </div>
      {(!ls.ribbonCollapsed || peek) && <RibbonBody key={cur.id} tab={cur} floating={ls.ribbonCollapsed} compact={compact} onRun={() => setPeek(false)} />}
    </div>
  );
}
