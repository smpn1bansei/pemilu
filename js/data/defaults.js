/**
 * Data bawaan, generator ilustrasi foto kandidat (SVG data URI),
 * hashing PIN petugas (SHA-256), serta sampel data pemilih untuk Mode Demo Lokal.
 */

export const DEFAULT_KIOSK_PIN = '2027';
export const DEMO_ADMIN_EMAIL = 'admin@osis2027.sch.id';
export const DEMO_ADMIN_PASS = 'admin2027';

/**
 * Membuat ilustrasi avatar pasangan calon yang bersih dan tajam tanpa ketergantungan file eksternal.
 */
export function buildCandidatePlaceholderSvg(number, accentHex, bgTintHex) {
  const num = String(number).padStart(2, '0');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420" role="img" aria-label="Ilustrasi Pasangan Calon ${num}">
    <defs>
      <linearGradient id="g${num}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bgTintHex}"/>
        <stop offset="100%" stop-color="#ffffff"/>
      </linearGradient>
    </defs>
    <rect width="640" height="420" fill="url(#g${num})"/>
    <circle cx="560" cy="64" r="118" fill="${accentHex}" fill-opacity="0.08"/>
    <circle cx="72" cy="368" r="130" fill="${accentHex}" fill-opacity="0.06"/>
    <text x="588" y="102" text-anchor="end" font-family="system-ui, -apple-system, sans-serif" font-weight="800" font-size="76" fill="${accentHex}" fill-opacity="0.16">${num}</text>
    <!-- Calon Ketua (kiri) -->
    <g transform="translate(230 164)">
      <circle cx="0" cy="0" r="54" fill="${accentHex}" fill-opacity="0.88"/>
      <path d="M-92 178c0-54 41-94 92-94s92 40 92 94v78H-92z" fill="${accentHex}" fill-opacity="0.92"/>
      <path d="M-24 88 0 132 24 88z" fill="#ffffff" fill-opacity="0.92"/>
    </g>
    <!-- Calon Wakil (kanan) -->
    <g transform="translate(410 176)">
      <circle cx="0" cy="0" r="50" fill="#1e293b" fill-opacity="0.86"/>
      <path d="M-86 168c0-50 38-88 86-88s86 38 86 88v76H-86z" fill="#1e293b" fill-opacity="0.9"/>
      <path d="M-21 84 0 124 21 84z" fill="#ffffff" fill-opacity="0.92"/>
    </g>
    <rect x="24" y="366" width="152" height="30" rx="15" fill="${accentHex}" fill-opacity="0.12"/>
    <text x="100" y="386" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="13" letter-spacing="0.08em" fill="${accentHex}">PASLON NO. ${num}</text>
  </svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export const PLACEHOLDER_PALETTES = {
  1: { accent: '#1d4ed8', tint: '#dbeafe' },
  2: { accent: '#0f766e', tint: '#ccfbf1' },
  3: { accent: '#c2410c', tint: '#ffedd5' },
};

export function getDefaultPhotoForNumber(number, customAccent) {
  const palette = PLACEHOLDER_PALETTES[number] || PLACEHOLDER_PALETTES[1];
  return buildCandidatePlaceholderSvg(number, customAccent || palette.accent, palette.tint);
}

/**
 * Menghasilkan hash SHA-256 heksadesimal untuk PIN petugas.
 * Jika crypto.subtle tidak tersedia (misalnya konteks HTTP non-localhost selain HTTPS),
 * memakai fallback deterministik sederhana berlabel prefix agar tetap berjalan saat uji lokal.
 */
export async function hashPin(pin) {
  const normalized = `pemira-osis-2027::${String(pin).trim()}`;
  if (globalThis.crypto?.subtle) {
    const data = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv1a_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export async function createDefaultSettings() {
  return {
    title: 'Pemilihan Ketua & Wakil Ketua OSIS 2027',
    schoolName: 'SMPN 1 Bandar Seikijang',
    period: '2027',
    votingMode: 'polling', // 'polling' | 'quickcount' (saling menonaktifkan)
    showLiveResult: true,
    showLiveProgress: true,
    showCandidateTagline: true,
    showCandidateVisionMission: true,
    pollingOpen: true,
    kioskExitPinHash: await hashPin(DEFAULT_KIOSK_PIN),
    updatedAt: Date.now(),
  };
}

export function createDefaultCandidates() {
  return [
    {
      id: 'paslon-1',
      number: 1,
      ketuaName: 'Raka Pratama Wijaya',
      ketuaClass: 'VIII-A',
      wakilName: 'Nadia Kusuma Putri',
      wakilClass: 'VIII-B',
      tagline: 'Inovatif, Inklusif, dan Dekat dengan Siswa',
      accentColor: '#1d4ed8',
      photoUrl: getDefaultPhotoForNumber(1, '#1d4ed8'),
      vision: 'Mewujudkan OSIS 2027 sebagai wadah aspirasi yang adaptif, transparan, dan mendorong prestasi akademik maupun non-akademik seluruh siswa.',
      missions: [
        'Menghadirkan kanal aspirasi siswa bulanan yang ditindaklanjuti secara terbuka.',
        'Menyelenggarakan festival karya teknologi, seni, dan kreativitas antarkelas.',
        'Memperkuat kolaborasi antar ekstrakurikuler melalui kalender kegiatan terpadu.',
        'Membangun budaya disiplin positif dan kepedulian sosial di lingkungan sekolah.',
      ],
    },
    {
      id: 'paslon-2',
      number: 2,
      ketuaName: 'Dimas Aditya Saputra',
      ketuaClass: 'VIII-C',
      wakilName: 'Siti Aisyah Ramadhani',
      wakilClass: 'VIII-A',
      tagline: 'Sekolah Hijau, Aktif, dan Berkarakter',
      accentColor: '#0f766e',
      photoUrl: getDefaultPhotoForNumber(2, '#0f766e'),
      vision: 'Membentuk ekosistem sekolah yang ramah lingkungan, sehat secara mental, serta menjunjung tinggi integritas dan gotong royong.',
      missions: [
        'Menggerakkan program pengurangan plastik sekali pakai dan bank sampah kreatif tiap kelas.',
        'Membuka ruang diskusi positif dan mentoring sebaya bersama guru BK.',
        'Mengaktifkan kembali literasi pagi dan pojok baca interaktif.',
        'Meningkatkan transparansi laporan kegiatan serta program kerja OSIS.',
      ],
    },
    {
      id: 'paslon-3',
      number: 3,
      ketuaName: 'Farhan Nugroho',
      ketuaClass: 'VIII-D',
      wakilName: 'Clara Oktaviani Santoso',
      wakilClass: 'VII-A',
      tagline: 'Berani Berkarya, Nyata Aksinya',
      accentColor: '#c2410c',
      photoUrl: getDefaultPhotoForNumber(3, '#c2410c'),
      vision: 'Menjadikan setiap siswa percaya diri menyalurkan minat dan bakatnya melalui program kerja OSIS yang kreatif, relevan, dan berdampak.',
      missions: [
        'Mengadakan kelas pelatihan desain, public speaking, dan kepemimpinan muda.',
        'Merancang pekan olahraga dan lomba edukatif dengan menjunjung sportivitas.',
        'Mendokumentasikan setiap prestasi siswa secara aktif di media informasi sekolah.',
        'Memperluas kegiatan bakti sosial dan tanggap lingkungan bersama warga sekitar.',
      ],
    },
  ];
}

export function createSampleVoters() {
  const now = Date.now();
  const min = 60 * 1000;
  return [
    { nisn: '0091234501', name: 'Ahmad Fauzi Hidayat', className: 'VII-A', hasVoted: true, votedAt: now - 42 * min },
    { nisn: '0091234502', name: 'Aulia Rahmawati', className: 'VII-A', hasVoted: true, votedAt: now - 39 * min },
    { nisn: '0091234503', name: 'Bagas Kurniawan', className: 'VII-B', hasVoted: true, votedAt: now - 34 * min },
    { nisn: '0091234504', name: 'Bunga Citra Lestari', className: 'VII-B', hasVoted: true, votedAt: now - 30 * min },
    { nisn: '0091234505', name: 'Cahyo Dwi Prasetyo', className: 'VIII-A', hasVoted: true, votedAt: now - 25 * min },
    { nisn: '0091234506', name: 'Dewi Anggraini', className: 'VIII-A', hasVoted: true, votedAt: now - 21 * min },
    { nisn: '0091234507', name: 'Eko Wahyu Setiawan', className: 'VIII-B', hasVoted: true, votedAt: now - 17 * min },
    { nisn: '0091234508', name: 'Fadhilah Nurul Azmi', className: 'VIII-C', hasVoted: true, votedAt: now - 12 * min },
    { nisn: '0091234509', name: 'Gilang Ramadhan', className: 'IX-A', hasVoted: true, votedAt: now - 8 * min },
    { nisn: '0091234510', name: 'Hana Permata Sari', className: 'VII-A', hasVoted: false, votedAt: null },
    { nisn: '0091234511', name: 'Ilham Maulana Yusuf', className: 'VII-B', hasVoted: false, votedAt: null },
    { nisn: '0091234512', name: 'Intan Puspita Dewi', className: 'VIII-A', hasVoted: false, votedAt: null },
    { nisn: '0091234513', name: 'Kevin Pratama Putra', className: 'VIII-B', hasVoted: false, votedAt: null },
    { nisn: '0091234514', name: 'Laila Khoirunnisa', className: 'VIII-C', hasVoted: false, votedAt: null },
    { nisn: '0091234515', name: 'Muhammad Rizky Akbar', className: 'IX-A', hasVoted: false, votedAt: null },
    { nisn: '0091234516', name: 'Putri Amelia Zahra', className: 'IX-A', hasVoted: false, votedAt: null },
    { nisn: '0091234517', name: 'Reza Mahendra', className: 'IX-B', hasVoted: false, votedAt: null },
    { nisn: '0091234518', name: 'Zahra Nabila Putri', className: 'IX-B', hasVoted: false, votedAt: null },
  ];
}

export function createSampleTallies() {
  return {
    'paslon-1': 4,
    'paslon-2': 3,
    'paslon-3': 2,
  };
}

export const FIRESTORE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() {
      return request.auth != null;
    }

    function electionExists() {
      return exists(/databases/$(database)/documents/settings/election);
    }

    function electionSettings() {
      return get(/databases/$(database)/documents/settings/election).data;
    }

    function isQuickCountOpen() {
      return electionExists()
        && electionSettings().pollingOpen == true
        && electionSettings().votingMode == 'quickcount';
    }

    // Pastikan pada mode Quick Count jumlah suara hanya naik tepat +1 pada satu paslon
    function isValidSingleTallyIncrement() {
      let oldC = resource.data.counts;
      let newC = request.resource.data.counts;
      let o1 = ('paslon-1' in oldC) ? oldC['paslon-1'] : 0;
      let o2 = ('paslon-2' in oldC) ? oldC['paslon-2'] : 0;
      let o3 = ('paslon-3' in oldC) ? oldC['paslon-3'] : 0;
      let n1 = ('paslon-1' in newC) ? newC['paslon-1'] : 0;
      let n2 = ('paslon-2' in newC) ? newC['paslon-2'] : 0;
      let n3 = ('paslon-3' in newC) ? newC['paslon-3'] : 0;
      return request.resource.data.diff(resource.data).affectedKeys().hasOnly(['counts', 'updatedAt'])
        && newC.keys().hasOnly(['paslon-1', 'paslon-2', 'paslon-3'])
        && n1 is int && n2 is int && n3 is int
        && n1 >= o1 && n2 >= o2 && n3 >= o3
        && (n1 - o1) + (n2 - o2) + (n3 - o3) == 1;
    }

    // Metadata pemilihan, mode aktif (polling / quickcount), & toggle tampilan publik
    match /settings/election {
      allow read: if true;
      allow write: if isSignedIn();
    }

    // Profil kandidat (tanpa jumlah suara)
    match /candidates/{candidateId} {
      allow read: if true;
      allow write: if isSignedIn();
    }

    // Rekap perolehan suara: publik hanya bisa membaca jika showLiveResult = true
    match /tallies/summary {
      allow get: if isSignedIn() || (electionExists() && electionSettings().showLiveResult == true);
      allow list, create, delete: if isSignedIn();
      allow update: if isSignedIn() || (isQuickCountOpen() && isValidSingleTallyIncrement());
    }

    // Progres partisipasi: publik hanya bisa membaca jika showLiveProgress = true
    match /progress/summary {
      allow get: if isSignedIn() || (electionExists() && electionSettings().showLiveProgress == true);
      allow list, create, delete: if isSignedIn();
      allow update: if isSignedIn() || (
        isQuickCountOpen()
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['votedCount', 'updatedAt'])
        && request.resource.data.votedCount is int
        && request.resource.data.votedCount == resource.data.votedCount + 1
      );
    }

    // Daftar Pemilih Tetap (DPT):
    // list/create/delete hanya untuk Admin; Quick Count hanya mengizinkan get 1 NISN & hasVoted false -> true
    match /voters/{nisn} {
      allow list, create, delete: if isSignedIn();
      allow get: if isSignedIn() || isQuickCountOpen();
      allow update: if isSignedIn() || (
        isQuickCountOpen()
        && resource.data.hasVoted == false
        && request.resource.data.hasVoted == true
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['hasVoted', 'votedAt'])
      );
    }
  }
}`;
