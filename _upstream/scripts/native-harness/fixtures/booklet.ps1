# Fixture sintetis untuk aset privat `app/src/booklet.ps1` yang tidak disertakan
# di sumber publik. `app/src/book.rs` meng-embed berkas itu dengan include_str!,
# jadi kompilasi membutuhkannya. Harness NATIVE menyalin sumber produk ke sandbox
# dan hanya mengganti berkas ini; drill tidak menjalankan perintah --booklet.
Write-Error 'Fixture NATIVE: booklet.ps1 privat tidak tersedia; perintah --booklet tidak didukung harness ini.'
exit 2
