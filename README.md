# Asteria Cafe

Asteria Cafe adalah situs pemesanan kafe dengan menu malam. Proyek ini dibangun dengan HTML, CSS, JavaScript vanilla, data menu JSON, PHP, PDO, dan MySQL. Semua kode aplikasi ditulis ulang untuk repositori ini.

Situs ini ditujukan untuk tamu Indonesia. Menu dan harga dalam rupiah adalah data demonstrasi. Checkout hanya membuat pesanan demo. Situs ini tidak menagih kartu, menghubungi penyedia pembayaran, atau menyatakan pesanan sudah dibayar.

## Tangkapan layar

Gambar berikut diambil dari server PHP lokal dengan data uji sementara.

![Halaman beranda Asteria Cafe](docs/screenshots/home-demo.png)

![Menu Asteria Cafe](docs/screenshots/menu-demo.png)

![Struk pesanan demo](docs/screenshots/receipt-demo.png)

## Fitur

- Menu dengan pencarian dan filter kategori.
- Keranjang yang tetap tersimpan saat berpindah halaman dan menghitung total rupiah sebagai bilangan bulat.
- Checkout untuk pesanan makan di tempat atau dibawa pulang.
- Server memvalidasi pesanan dan menyimpan satu transaksi; halaman struk membaca pesanan tersebut dari server.
- Halaman admin untuk masuk, mengelola status pesanan, dan mengubah harga atau ketersediaan menu.
- Tata letak responsif, kontrol berlabel, fokus keyboard yang terlihat, serta status muat, kosong, dan gagal.

## Teknologi

- HTML dan CSS.
- Modul JavaScript vanilla.
- Bootstrap CSS 5.3.3 yang disertakan di repositori agar situs dapat berjalan secara lokal.
- PHP 8.3 atau lebih baru dengan PDO MySQL.
- MySQL atau MariaDB.
- Node.js 20 atau lebih baru untuk menjalankan pengujian JavaScript.

Situs tidak membutuhkan framework frontend, ORM, kredensial pembayaran, atau data pelanggan sungguhan.

## Menjalankan secara lokal

1. Salin `.env.example` menjadi `.env`, lalu isi konfigurasi basis data lokal.
2. Jalankan MySQL atau MariaDB. Buat tabel dan isi menu demo:

   ```sh
   php bin/migrate.php
   ```

3. Untuk memakai halaman admin, buat akun lokal. Perintah meminta kata sandi tanpa menampilkannya:

   ```sh
   php bin/create-admin.php nama-admin
   ```

4. Jalankan server PHP dari direktori repositori:

   ```sh
   php -S 127.0.0.1:8080 -t public
   ```

5. Buka <http://127.0.0.1:8080/>.

Proyek tidak menyertakan akun admin bawaan. Gunakan nama samaran untuk pesanan demo dan jangan masukkan informasi pribadi sensitif.

## Pengujian

```sh
npm ci
npm test
npm run check
find public/api bin src -type f -name '*.php' -print0 | xargs -0 -n1 php -l
```

Tes integrasi PHP/MySQL memakai basis data terpisah yang dapat dihapus. Cara menjalankannya dan hasil verifikasi terakhir tercatat di [docs/VERIFICATION.md](docs/VERIFICATION.md). Jangan arahkan tes itu ke basis data produksi.

## Dokumentasi

- [Indeks dokumentasi](docs/README.md)
- [Penyiapan lokal](docs/SETUP.md)
- [Arsitektur dan batas penyimpanan](docs/ARCHITECTURE.md)
- [Catatan verifikasi](docs/VERIFICATION.md)
- [Lisensi perangkat lunak pihak ketiga](docs/THIRD-PARTY.md)
- [Panduan kontribusi](CONTRIBUTING.md)
- [Pelaporan masalah keamanan](.github/SECURITY.md)

## Batasan

Asteria Cafe adalah demonstrasi. Proyek ini tidak menyediakan layanan produksi, akun pelanggan, pengantaran, atau pemrosesan pembayaran. Status pesanan hanya simulasi dan bukan konfirmasi layanan nyata.

## Lisensi

MIT. Lihat [LICENSE](LICENSE).
