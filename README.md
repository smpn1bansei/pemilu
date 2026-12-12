# PEMIRA OSIS 2027 — Aplikasi Pemilihan Ketua & Wakil Ketua OSIS

Aplikasi e-voting statis (tanpa perlu proses build) yang dirancang untuk **GitHub Pages + Firebase Cloud Firestore** (paket **Spark gratis**, tanpa kartu kredit) untuk ±550 pemilih di bilik suara sekolah.

## Fitur Utama

- **Halaman Utama (Live Dashboard — `#/dashboard`)**
  - Menampilkan **Live Progress** partisipasi pemilih (Total DPT, Sudah Memilih, Belum Memilih, Persentase, dan bilah progres real-time).
  - Menampilkan **Live Result** perolehan suara 3 pasangan calon secara langsung beserta diagram perbandingan.
  - Kedua panel otomatis terbuka/tertutup mengikuti tombol switch di halaman Admin (termasuk dilindungi di level **Firestore Security Rules**).
- **Mode Bilik Suara (`#/bilik-suara`)**
  - Layar siaga petugas dengan aktivasi **Full Screen** satu klik.
  - Bilik terkunci dari menu Beranda/Admin; tombol keluar sudut kanan atas maupun tombol *Back* browser dilindungi **PIN Petugas** (bawaan `2027`, tersimpan sebagai hash SHA-256).
  - Otomatis dinonaktifkan jika Admin mengaktifkan **Mode E-Voting**.
- **Mode E-Voting (`#/e-voting`)**
  - Mode pemilihan langsung **tanpa layar penuh** dan **tanpa PIN pengawas** (saling menonaktifkan dengan Mode Bilik Suara melalui pengaturan Admin).
  - Siswa cukup mengetik **10 digit NISN** → pilih 1 dari 3 pasangan calon → konfirmasi → layar **"Terima kasih telah memilih"** → otomatis siap untuk pemilih berikutnya.
  - **1 NISN tetap hanya bisa memilih 1 kali** dan pilihan bersifat rahasia (dijamin transaksi atomik Firestore + `firestore.rules` tanpa mengekspos daftar 550 siswa).
- **Halaman Admin (`#/admin`)**
  - Switch eksklusif **Mode E-Voting ↔ Mode Bilik Suara**, serta switch **Buka Pemungutan Suara**, **Tampilkan Live Result**, **Aktifkan Live Progress**, **Tampilkan Slogan Singkat**, dan **Tampilkan Visi & Misi**.
  - **Rekap Partisipasi Per Kelas** (klik kelas untuk langsung melihat siswa yang belum memilih).
  - Pantauan suara internal khusus admin (dengan tombol sembunyikan/tampilkan angka).
  - **Import data siswa dari Excel (`.xlsx`/`.xls`/`.csv`)** dengan pratinjau validasi, opsi otomatis melengkapi `0` di depan jika terpotong Excel (8–9 digit → 10 digit), pemecahan *writeBatch* per 400 dokumen (aman untuk 550+ siswa), serta mempertahankan status siswa yang sudah memilih.
  - **Download Template Excel** (kolom NISN otomatis berformat teks `@`) dan **Export Laporan ke Excel** 3 sheet (*Rekap Suara*, *Data Pemilih DPT*, *Rekap Per Kelas*).
  - **Kelola 3 Kandidat** lengkap dengan kompresi foto otomatis di browser agar hemat kuota gratis Firestore (tidak butuh Firebase Storage).
  - **Cetak Kartu Pemilih** berisi **Nama Lengkap, NISN (10 digit), dan Kelas** dengan filter (*Semua Siswa*, *Per Kelas*, *Belum Memilih*, *Pilih Manual*) dan tata letak kertas **A4** (10 kartu/halaman `2×5` atau 8 kartu/halaman `2×4`).

## Struktur Berkas

```text
├── index.html             # Kerangka halaman, navigasi, modal <dialog>, area cetak A4
├── css/styles.css         # Desain responsif, mode bilik layar penuh, & @media print A4
├── js/
│   ├── app.js             # Router hash (#/dashboard, #/polling, #/admin) & kunci bilik
│   ├── firebase-config.js # Kredensial Firebase Web App (isi di sini sebelum produksi)
│   ├── store.js           # Layer database Firebase Firestore/Auth & Mode Demo Lokal
│   ├── data/defaults.js   # Data awal, avatar SVG kandidat, & hash PIN SHA-256
│   ├── utils/
│   │   ├── dom.js         # Helper DOM aman (tanpa innerHTML), toast popover, ARIA sync
│   │   ├── excel.js       # Import/export SheetJS (.xlsx) + fallback CSV
│   │   └── print.js       # Generator kartu pemilih A4
│   └── views/
│       ├── dashboard.js   # Halaman utama live result & progress
│       ├── bilik-suara.js # Layar petugas & Mode Bilik Suara layar penuh
│       ├── e-voting.js    # Mode E-Voting tanpa layar penuh & tanpa PIN
│       └── admin.js       # Panel administrasi panitia
├── firestore.rules        # Aturan keamanan Cloud Firestore
└── .nojekyll              # Menonaktifkan pemrosesan Jekyll di GitHub Pages
```

