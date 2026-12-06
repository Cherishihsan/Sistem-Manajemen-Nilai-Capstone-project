# DESIGN.md: Sistem Desain SIMNILAI v3.0 (SMAN 1 Nusantara)

Dokumen ini mendefinisikan arah visual, karakter tipografi, palet warna terverifikasi WCAG AA, serta parameter *Liveliness* untuk antarmuka SIMNILAI v3.0.

## 1. Identitas & Karakter Produk
- **Produk**: SIMNILAI v3.0 (Sistem Informasi Manajemen Nilai, Absensi, dan Dokumen Raport Sekolah) untuk SMAN 1 Nusantara.
- **Pengguna Utama**: Staf Tata Usaha / Administrator Sekolah, Wali Kelas, Guru Mata Pelajaran, Siswa, dan Orang Tua.
- **Karakter Visual**: *Institutional Academic Ledger*. Terinspirasi dari kerapian buku induk dan leger akademik sekolah negeri Indonesia yang tegas, mudah dipindai oleh guru lintas usia di ruang kelas terang, serta bebas dari ornamen pemasaran SaaS generik.
- **Motif Identitas**:
  1. **Rasio Tabular Leger (`tabular-nums`)**: Progres kelengkapan selalu ditulis sebagai pecahan eksplisit (contoh: `02 / 10 PDF` atau `5 / 5 Siswa`) menggunakan angka sejajar vertikal agar selisih langsung terbaca.
  2. **Garis Pembatas Buku Induk (`1px solid`)**: Pemisahan informasi mengandalkan garis batas tipis berdefinisi tegas dan ruang kosong struktural, bukan bayangan tebal (*heavy drop shadow*) di setiap kartu.

## 2. Liveliness Dials
Dial: ENERGY 2 / RHYTHM 2 / MOTION 1

- **ENERGY 2 (Seimbang & Berwibawa)**: Kontras kuat antara permukaan kertas leger (`#F6F8F7` / `#FFFFFF`) dengan aksen hijau institusi SMAN 1 Nusantara (`#005338`) pada titik keputusan utama.
- **RHYTHM 2 (Terstruktur dengan Variasi Fungsional)**: Setiap seksi memiliki bentuk yang mengikuti fungsinya (pita ringkasan tabular tipis di atas, tabel kesiapan kelas penuh sebagai titik fokus utama, lalu pembagian dua kolom asimetris `7:5` untuk antrean operasional email dan direktori basis data). Tidak mengulang barisan kartu identik di setiap bagian.
- **MOTION 1 (Fungsional & Tenang)**: Transisi hanya pada perubahan status *hover*, *focus-visible*, buka-tutup laci navigasi *mobile*, dan ciutkan bilah sisi. Semua transisi mematuhi `prefers-reduced-motion: reduce`. Tanpa animasi berdenyut tanpa henti (*endless pulse*).

## 3. Palet Warna & Token CSS (Terverifikasi WCAG 2.2 AA)
Palet dibatasi pada 2 keluarga warna inti (Hijau Institusi & Netral Kertas/Tinta Leger) ditambah warna status semantik (Peringatan & Bahaya). Mendukung Mode Terang (bawaan untuk ruang kerja sekolah) dan Mode Gelap yang bekerja penuh.

```css
:root {
  /* Permukaan (Light Mode Default) */
  --bg-canvas: #F6F8F7;
  --bg-surface: #FFFFFF;
  --bg-subtle: #F1F5F9;

  /* Tinta & Teks (Rasio >= 7.1:1 di atas permukaan terang) */
  --text-primary: #0F172A;   /* 17.85:1 pada #FFFFFF */
  --text-secondary: #334155; /* 10.35:1 pada #FFFFFF */
  --text-muted: #475569;     /* 7.58:1 pada #FFFFFF */

  /* Identitas Utama: Hijau SMAN 1 Nusantara */
  --brand-primary: #005338;       /* 9.15:1 pada #FFFFFF */
  --brand-primary-hover: #003D29;
  --brand-on-primary: #FFFFFF;    /* 9.15:1 pada #005338 */
  --brand-tint: #ECFDF5;
  --brand-on-tint: #005338;       /* 8.69:1 pada #ECFDF5 */

  /* Garis & Batas Kontrol */
  --border-subtle: #CBD5E1;
  --border-strong: #64748B;       /* 4.76:1 pada #FFFFFF (lulus batas non-teks 3:1) */

  /* Status Semantik */
  --warning-bg: #FEF3C7;
  --warning-text: #92400E;        /* 6.37:1 */
  --warning-border: #B45309;
  --danger-bg: #FEE2E2;
  --danger-text: #991B1B;         /* 6.80:1 */
  --danger-border: #DC2626;
}

html.dark {
  --bg-canvas: #0B1310;
  --bg-surface: #111C18;
  --bg-subtle: #182721;

  --text-primary: #F1F5F9;        /* 15.93:1 pada #111C18 */
  --text-secondary: #CBD5E1;      /* 11.76:1 pada #111C18 */
  --text-muted: #94A3B8;          /* 6.81:1 pada #111C18 */

  --brand-primary: #047857;       /* Tombol solid: #FFFFFF pada #047857 = 5.48:1 */
  --brand-primary-hover: #065F46;
  --brand-on-primary: #FFFFFF;
  --brand-tint: #132E25;
  --brand-on-tint: #6EE7B7;       /* 11.45:1 pada #111C18 */

  --border-subtle: #243830;
  --border-strong: #7C8F87;       /* 5.10:1 pada #111C18 (lulus batas non-teks 3:1) */

  --warning-bg: #451A03;
  --warning-text: #FDE68A;        /* 12.03:1 */
  --warning-border: #D97706;
  --danger-bg: #450A0A;
  --danger-text: #FECACA;         /* 11.16:1 */
  --danger-border: #EF4444;
}
```

## 4. Tipografi & Skala Responsif
- **Judul & Angka Leger**: `Plus Jakarta Sans` (`600`, `700`), dipilih karena bentuk geometris terbuka yang tegas untuk judul berbahasa Indonesia dan angka tabel.
- **Teks Isi & Label Form**: `Inter` (`400`, `500`, `600`), dipilih untuk keterbacaan tinggi pada ukuran `13px` sampai `16px` di tabel padat.
- **Angka Tabel**: Wajib mengaktifkan `font-variant-numeric: tabular-nums`.
- **Skala Ukuran**: Judul halaman menggunakan `clamp(1.35rem, 1.1rem + 1vw, 1.875rem)` agar proporsional dari layar ponsel `360px` hingga monitor desktop tanpa terpotong pada perbesaran teks 200%.

## 5. Radius, Spasi, dan Komponen
- **Hirarki Radius**:
  - Kontainer utama & panel tabel: `12px` (`rounded-xl`)
  - Tombol aksi, input, & pemilih tab: `8px` (`rounded-lg`)
  - Indikator status kecil: `6px` (`rounded-md`), menghindari bentuk kapsul penuh (*pill*) seragam di semua elemen.
- **Target Sentuh & Aksesibilitas**:
  - Seluruh kontrol interaktif memiliki ukuran area klik minimal `44x44px` pada perangkat sentuh, `cursor: pointer`, indikator `:focus-visible` kontras tinggi, serta navigasi keyboard penuh (`Tab`, `Enter`, `Space`, `Escape`).
