// Titik masuk bundel offline Demo-Next.html: pasang gerbang startup ke #root.
// CSS tidak diimpor di sini — tools/bundle-demo.mjs menyisipkan hasil PostCSS/Tailwind secara inline
// (CSS komponen startup ikut melalui graf JS).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StartupGate } from "@/startup";

const root = document.getElementById("root");
if (!root) throw new Error("Elemen #root tidak ditemukan (Demo-Next.html korup?)");
createRoot(root).render(
  <StrictMode>
    <StartupGate />
  </StrictMode>,
);
