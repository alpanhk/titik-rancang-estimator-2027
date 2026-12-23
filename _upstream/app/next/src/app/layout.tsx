import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Titik Rancang Estimator NEXT",
  description: "Workspace desktop-class untuk estimasi RAB, AHSP, quantity takeoff, progres opname, dan BIM 4D/5D.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
