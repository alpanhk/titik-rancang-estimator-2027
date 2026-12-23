# rust-bootstrap

Persiapan cache kompilasi Rust terisolasi untuk build awal di Windows x64 (MSVC).

## Isi

| Berkas | Fungsi |
|---|---|
| `setup-rust-cache.ps1` | Deteksi MSVC (`vswhere` → `cl.exe`/`link.exe`/Windows SDK) dan Cargo/rustc; buat cache target terisolasi; tulis `env.ps1`/`env.json` berisi versi, jalur, hash SHA-256, hash lockfile dan cache key. |

## Pakai

~~~powershell
# dari akar repo
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\rust-bootstrap\setup-rust-cache.ps1

# cache di tempat lain + fallback build bersih (hapus target lama)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\rust-bootstrap\setup-rust-cache.ps1 `
  -CacheRoot 'E:\cache\rust-rs_cache' -CleanFallback

# muat variabel lingkungan lalu build
. .rust-cache\env.ps1
cargo check --locked --manifest-path app\studio\next_compute\Cargo.toml
~~~

Keluaran di `.rust-cache\` (diabaikan git):

- `target\` — `CARGO_TARGET_DIR` terisolasi, terpisah dari `target\` repo.
- `sccache\` — hanya bila `sccache` tersedia.
- `env.ps1` / `env.json` — variabel lingkungan dan catatan versi/hash.

## Fallback

- `sccache` tidak tersedia → mode `target-dir-fallback`: cache memakai target dir
  terisolasi + incremental. Ini bukan cache kompilasi lintas-proyek penuh.
- Cache rusak atau ingin mulai bersih → jalankan dengan `-CleanFallback`, atau
  hapus `.rust-cache\target`.

Skrip ini hanya menyiapkan lingkungan; ia tidak membangun produk dan tidak
memberi PASS produk.
