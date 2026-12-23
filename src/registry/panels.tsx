"use client";
// PANEL REGISTRY (komponen). Memetakan identitas panel stabil → komponen React.
import { Component, memo, type ComponentType, type ReactNode } from "react";
import { BimViewerPanel, ElemenPanel, PropElemenPanel, RulesPanel } from "@/panels/bim";
import type { PanelProps } from "@/panels/common";
import { AhspDoc, CalcPanel, DatabasePanel, DetailAhspPanel, PropertiesPanel, VolumePanel } from "@/panels/estimasi";
import { BantuanDoc } from "@/panels/laporan";
import { CatatanPanel, ChartPanel, InfoProyekPanel, NavigatorPanel, RekapDoc, RiwayatPanel, ValidasiPanel } from "@/panels/pendukung";
import { CostPanel, JadwalDoc, KontrolDoc, TimelinePanel } from "@/panels/plan";
import { BbsPanel, DatabaseDoc, ResourcePanel } from "@/panels/database";
import { BimCenterDoc } from "@/panels/bimCenter";
import { Bim3dPanel } from "@/panels/bim3d";
import { CommercialDoc, PlanningDoc } from "@/panels/control";
import { DataCenterDoc } from "@/panels/dataCenter";
import { RabDocument } from "@/panels/RabDocument";
import { MultiNavigator } from "@/panels/MultiWorkspace";
import { useProject } from "@/state/project";
import { SiklusDoc } from "@/panels/siklus/Dasbor";
import { KontraktorDoc, PaketDoc, PengawasDoc, PerencanaDoc } from "@/panels/siklus/Ruang";
import { DokumenDoc } from "@/panels/siklus/Dokumen";
import { CatalogReview } from "@/panels/CatalogReview";
import { PustakaHarga } from "@/panels/PustakaHarga";
import { LisensiPanel } from "@/panels/Lisensi";
// A12: panel modul volume P4/P5/P8/P9 disambungkan ke registry pusat.
import { VolumeRefPanel } from "@/panels/volumeP4";
import { VolumeP5Panel } from "@/panels/volumeP5";
import { VolumeExportPanel } from "@/panels/volumeP8";
import { VolumeValidationPanel } from "@/panels/volumeP9";
import { VolumeWorksheetDoc } from "@/panels/VolumeWorksheetDoc";
import { AnalisisDoc } from "@/panels/pro/Analisis";
import { BandingDoc, CloudDoc } from "@/panels/pro/Cloud";
import { TenderDoc } from "@/panels/pro/Tender";
import { HsdStudioPanel } from "@/panels/HsdStudioPanel";
import { SmartExportPrintStudio } from "@/panels/SmartExportPrintStudio";

/** Navigator Proyek Multi RAB sebagai panel dock mandiri (A2 × A1, dipasang A12). */
function MultiNavigatorPanel() {
  const p = useProject();
  if (!p) return <div className="empty"><div className="empty-t">Navigator Proyek</div><div className="empty-b">Buka proyek dulu untuk memakai navigator Multi RAB.</div></div>;
  // Isi panel dock: kontrol Pin/Dock/Tutup sudah disediakan chrome panel.
  return <MultiNavigator p={p} standalone inDockPanel />;
}

export const PANEL_COMPONENTS: Record<string, ComponentType<PanelProps>> = {
  "doc.rab": RabDocument,
  "doc.volume": VolumeWorksheetDoc,
  "doc.ahsp": AhspDoc,
  "doc.rekap": RekapDoc,
  "doc.jadwal": JadwalDoc,
  "doc.kontrol": KontrolDoc,
  "doc.exportStudio": SmartExportPrintStudio,
  "doc.database": DatabaseDoc, "doc.bim": BimCenterDoc, "doc.planning": PlanningDoc, "doc.commercial": CommercialDoc, "doc.data": DataCenterDoc,
  "doc.analisis": AnalisisDoc, "doc.tender": TenderDoc, "doc.banding": BandingDoc, "doc.cloud": CloudDoc,
  "doc.siklus": SiklusDoc, "doc.paket": PaketDoc, "doc.perencana": PerencanaDoc, "doc.pengawas": PengawasDoc, "doc.kontraktor": KontraktorDoc, "doc.dokumen": DokumenDoc,
  "doc.bantuan": BantuanDoc,
  "tool.nav": NavigatorPanel,  "tool.db": DatabasePanel,
  "tool.hsd": HsdStudioPanel,
  "tool.props": PropertiesPanel,
  "tool.ahsp": DetailAhspPanel,  "tool.volp5": VolumeP5Panel,
  "tool.volref": VolumeRefPanel,
  "tool.volaudit": VolumeValidationPanel,
  "tool.volexport": VolumeExportPanel,
  "tool.calc": CalcPanel,
  "tool.valid": ValidasiPanel,
  "tool.note": CatatanPanel,
  "tool.hist": RiwayatPanel,
  "tool.bim": BimViewerPanel,
  "tool.bim3d": Bim3dPanel,
  "tool.els": ElemenPanel,
  "tool.elprop": PropElemenPanel,
  "tool.rules": RulesPanel,
  "tool.chart": ChartPanel,
  "tool.cost": CostPanel,
  "tool.tl": TimelinePanel,
  "tool.bbs": BbsPanel, "tool.resources": ResourcePanel,
  "tool.info": InfoProyekPanel,
  "tool.catalog": CatalogReview,
  "tool.pustaka": PustakaHarga,
  "tool.lisensi": LisensiPanel,
};

class Boundary extends Component<{ children: ReactNode; id: string }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { err: e.message };
  }
  render() {
    if (this.state.err)
      return (
        <div className="empty">
          <div className="empty-t">Panel gagal ditampilkan</div>
          <div className="empty-b">
            {this.state.err}
            <button className="btn" onClick={() => this.setState({ err: null })}>
              Coba lagi
            </button>
          </div>
        </div>
      );
    return this.props.children;
  }
}

/** Host panel: di-memo berdasarkan id sehingga perubahan layout tidak merender ulang isi panel. */
export const PanelHost = memo(function PanelHost({ id }: { id: string }) {
  const C = PANEL_COMPONENTS[id];
  if (!C) return <div className="empty">Panel tidak dikenal: {id}</div>;
  return (
    <Boundary id={id}>
      <C panelId={id} />
    </Boundary>
  );
});
export const renderPanel = (id: string) => <PanelHost key={id} id={id} />;
