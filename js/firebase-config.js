/**
 * Konfigurasi Firebase untuk PEMIRA OSIS 2027.
 *
 * Cara mengisi:
 * 1. Buka https://console.firebase.google.com/ -> buat/pilih proyek Anda.
 * 2. Tambahkan Web App (</>) lalu salin nilai firebaseConfig ke objek di bawah.
 * 3. Aktifkan Authentication (Email/Password) dan Cloud Firestore.
 * 4. Tempel isi file `firestore.rules` ke tab Firestore Database -> Rules -> Publish.
 *
 * Selama nilai di bawah masih kosong / placeholder ("GANTI_..."),
 * aplikasi otomatis berjalan dalam MODE DEMO LOKAL (data disimpan di browser)
 * agar Anda dapat langsung menguji seluruh alur sebelum deploy ke Firebase.
 */

export const FIREBASE_SDK_VERSION = '11.6.0';

export const FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};

/**
 * Mengembalikan true jika konfigurasi minimal Firebase sudah diisi dengan benar.
 */
export function isFirebaseConfigured() {
  const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return required.every((key) => {
    const val = String(FIREBASE_CONFIG[key] ?? '').trim();
    return val.length > 0 && !val.startsWith('GANTI_') && !val.startsWith('YOUR_');
  });
}
