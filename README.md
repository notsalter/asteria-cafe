# Asteria Cafe

Asteria Cafe adalah situs pemesanan kafe dengan menu malam. Proyek ini dibangun dengan HTML, CSS, dan JavaScript vanilla di atas runtime Laravel Rust (beta 0.1.3) dengan MySQL 8.4. Aplikasi PHP lama tetap ada di repositori hanya sebagai rujukan historis; runtime-nya adalah Laravel Rust. Semua kode aplikasi ditulis ulang untuk repositori ini.

Situs ini ditujukan untuk tamu Indonesia. Menu dan harga dalam rupiah adalah data demonstrasi. Checkout hanya membuat pesanan demo. Situs ini tidak menagih kartu, menghubungi penyedia pembayaran, atau menyatakan pesanan sudah dibayar.

## Tangkapan layar

Gambar berikut diambil dari server lokal dengan data uji sementara.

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
- Laravel Rust 0.1.3 (pin persis di `rust/Cargo.toml`) dengan MySQL 8.4.
- Docker Engine dan Docker Compose v2 untuk menjalankan runtime, basis data, dan pengujian.
- Node.js 20 atau lebih baru untuk pengujian JavaScript dan Playwright.
- PHP 8.3 atau lebih baru hanya sebagai alat sekali pakai untuk membuat hash kata sandi admin; runtime tidak memerlukannya.

Situs tidak membutuhkan framework frontend, ORM, kredensial pembayaran, atau data pelanggan sungguhan.

## Menjalankan secara lokal (default: Laravel Rust)

1. Nyalakan MySQL 8.4 lokal. Skrip membuat kredensial acak di `.local/` (mode `0600`, diabaikan Git):

   ```sh
   scripts/rust-db.sh up
   ```

2. Bangun binary Rust di container terbatas, lalu jalankan migrasi dan seed:

   ```sh
   scripts/rust-check.sh check
   scripts/rust-serve.sh --prepare
   ```

3. Layani situs:

   ```sh
   scripts/rust-serve.sh
   ```

4. Buka <http://127.0.0.1:8080/>. Gunakan `PORT=8081 scripts/rust-serve.sh` bila port tersebut terpakai.

Akun admin tidak dibuat otomatis. Buat hash lalu masukkan barisnya lewat phpMyAdmin (<http://127.0.0.1:18085/>) ke tabel `admins`:

```sh
php -r 'echo password_hash(trim(fgets(STDIN)), PASSWORD_BCRYPT), "\n";'
```

Masuk ke phpMyAdmin di <http://127.0.0.1:18085/> memakai kredensial aplikasi dari `.local/mysql.env`, lalu jalankan (ganti `<hash>` dengan keluaran perintah di atas):

```sql
INSERT INTO admins (username, password_hash) VALUES ('admin', '<hash>');
```

Runtime memverifikasi hash `$2y$` yang dihasilkan perintah itu; kolom `id` terisi otomatis.

Proyek tidak menyertakan akun admin bawaan. Gunakan nama samaran untuk pesanan demo dan jangan masukkan informasi pribadi sensitif.

## Pengujian

```sh
npm ci
npm test
npm run check
bash -n scripts/*.sh
```

`npm test` menjalankan pengujian JavaScript, infrastruktur, dan kontrak Rust; pengujian browser Rust dijalankan terpisah dengan `scripts/rust-browser-parity.py`. Berkas PHP lama tidak lagi menjadi runtime dan tidak dijalankan oleh pengujian ini.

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
