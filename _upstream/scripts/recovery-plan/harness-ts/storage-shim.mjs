// Shim localStorage deterministik untuk drill RECOVERY_PLAN (tanpa browser).
//
// Sama seperti Storage asli untuk pemakaian produk: Object.keys(localStorage)
// mengembalikan kunci data, kegagalan tulis dapat dikendalikan per kunci, dan
// urutan penulisan dicatat untuk bukti transaksi. Data hanya di memori proses.

export function makeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const shim = {
    data,
    failKey: null, // kunci yang selalu gagal ditulis (mis. kuota penuh); null = tidak ada
    failAll: false, // semua penulisan gagal bila true
    writes: [], // kunci yang berhasil ditulis, berurutan
  };
  const api = {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      if (shim.failAll || shim.failKey === key) {
        throw new DOMException(`kuota uji: penulisan "${key}" gagal`, "QuotaExceededError");
      }
      data.set(key, String(value));
      shim.writes.push(key);
    },
    removeItem(key) {
      data.delete(key);
    },
    clear() {
      data.clear();
    },
    key(index) {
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
  });
  return shim;
}
