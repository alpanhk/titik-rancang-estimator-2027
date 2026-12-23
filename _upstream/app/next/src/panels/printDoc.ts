// Modul cetak L6/A15: cetak HANYA isi laporan (.paper), tanpa chrome aplikasi.
// Pengganti window.open yang diblokir di WebView2: dokumen cetak dipasang di
// dokumen yang sama lalu window.print(). Semua bagian inti murni/host-injectable
// agar dapat diuji di Node tanpa dialog cetak global atau printer fisik.
import { PRINT_CSS, buildPrintCss, choosePrintOrientation, paperDimsMm, type PaperOpts } from "./exportFiles";

export interface PrintPageOptions extends PaperOpts {
  /** Judul dokumen cetak (tidak dicetak sebagai chrome). */
  title?: string;
}

export interface PrintPage {
  title: string;
  /** Isi laporan saja (biasanya outerHTML elemen .paper). */
  html: string;
  /** CSS cetak lengkap: aturan laporan + ukuran kertas + isolasi chrome + skala. */
  css: string;
  orient: "portrait" | "landscape";
  /** Pesan orientasi/skala untuk toast; tidak dicetak ke dalam laporan. */
  notice: string;
  /** Faktor zoom <= 1 agar seluruh kolom dan nilai utuh (tidak terpotong). */
  scale: number;
  widthMm: number;
  heightMm: number;
  printableWidthPx: number;
}

/** Lebar area cetak (px CSS 96dpi) setelah margin 10mm kiri+kanan. */
export function printableWidthPx(o: PaperOpts, orient: "portrait" | "landscape"): number {
  const [pw, ph] = paperDimsMm(o);
  const widthMm = orient === "landscape" ? Math.max(pw, ph) : Math.min(pw, ph);
  return Math.max(1, ((widthMm - 20) * 96) / 25.4);
}

/** Skala agar isi selebar contentWidthPx muat di area cetak. Tidak memotong kolom:
 *  bila isi lebih lebar, seluruh dokumen diperkecil (bukan kolom dibuang). */
export function fitPrintScale(contentWidthPx: number, printableWidth: number): number {
  if (!isFinite(contentWidthPx) || contentWidthPx <= printableWidth + 1) return 1;
  const raw = printableWidth / contentWidthPx;
  return Math.max(0.1, Math.round(raw * 1000) / 1000);
}

export const PRINT_ROOT_ID = "tr-print-root";
export const PRINT_STYLE_ID = "tr-print-style";

/** Bangun dokumen cetak mandiri dari isi laporan. Murni: tidak menyentuh DOM. */
export function buildPrintPage(paperHtml: string, contentWidthPx: number, o: PrintPageOptions = {}): PrintPage {
  const chosen = choosePrintOrientation(contentWidthPx, o);
  const [pw, ph] = paperDimsMm(o);
  const orient = chosen.orient;
  const widthMm = orient === "landscape" ? Math.max(pw, ph) : Math.min(pw, ph);
  const heightMm = orient === "landscape" ? Math.min(pw, ph) : Math.max(pw, ph);
  const printable = printableWidthPx(o, orient);
  const scale = fitPrintScale(contentWidthPx, printable);
  // Isolasi: pada media cetak hanya akar cetak yang tampil; seluruh chrome
  // aplikasi (ribbon, panel, status bar, floating window) disembunyikan.
  // Tinggi dokumen (html/body 100%, .app 100vh) dinetralkan agar tidak
  // menghasilkan halaman ekor kosong saat isi laporan muat satu halaman.
  const isolation = `@media print{html,body{background:#fff!important;margin:0!important;padding:0!important;overflow:visible!important;height:auto!important;min-height:0!important}` +
    `body>*:not(#${PRINT_ROOT_ID}){display:none!important}` +
    `.app{height:auto!important;min-height:0!important}` +
    `#${PRINT_ROOT_ID}{display:block!important;position:static!important}` +
    `#${PRINT_ROOT_ID} table{width:100%!important}` +
    `#${PRINT_ROOT_ID} .paper{overflow:visible!important}}` +
    `#${PRINT_ROOT_ID}{display:none}`;
  const scaleCss = scale < 1 ? `#${PRINT_ROOT_ID} .paper{zoom:${scale}}` : "";
  const css = PRINT_CSS + buildPrintCss({ paper: o.paper, orient, widthMm: o.widthMm, heightMm: o.heightMm }) + isolation + scaleCss;
  const notices = [chosen.notice];
  if (scale < 1) notices.push(`Isi diperkecil ke ${Math.round(scale * 100)}% agar seluruh kolom dan nilai muat pada kertas.`);
  return {
    title: o.title ?? "Laporan - Titik Rancang Estimator",
    html: paperHtml,
    css,
    orient,
    notice: notices.filter(Boolean).join(" "),
    scale,
    widthMm,
    heightMm,
    printableWidthPx: printable,
  };
}

/** Antarmuka host cetak yang dapat dipalsukan di uji (tanpa dialog/printer). */
export interface PrintMount {
  remove(): void;
}
export interface PrintHost {
  mount(page: PrintPage): PrintMount;
  print(): void;
  afterPrint(cb: () => void): () => void;
  timeout(cb: () => void, ms: number): unknown;
  clearTimeout?(handle: unknown): void;
}
export interface PrintOutcome {
  status: "printed" | "unavailable";
  message?: string;
  orient?: "portrait" | "landscape";
  scale?: number;
}

/** Jalankan cetak: pasang dokumen, panggil print, lalu bersihkan setelah
 *  afterprint (atau timeout pengaman). Tidak pernah membuka jendela/pop-up. */
export function runPrint(host: PrintHost, page: PrintPage, safetyMs = 60_000): PrintOutcome {
  let mount: PrintMount | null = null;
  let unsub: (() => void) | null = null;
  let timer: unknown;
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    unsub?.();
    if (timer !== undefined) host.clearTimeout?.(timer);
    mount?.remove();
    mount = null;
  };
  try {
    mount = host.mount(page);
    unsub = host.afterPrint(cleanup);
    host.print();
    if (!done) timer = host.timeout(cleanup, safetyMs);
    return { status: "printed", orient: page.orient, scale: page.scale };
  } catch (e) {
    cleanup();
    return { status: "unavailable", message: e instanceof Error ? e.message : String(e) };
  }
}

/** Host cetak asli untuk browser/WebView2: akar cetak + style sementara di
 *  dokumen yang sama, tanpa window.open. */
export function browserPrintHost(doc: Document, win: Window): PrintHost {
  return {
    mount(page) {
      doc.getElementById(PRINT_STYLE_ID)?.remove();
      doc.getElementById(PRINT_ROOT_ID)?.remove();
      const style = doc.createElement("style");
      style.id = PRINT_STYLE_ID;
      style.setAttribute("media", "print");
      style.textContent = page.css;
      const root = doc.createElement("div");
      root.id = PRINT_ROOT_ID;
      root.setAttribute("data-print-only", "1");
      root.setAttribute("aria-hidden", "true");
      root.innerHTML = page.html;
      doc.head.appendChild(style);
      doc.body.appendChild(root);
      return {
        remove() {
          style.remove();
          root.remove();
        },
      };
    },
    print() {
      win.print();
    },
    afterPrint(cb) {
      win.addEventListener("afterprint", cb, { once: true });
      return () => win.removeEventListener("afterprint", cb);
    },
    timeout(cb, ms) {
      return win.setTimeout(cb, ms);
    },
    clearTimeout(handle) {
      win.clearTimeout(handle as number);
    },
  };
}