## Mode Demo Lokal (Langsung Coba)

Selama `js/firebase-config.js` belum diisi, aplikasi otomatis berjalan dalam **Mode Demo Lokal** menggunakan `localStorage` dan sinkron otomatis antar tab browser:

- **Login Admin Demo:** `admin@osis2027.sch.id` / `admin2027`
- **PIN Keluar Mode Bilik:** `2027`
- **NISN contoh belum memilih:** `0091234510` s.d. `0091234518`
- **NISN contoh sudah memilih:** `0091234501` s.d. `0091234509`

> Catatan: buka melalui server web lokal (mis. `npx serve .` atau ekstensi Live Server VS Code), bukan klik ganda `file://`, karena ES Modules membutuhkan protokol HTTP/HTTPS.

## Cara Setup Firebase (Gratis / Paket Spark)

1. Masuk ke [Firebase Console](https://console.firebase.google.com/), klik **Create a project**, lalu pilih paket gratis **Spark**.
2. Buka **Build → Authentication → Get started**, aktifkan metode **Email/Password**, lalu buka tab **Users → Add user** untuk membuat akun admin/petugas (mis. `panitia@sekolah.sch.id`).
3. Buka **Build → Firestore Database → Create database**, pilih lokasi **`asia-southeast2` (Jakarta)** dan pilih **Start in production mode**.
4. Pindah ke tab **Rules**, salin seluruh isi berkas `firestore.rules`, tempelkan di editor Firebase, lalu klik **Publish**.
5. Buka **Project settings (ikon gerigi) → Your apps → Add app → Web (`</>`)**, daftarkan nama app, lalu salin objek `firebaseConfig` ke berkas `js/firebase-config.js`.

### Estimasi Penggunaan Kuota Harian (550 Siswa)

Karena jumlah suara (`tallies/summary`) dan progres (`progress/summary`) diagregasi pada masing-masing 1 dokumen terpisah — dan bilik suara hanya membaca 1 dokumen `voters/{nisn}` saat siswa mengetik NISN — total pembacaan sepanjang hari pemilihan untuk 550 siswa sangat kecil (sekitar **2.000–5.000 reads/hari**), jauh di bawah batas gratis Spark (**50.000 reads & 20.000 writes/hari**).

## Cara Deploy ke GitHub Pages

1. Buat repositori baru di GitHub (mis. `pemira-osis-2027`).
2. Unggah/push seluruh isi folder proyek ini ke branch `main`.
3. Masuk ke **Settings → Pages → Build and deployment**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` dan folder `/ (root)`
   - Klik **Save**.
4. Tunggu ±1–2 menit hingga alamat `https://<username>.github.io/<nama-repo>/` aktif.
5. (Disarankan) Tambahkan domain `<username>.github.io` di **Firebase Console → Authentication → Settings → Authorized domains**.
6. Jangan bagikan tautan ke siswa. Pada hari-H, petugas cukup membuka situs di laptop tiap bilik, login akun petugas/admin satu kali, masuk menu **Polling**, lalu klik **Aktifkan Mode Full Screen & Mulai Polling**.

## Tips Persiapan Hari-H (550 Siswa)

1. Login ke `#/admin` → ubah **Judul**, **Nama Sekolah**, dan **PIN Keluar Mode Bilik**.
2. Di tab **Kandidat (3)**, lengkapi nama, kelas, visi, misi, dan unggah foto resmi pasangan calon.
3. Di tab **Data Siswa & Excel**, klik **Download Template**, isi 550 data siswa (format kolom `NISN` sebagai *Text* agar angka `0` di depan terjaga), lalu klik **Import dari Excel / CSV**.
4. Di tab **Cetak Kartu**, cetak kartu per kelas (A4 10 kartu/halaman = ±55 lembar untuk 550 siswa) atau simpan sebagai PDF.
5. Lakukan simulasi dengan 2–3 NISN, pastikan live progress & live result bergerak real-time, lalu jalankan **Admin → Pengaturan → Reset Semua Suara** (`RESET SUARA`) sebelum TPS dibuka.
