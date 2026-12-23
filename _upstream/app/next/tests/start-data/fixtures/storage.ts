// Shim localStorage deterministik untuk uji penyimpanan terisolasi (tanpa browser).
// Mendukung Object.keys(localStorage) seperti Storage asli, kegagalan tulis terkendali,
// dan pencatatan urutan penulisan. Data hanya di memori proses uji.

export interface StorageShim {
  storage: Storage;
  data: Map<string, string>;
  /** Kunci yang selalu gagal ditulis (mis. kuota penuh); null = tidak ada. */
  failKey: string | null;
  /** Semua penulisan gagal bila true. */
  failAll: boolean;
  /** Kunci yang berhasil ditulis, berurutan (termasuk tulisan berulang). */
  writes: string[];
}

export function makeStorage(initial: Record<string, string> = {}): StorageShim {
  const data = new Map(Object.entries(initial));
  const shim: StorageShim = {
    storage: undefined as unknown as Storage,
    data,
    failKey: null,
    failAll: false,
    writes: [],
  };
  const api = {
    getItem(key: string): string | null {
      return data.has(key) ? (data.get(key) as string) : null;
    },
    setItem(key: string, value: string): void {
      if (shim.failAll || shim.failKey === key) {
        throw new DOMException(`kuota uji: penulisan "${key}" gagal`, "QuotaExceededError");
      }
      data.set(key, String(value));
      shim.writes.push(key);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    clear(): void {
      data.clear();
    },
    key(index: number): string | null {
      return [...data.keys()][index] ?? null;
    },
  };
  shim.storage = new Proxy(api, {
    ownKeys: () => [...data.keys()],
    getOwnPropertyDescriptor: (target, key) => {
      if (typeof key === "string" && data.has(key)) {
        return { configurable: true, enumerable: true, value: data.get(key), writable: false };
      }
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
    get: (target, key, receiver) => {
      if (key === "length") return data.size;
      if (typeof key === "string" && !(key in target) && data.has(key)) return data.get(key);
      return Reflect.get(target, key, receiver);
    },
    has: (target, key) => (typeof key === "string" && data.has(key)) || key in target,
  }) as unknown as Storage;
  return shim;
}
