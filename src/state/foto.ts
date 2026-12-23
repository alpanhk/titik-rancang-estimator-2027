// Foto dokumentasi: unggah ke server (diperkecil dulu di peramban) dan muat kembali bila diperlukan.
// Foto contoh demo ("contoh:N") memakai berkas statis di /contoh, tanpa server.
import { createStore, useStore } from "@/core/store";
import { toast } from "./app";
import { workspaceKey } from "./cloud";

export const fotoStore = createStore<{ data: Record<string, string>; gagal: Record<string, true>; v: number }>({ data: {}, gagal: {}, v: 0 });
export const useFoto = () => useStore(fotoStore, (s) => s.v);
export const daftarId = (v: unknown): string[] => (typeof v === "string" && v ? v.split(",").filter(Boolean) : []);
export const urlFoto = (id: string): string | undefined => (id.startsWith("contoh:") ? `/contoh/foto-${id.slice(7)}.jpg` : fotoStore.get().data[id]);

const kepala = () => ({ "content-type": "application/json", "x-workspace-key": workspaceKey() });
const simpan = (data: Record<string, string>, gagal: string[] = []) => fotoStore.set((s) => ({ data: { ...s.data, ...data }, gagal: { ...s.gagal, ...Object.fromEntries(gagal.map((g) => [g, true as const])) }, v: s.v + 1 }));

export async function muatFoto(ids: readonly string[]): Promise<void> {
  const s = fotoStore.get(), perlu = [...new Set(ids)].filter((id) => !id.startsWith("contoh:") && !s.data[id] && !s.gagal[id]);
  for (let i = 0; i < perlu.length; i += 20) {
    const bagian = perlu.slice(i, i + 20);
    try {
      const r = await fetch(`/api/foto?ids=${bagian.join(",")}`, { headers: kepala(), cache: "no-store" });
      const b = (await r.json()) as { foto?: { id: string; data: string }[] };
      const ada = Object.fromEntries((b.foto ?? []).map((f) => [f.id, f.data]));
      simpan(ada, r.ok ? bagian.filter((id) => !ada[id]) : []);
    } catch { /* server tidak terjangkau: dicoba lagi saat dibuka kembali */ }
  }
}

/** Data URL untuk dibenamkan di Word (termasuk foto contoh). */
export async function fotoSebagaiData(ids: readonly string[]): Promise<Record<string, string>> {
  await muatFoto(ids);
  const out: Record<string, string> = {};
  for (const id of new Set(ids)) {
    const url = urlFoto(id);
    if (!url) continue;
    if (url.startsWith("data:")) out[id] = url;
    else {
      try {
        const blob = await (await fetch(url)).blob();
        out[id] = await new Promise<string>((ok, batal) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.onerror = batal; f.readAsDataURL(blob); });
      } catch { /* foto dilewati */ }
    }
  }
  return out;
}

const perkecil = (f: File) => new Promise<string>((ok, batal) => {
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => {
    const skala = Math.min(1, 1280 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * skala)); c.height = Math.max(1, Math.round(img.height * skala));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    ok(c.toDataURL("image/jpeg", 0.74));
  };
  img.onerror = () => { URL.revokeObjectURL(url); batal(new Error("bukan gambar")); };
  img.src = url;
});

export async function unggahFoto(projectId: string, files: readonly File[]): Promise<string[]> {
  const ids: string[] = [];
  for (const f of files.slice(0, 12)) {
    try {
      const data = await perkecil(f), r = await fetch("/api/foto", { method: "POST", headers: kepala(), body: JSON.stringify({ projectId, data }) });
      const b = (await r.json().catch(() => null)) as { id?: string; error?: string } | null;
      if (!r.ok || !b?.id) { toast(b?.error ?? "Foto gagal diunggah"); continue; }
      simpan({ [b.id]: data });
      ids.push(b.id);
    } catch { toast(`"${f.name}" tidak dapat diunggah`); }
  }
  return ids;
}
