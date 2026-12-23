"use client";
import { StartupGate } from "@/startup";

// Aplikasi sepenuhnya berjalan di sisi klien (state lokal, tanpa API/database).
// Splash 2027 tampil lebih dulu; shell dimuat dinamis oleh gerbang startup.
export default function Page() {
  return <StartupGate />;
}
