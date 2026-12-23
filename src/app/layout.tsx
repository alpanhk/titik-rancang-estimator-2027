import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Titik Rancang Estimator 2027 — Perencanaan, Pengawasan & Konstruksi",
  description: "Satu ruang kerja untuk konsultan perencana, konsultan pengawas, dan kontraktor: RAB/AHSP, jadwal, siklus proyek, register mutu dan K3, serta dokumen proyek format Indonesia.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
