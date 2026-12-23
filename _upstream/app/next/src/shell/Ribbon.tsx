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
import { hasSchedule, projectStore, useProject } from "@/state/project";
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

// Keputusan desain: 11 tab usulan diringkas menjadi 6 tab + tab kontekstual, karena RAB, Analisa Harga, Volume dan
// Database bekerja pada konteks pekerjaan yang sama (panel), bukan halaman terpisah.
const TABS: RTab[] = [
  {
    id: "beranda",
    label: "Beranda",
    groups: [
      { label: "Susun RAB", cols: ["rab.addItem", ["rab.addBab", "rab.addSub", "rab.delete"], ["rab.up", "rab.down", "rab.paste"], ["rab.outdent", "rab.indent", "rab.find"]] },
      { label: "Baris", cols: [["rab.expandAll", "rab.collapseAll", "rab.goto"]] },
      { label: "Rincian pekerjaan aktif", cols: ["open:tool.ahsp", ["open:tool.props", "open:tool.note", "open:tool.valid"]] },
      { label: "Dokumen", cols: ["open:doc.rab", "open:doc.volume", ["open:doc.ahsp", "open:doc.rekap", "open:tool.db"]] },
      { label: "Ruang kerja", cols: ["ws.menu", ["view.max", "view.panels", "window.detachPanel"]] },
    ],
  },
  {
    id: "estimasi",
    label: "Estimasi",
    groups: [
      { label: "Dokumen", cols: ["open:doc.rab", "open:doc.volume", "open:doc.ahsp", "open:doc.rekap"] },
      { label: "Harga", cols: ["open:doc.database", "open:tool.hsd", "open:tool.ahsp", ["open:tool.props", "open:tool.resources", "open:tool.info"]] },
      { label: "Volume", cols: ["open:doc.volume", "open:tool.calc", ["open:tool.bbs", "vol.addRow"], ["open:tool.volp5", "open:tool.volref", "open:tool.volaudit"]] },
      { label: "Periksa", cols: ["open:tool.valid", ["open:tool.note", "open:tool.hist", "ctx.lock"]] },
      { label: "Proyek", cols: ["open:tool.nav"] },
    ],
  },
  {
    id: "bim",
    label: "BIM",
    groups: [
      { label: "Model & QTO (opsional)", cols: ["open:doc.bim", "open:tool.bim", ["open:tool.els", "open:tool.elprop", "open:tool.rules"]] },
      { label: "Sumber model", cols: [["bim.sync", "bim.ifc", "bim.link"]] },
      { label: "Tampilan model", cols: [["bim.rotL", "bim.rotR", "bim.iso"]] },
      { label: "Ruang kerja", cols: ["ws.bim", "bim.closeAll"] },
    ],
  },
  {
    id: "jadwal",
    label: "Jadwal & Kontrol",
    groups: [
      { label: "Perencanaan", cols: ["open:doc.jadwal", "open:doc.planning", ["open:tool.tl", "tl.play", "jadwal.kurva"]] },
      { label: "Pengendalian", cols: ["open:doc.commercial", "open:doc.kontrol", ["open:tool.cost", "open:tool.resources"]] },
      { label: "4D", cols: [["tl.model", "open:tool.bim", "open:tool.els"]] },
      { label: "Ruang kerja", cols: ["ws.plan"] },
    ],
  },
  {
    id: "laporan",
    label: "Laporan",
    groups: [
      { label: "Ekspor & Cetak Jilid", cols: ["open:doc.exportStudio", "lap.print", "lap.csv"] },
      { label: "Jenis laporan", cols: ["lap.rab", "lap.rekap", ["lap.ahsp", "lap.vol", "lap.need"]] },
      { label: "Pengaturan", cols: [["open:tool.lap", "open:doc.data", "open:doc.laporan"], "open:tool.volexport"] },
      { label: "Ruang kerja", cols: ["ws.lapor"] },
    ],
  },
  {
    id: "tampilan",
    label: "Tampilan",
    groups: [
      { label: "Workspace", cols: ["ws.estimasi", ["ws.analisa", "ws.qto", "ws.bim"], ["ws.plan", "ws.lapor", "ws.menu"]] },
      { label: "Workspace saya", cols: ["ws.saveAs", ["ws.save", "ws.rename", "ws.delete"]] },
      { label: "Layout", cols: ["ws.reset", ["ws.prev", "ws.lock", "ws.rescue"]] },
      { label: "Jendela", cols: ["view.panels", ["view.max", "view.palette"], ["view.ribbonMode", "view.ribbon"]] },
      { label: "Bantuan", cols: ["help.open"] },
    ],
  },
  {
    id: "ctx.model",
    label: "Alat Model",
    ctx: true,
    groups: [
      { label: "Tampilan", cols: [["bim.rotL", "bim.rotR", "bim.iso"]] },
      { label: "Panel model", cols: ["open:tool.els", "open:tool.elprop", "open:tool.rules"] },
      { label: "Konteks", cols: ["ctx.lock", "tl.model"] },
    ],
  },
  {
    id: "ctx.jadwal",
    label: "Alat Jadwal",
    ctx: true,
    groups: [
      { label: "Simulasi", cols: ["tl.play", ["tl.model", "jadwal.kurva", "open:tool.tl"]] },
      { label: "Panel", cols: ["open:tool.cost", "open:doc.kontrol", "open:tool.bim"] },
      { label: "Konteks", cols: ["ctx.lock"] },
    ],
  },
  {
    id: "ctx.laporan",
    label: "Alat Laporan",
    ctx: true,
    groups: [
      { label: "Keluaran", cols: ["lap.print", "lap.csv"] },
      { label: "Jenis", cols: [["lap.rab", "lap.rekap", "lap.ahsp"], ["lap.vol", "lap.need", "open:tool.lap"]] },
    ],
  },
  {
    id: "ctx.volume",
    label: "Alat Volume",
    ctx: true,
    groups: [
      { label: "Rincian", cols: ["vol.addRow", "open:tool.calc", "open:tool.volref"] },
      { label: "Konteks", cols: ["ctx.lock", "rab.goto"] },
    ],
  },
];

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
  const rawCtxId = ls.focus ? PANEL_MAP.get(ls.focus)?.ctx : undefined;
  const ctxId = rawCtxId === "ctx.jadwal" && ls.focus === "tool.tl" && !hasSchedule(p) ? undefined : rawCtxId;
  const tabs = TABS.filter((t) => !t.ctx || t.id === ctxId);
  const cur = tabs.find((t) => t.id === ls.ribbonTab) ?? tabs[0];
  const wrap = useRef<HTMLDivElement>(null);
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
          File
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
