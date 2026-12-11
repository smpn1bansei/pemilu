/**
 * Unified Data Store:
 * - Jika `js/firebase-config.js` sudah diisi -> menggunakan Firebase Cloud Firestore + Auth (real-time).
 * - Jika belum diisi -> menggunakan Mode Demo Lokal (localStorage + BroadcastChannel sinkron antar tab).
 *
 * Struktur koleksi Firestore:
 *   settings/election    -> metadata pemilihan, switch showLiveResult/showLiveProgress/pollingOpen, hash PIN
 *   candidates/{id}      -> profil 3 pasangan calon (tanpa jumlah suara)
 *   tallies/summary      -> { counts: { 'paslon-1': n, 'paslon-2': n, 'paslon-3': n } }
 *   progress/summary     -> { totalVoters: n, votedCount: n }
 *   voters/{nisn}        -> { nisn, name, className, hasVoted, votedAt } (tanpa pilihan kandidat -> rahasia)
 */

import { FIREBASE_CONFIG, FIREBASE_SDK_VERSION, isFirebaseConfigured } from './firebase-config.js';
import {
  DEMO_ADMIN_EMAIL,
  DEMO_ADMIN_PASS,
  createDefaultCandidates,
  createDefaultSettings,
  createSampleTallies,
  createSampleVoters,
  hashPin,
} from './data/defaults.js';

const DEMO_STORAGE_KEY = 'pemira_osis_2027_demo_v1';
const DEMO_AUTH_KEY = 'pemira_osis_2027_demo_auth';
const DEMO_CHANNEL_NAME = 'pemira_osis_2027_sync';
const FIRESTORE_BATCH_LIMIT = 400; // Di bawah batas maksimum 500 operasi writeBatch Firestore

const listeners = new Set();

function isLocalDemoQueryForced() {
  try {
    const host = window.location.hostname;
    if (host !== '127.0.0.1' && host !== 'localhost') return false;
    return new URLSearchParams(window.location.search).get('demo') === '1';
  } catch {
    return false;
  }
}

const state = {
  mode: isFirebaseConfigured() && !isLocalDemoQueryForced() ? 'firebase' : 'demo',
  ready: false,
  authReady: false,
  user: null,
  error: null,
  settings: null,
  candidates: [],
  tallies: null,
  progress: null,
  voters: [],
  votersLoaded: false,
  lastUpdated: Date.now(),
};

let fb = null; // Modul + instance Firebase saat mode === 'firebase'
let unsubSettings = null;
let unsubCandidates = null;
let unsubTallies = null;
let unsubProgress = null;
let unsubVoters = null;
let votersSubRequested = false;
let demoChannel = null;

function emit() {
  state.lastUpdated = Date.now();
  const snapshot = getState();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch (err) {
      console.error('Store listener error:', err);
    }
  }
}

export function getState() {
  return {
    ...state,
    candidates: [...state.candidates].sort((a, b) => a.number - b.number),
    tallies: state.tallies ? { ...state.tallies } : null,
    progress: state.progress ? { ...state.progress } : null,
  };
}

export function subscribe(listener) {
  listeners.add(listener);
  listener(getState());
  return () => listeners.delete(listener);
}

function toMillis(val) {
  if (!val) return null;
  if (typeof val?.toMillis === 'function') return val.toMillis();
  if (typeof val === 'number') return val;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? null : parsed;
}

function mapFirebaseError(err) {
  const code = err?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email atau kata sandi tidak cocok.';
    case 'auth/invalid-email':
      return 'Format email tidak valid.';
    case 'auth/too-many-requests':
      return 'Terlalu banyak percobaan login. Tunggu beberapa saat lalu coba lagi.';
    case 'auth/network-request-failed':
      return 'Koneksi internet terputus. Periksa jaringan laptop Anda.';
    case 'permission-denied':
      return 'Akses ditolak oleh Firestore Rules. Pastikan isi firestore.rules terbaru (termasuk dukungan Quick Count) sudah di-Publish di Firebase Console.';
    default:
      return err?.message || 'Terjadi kesalahan saat menghubungi database.';
  }
}

/* ==========================================================================
   Demo Local Storage Helpers
   ========================================================================== */

async function loadOrSeedDemoDb() {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.settings && Array.isArray(parsed?.candidates) && Array.isArray(parsed?.voters)) {
        return parsed;
      }
    }
  } catch {
    // Seed ulang jika JSON rusak
  }
  const db = {
    settings: await createDefaultSettings(),
    candidates: createDefaultCandidates(),
    tallies: createSampleTallies(),
    voters: createSampleVoters(),
  };
  saveDemoDb(db, false);
  return db;
}

function readDemoDbSync() {
  const raw = localStorage.getItem(DEMO_STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

function saveDemoDb(db, broadcast = true) {
  db.settings.updatedAt = Date.now();
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
  applyDemoDbToState(db);
  if (broadcast && demoChannel) {
    demoChannel.postMessage({ type: 'sync', at: Date.now() });
  }
}

function applyDemoDbToState(db) {
  const isAuthed = Boolean(state.user);
  const votedCount = db.voters.reduce((acc, v) => acc + (v.hasVoted ? 1 : 0), 0);
  state.settings = {
    ...db.settings,
    votingMode: db.settings.votingMode === 'quickcount' ? 'quickcount' : 'polling',
    showCandidateTagline: db.settings.showCandidateTagline !== false,
    showCandidateVisionMission: db.settings.showCandidateVisionMission !== false,
  };
  state.candidates = db.candidates.map((c) => ({ ...c, missions: [...(c.missions || [])] }));
  state.tallies = isAuthed || db.settings.showLiveResult ? { ...db.tallies } : null;
  state.progress =
    isAuthed || db.settings.showLiveProgress
      ? { totalVoters: db.voters.length, votedCount, updatedAt: db.settings.updatedAt || Date.now() }
      : null;
  state.voters = db.voters.map((v) => ({ ...v }));
  state.votersLoaded = true;
  state.ready = true;
  state.error = null;
  emit();
}

async function initDemoMode() {
  const savedUser = sessionStorage.getItem(DEMO_AUTH_KEY);
  state.user = savedUser ? JSON.parse(savedUser) : null;
  state.authReady = true;

  const db = await loadOrSeedDemoDb();
  applyDemoDbToState(db);

  if ('BroadcastChannel' in window) {
    demoChannel = new BroadcastChannel(DEMO_CHANNEL_NAME);
    demoChannel.onmessage = () => {
      const fresh = readDemoDbSync();
      if (fresh) applyDemoDbToState(fresh);
    };
  }
  window.addEventListener('storage', (e) => {
    if (e.key === DEMO_STORAGE_KEY) {
      const fresh = readDemoDbSync();
      if (fresh) applyDemoDbToState(fresh);
    }
  });
}

/* ==========================================================================
   Firebase Cloud Firestore + Auth Helpers
   ========================================================================== */

async function loadFirebaseModules() {
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
  const [appMod, authMod, fsMod] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`),
    import(`${base}/firebase-firestore.js`),
  ]);
  const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
  const auth = authMod.getAuth(app);
  const db = fsMod.getFirestore(app);
  await authMod.setPersistence(auth, authMod.browserLocalPersistence).catch(() => {});
  return { app, auth, db, authMod, fsMod };
}

function syncConditionalFirebaseListeners() {
  if (!fb) return;
  const { db, fsMod } = fb;
  const isAuthed = Boolean(state.user);
  const canReadTallies = isAuthed || Boolean(state.settings?.showLiveResult);
  const canReadProgress = isAuthed || Boolean(state.settings?.showLiveProgress);

  if (canReadTallies && !unsubTallies) {
    unsubTallies = fsMod.onSnapshot(
      fsMod.doc(db, 'tallies', 'summary'),
      (snap) => {
        state.tallies = snap.exists() ? { ...(snap.data().counts || {}) } : {};
        emit();
      },
      () => {
        state.tallies = null;
        emit();
      },
    );
  } else if (!canReadTallies && unsubTallies) {
    unsubTallies();
    unsubTallies = null;
    state.tallies = null;
    emit();
  }

  if (canReadProgress && !unsubProgress) {
    unsubProgress = fsMod.onSnapshot(
      fsMod.doc(db, 'progress', 'summary'),
      (snap) => {
        const data = snap.exists() ? snap.data() : { totalVoters: 0, votedCount: 0 };
        state.progress = {
          totalVoters: Number(data.totalVoters) || 0,
          votedCount: Number(data.votedCount) || 0,
          updatedAt: toMillis(data.updatedAt) || Date.now(),
        };
        emit();
      },
      () => {
        state.progress = null;
        emit();
      },
    );
  } else if (!canReadProgress && unsubProgress) {
    unsubProgress();
    unsubProgress = null;
    state.progress = null;
    emit();
  }

  if (isAuthed && votersSubRequested && !unsubVoters) {
    unsubVoters = fsMod.onSnapshot(
      fsMod.collection(db, 'voters'),
      (snap) => {
        state.voters = snap.docs.map((d) => {
          const data = d.data();
          return {
            nisn: d.id,
            name: String(data.name || ''),
            className: String(data.className || 'Umum'),
            hasVoted: Boolean(data.hasVoted),
            votedAt: toMillis(data.votedAt),
          };
        });
        state.votersLoaded = true;
        emit();
      },
      (err) => {
        console.error('Voters listener error:', err);
      },
    );
  } else if ((!isAuthed || !votersSubRequested) && unsubVoters) {
    unsubVoters();
    unsubVoters = null;
    if (!isAuthed) {
      state.voters = [];
      state.votersLoaded = false;
    }
    emit();
  }
}

async function ensureFirebaseInitialized() {
  if (!fb || !state.user) return;
  const { db, fsMod } = fb;
  const settingsRef = fsMod.doc(db, 'settings', 'election');
  const settingsSnap = await fsMod.getDoc(settingsRef);
  if (!settingsSnap.exists()) {
    const defaults = await createDefaultSettings();
    await fsMod.setDoc(settingsRef, {
      ...defaults,
      updatedAt: fsMod.serverTimestamp(),
    });
  } else {
    const existing = settingsSnap.data();
    const patch = {};
    if (existing.schoolName === 'SMA Negeri Nusantara') patch.schoolName = 'SMPN 1 Bandar Seikijang';
    if (existing.votingMode !== 'polling' && existing.votingMode !== 'quickcount') patch.votingMode = 'polling';
    if (Object.keys(patch).length > 0) {
      await fsMod.setDoc(settingsRef, { ...patch, updatedAt: fsMod.serverTimestamp() }, { merge: true });
    }
  }

  const candSnap = await fsMod.getDocs(fsMod.collection(db, 'candidates'));
  const defaultCands = createDefaultCandidates();
  if (candSnap.empty) {
    const batch = fsMod.writeBatch(db);
    for (const c of defaultCands) {
      batch.set(fsMod.doc(db, 'candidates', c.id), c);
    }
    await batch.commit();
  }

  const tallyRef = fsMod.doc(db, 'tallies', 'summary');
  if (!(await fsMod.getDoc(tallyRef)).exists()) {
    await fsMod.setDoc(tallyRef, {
      counts: { 'paslon-1': 0, 'paslon-2': 0, 'paslon-3': 0 },
      updatedAt: fsMod.serverTimestamp(),
    });
  }

  const progressRef = fsMod.doc(db, 'progress', 'summary');
  if (!(await fsMod.getDoc(progressRef)).exists()) {
    await fsMod.setDoc(progressRef, {
      totalVoters: 0,
      votedCount: 0,
      updatedAt: fsMod.serverTimestamp(),
    });
  }
}

async function initFirebaseMode() {
  try {
    fb = await loadFirebaseModules();
    const { auth, db, authMod, fsMod } = fb;
    const fallbackSettings = await createDefaultSettings();

    unsubSettings = fsMod.onSnapshot(
      fsMod.doc(db, 'settings', 'election'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const schoolName =
            !data.schoolName || data.schoolName === 'SMA Negeri Nusantara'
              ? 'SMPN 1 Bandar Seikijang'
              : data.schoolName;
          const votingMode = data.votingMode === 'quickcount' ? 'quickcount' : 'polling';
          state.settings = {
            ...fallbackSettings,
            ...data,
            schoolName,
            votingMode,
            showCandidateTagline: data.showCandidateTagline !== false,
            showCandidateVisionMission: data.showCandidateVisionMission !== false,
            updatedAt: toMillis(data.updatedAt) || Date.now(),
          };
        } else {
          state.settings = fallbackSettings;
        }
        state.ready = true;
        state.error = null;
        syncConditionalFirebaseListeners();
        emit();
      },
      (err) => {
        state.settings = fallbackSettings;
        state.ready = true;
        state.error = mapFirebaseError(err);
        emit();
      },
    );

    unsubCandidates = fsMod.onSnapshot(
      fsMod.collection(db, 'candidates'),
      (snap) => {
        state.candidates = snap.empty
          ? createDefaultCandidates()
          : snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        emit();
      },
      () => {
        if (!state.candidates.length) state.candidates = createDefaultCandidates();
      },
    );

    authMod.onAuthStateChanged(auth, async (user) => {
      state.user = user ? { uid: user.uid, email: user.email || '' } : null;
      state.authReady = true;
      if (user) {
        await ensureFirebaseInitialized().catch((err) => {
          state.error = mapFirebaseError(err);
        });
      }
      syncConditionalFirebaseListeners();
      emit();
    });
  } catch (err) {
    state.settings = await createDefaultSettings();
    state.candidates = createDefaultCandidates();
    state.ready = true;
    state.authReady = true;
    state.error = `Gagal memuat Firebase SDK: ${err.message}`;
    emit();
  }
}

/* ==========================================================================
   Public Store API
   ========================================================================== */

export async function initStore() {
  if (state.mode === 'firebase') {
    await initFirebaseMode();
  } else {
    await initDemoMode();
  }
}

export function setVotersSubscriptionActive(active) {
  votersSubRequested = Boolean(active);
  if (state.mode === 'firebase') {
    syncConditionalFirebaseListeners();
  }
}

export async function signIn(email, password) {
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  if (state.mode === 'demo') {
    if (cleanEmail !== DEMO_ADMIN_EMAIL || password !== DEMO_ADMIN_PASS) {
      throw new Error(`Email/kata sandi demo salah. Gunakan ${DEMO_ADMIN_EMAIL} / ${DEMO_ADMIN_PASS}.`);
    }
    state.user = { uid: 'demo-admin', email: DEMO_ADMIN_EMAIL };
    sessionStorage.setItem(DEMO_AUTH_KEY, JSON.stringify(state.user));
    const db = await loadOrSeedDemoDb();
    applyDemoDbToState(db);
    return state.user;
  }

  try {
    const cred = await fb.authMod.signInWithEmailAndPassword(fb.auth, cleanEmail, password);
    state.user = { uid: cred.user.uid, email: cred.user.email || cleanEmail };
    await ensureFirebaseInitialized();
    syncConditionalFirebaseListeners();
    emit();
    return state.user;
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function signOut() {
  if (state.mode === 'demo') {
    state.user = null;
    sessionStorage.removeItem(DEMO_AUTH_KEY);
    const db = readDemoDbSync();
    if (db) applyDemoDbToState(db);
    return;
  }
  await fb.authMod.signOut(fb.auth);
}

export async function sendPasswordReset(email) {
  const cleanEmail = String(email ?? '').trim();
  if (!cleanEmail) throw new Error('Isi kolom email admin terlebih dahulu untuk mengirim tautan reset sandi.');
  if (state.mode === 'demo') {
    throw new Error(`Mode Demo Lokal tidak mengirim email. Gunakan sandi bawaan: ${DEMO_ADMIN_PASS}.`);
  }
  try {
    await fb.authMod.sendPasswordResetEmail(fb.auth, cleanEmail);
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function verifyKioskPin(pin) {
  const currentHash = state.settings?.kioskExitPinHash;
  if (!currentHash) return pin === '2027';
  const inputHash = await hashPin(pin);
  return inputHash === currentHash;
}

export async function updateSettings(partial, newPin = '') {
  const payload = { ...partial };
  if (newPin && newPin.trim().length > 0) {
    payload.kioskExitPinHash = await hashPin(newPin.trim());
  }

  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    db.settings = { ...db.settings, ...payload };
    saveDemoDb(db);
    return;
  }

  try {
    const { db, fsMod } = fb;
    await fsMod.setDoc(
      fsMod.doc(db, 'settings', 'election'),
      { ...payload, updatedAt: fsMod.serverTimestamp() },
      { merge: true },
    );
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function updateCandidate(candidateId, data) {
  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    const idx = db.candidates.findIndex((c) => c.id === candidateId);
    if (idx === -1) throw new Error('Kandidat tidak ditemukan.');
    db.candidates[idx] = { ...db.candidates[idx], ...data };
    saveDemoDb(db);
    return;
  }

  try {
    const { db, fsMod } = fb;
    await fsMod.setDoc(fsMod.doc(db, 'candidates', candidateId), data, { merge: true });
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

/**
 * Memeriksa status 1 siswa berdasarkan 10 digit NISN tepat sebelum menampilkan surat suara.
 * Di Firebase hanya memakan 1 document read.
 * `requiredMode`: 'polling' | 'quickcount' (keduanya saling menonaktifkan).
 */
export async function lookupVoterForPolling(nisn, requiredMode = 'polling') {
  const activeMode = state.settings?.votingMode === 'quickcount' ? 'quickcount' : 'polling';
  if (activeMode !== requiredMode) {
    return {
      status: 'mode_disabled',
      message:
        requiredMode === 'quickcount'
          ? 'Fitur Quick Count sedang dinonaktifkan karena Mode Bilik Polling sedang aktif.'
          : 'Fitur Bilik Polling sedang dinonaktifkan karena Mode Quick Count sedang aktif.',
    };
  }
  if (!state.settings?.pollingOpen) {
    return { status: 'closed', message: 'Pemungutan suara sedang ditutup sementara oleh panitia.' };
  }

  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    const voter = db.voters.find((v) => v.nisn === nisn);
    if (!voter) {
      return {
        status: 'not_found',
        message: 'NISN tidak terdaftar dalam Daftar Pemilih Tetap (DPT). Silakan hubungi panitia.',
      };
    }
    if (voter.hasVoted) {
      return {
        status: 'already_voted',
        message: 'NISN ini sudah menggunakan hak pilihnya. Setiap siswa hanya dapat memilih satu kali.',
      };
    }
    return { status: 'eligible', voter: { nisn: voter.nisn, name: voter.name, className: voter.className } };
  }

  // Mode Bilik Polling tetap mewajibkan laptop login petugas; Quick Count tidak perlu login petugas
  if (requiredMode === 'polling' && !state.user) {
    return {
      status: 'unauthorized',
      message: 'Sesi petugas belum aktif. Minta petugas login ulang sebelum membuka bilik.',
    };
  }

  try {
    const { db, fsMod } = fb;
    const snap = await fsMod.getDoc(fsMod.doc(db, 'voters', nisn));
    if (!snap.exists()) {
      return {
        status: 'not_found',
        message: 'NISN tidak terdaftar dalam Daftar Pemilih Tetap (DPT). Silakan hubungi panitia.',
      };
    }
    const data = snap.data();
    if (data.hasVoted) {
      return {
        status: 'already_voted',
        message: 'NISN ini sudah menggunakan hak pilihnya. Setiap siswa hanya dapat memilih satu kali.',
      };
    }
    return {
      status: 'eligible',
      voter: { nisn: snap.id, name: String(data.name || ''), className: String(data.className || 'Umum') },
    };
  } catch (err) {
    return { status: 'error', message: mapFirebaseError(err) };
  }
}

/**
 * Mencatat suara secara atomik & rahasia (tanpa menyimpan candidateId pada dokumen siswa).
 * Memakai FieldValue.increment(1) pada tallies/summary & progress/summary sehingga aman
 * dipakai di mode Quick Count walaupun showLiveResult / showLiveProgress sedang dimatikan.
 */
export async function castVote(nisn, candidateId, requiredMode = 'polling') {
  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    const activeMode = db.settings.votingMode === 'quickcount' ? 'quickcount' : 'polling';
    if (activeMode !== requiredMode) {
      throw new Error(
        requiredMode === 'quickcount'
          ? 'Fitur Quick Count sedang dinonaktifkan oleh admin.'
          : 'Fitur Bilik Polling sedang dinonaktifkan oleh admin.',
      );
    }
    if (!db.settings.pollingOpen) {
      throw new Error('Pemungutan suara sedang ditutup oleh panitia.');
    }
    const voter = db.voters.find((v) => v.nisn === nisn);
    if (!voter) throw new Error('NISN tidak terdaftar dalam DPT.');
    if (voter.hasVoted) throw new Error('NISN ini sudah menggunakan hak pilihnya.');
    const cand = db.candidates.find((c) => c.id === candidateId);
    if (!cand) throw new Error('Kandidat tidak valid.');

    voter.hasVoted = true;
    voter.votedAt = Date.now();
    db.tallies[candidateId] = (Number(db.tallies[candidateId]) || 0) + 1;
    saveDemoDb(db);
    return;
  }

  try {
    const { db, fsMod } = fb;
    await fsMod.runTransaction(db, async (tx) => {
      const settingsRef = fsMod.doc(db, 'settings', 'election');
      const voterRef = fsMod.doc(db, 'voters', nisn);
      const candRef = fsMod.doc(db, 'candidates', candidateId);
      const tallyRef = fsMod.doc(db, 'tallies', 'summary');
      const progressRef = fsMod.doc(db, 'progress', 'summary');

      const [settingsSnap, voterSnap, candSnap] = await Promise.all([
        tx.get(settingsRef),
        tx.get(voterRef),
        tx.get(candRef),
      ]);

      const cfg = settingsSnap.exists() ? settingsSnap.data() : {};
      const activeMode = cfg.votingMode === 'quickcount' ? 'quickcount' : 'polling';
      if (activeMode !== requiredMode) {
        throw new Error(
          requiredMode === 'quickcount'
            ? 'Fitur Quick Count sedang dinonaktifkan oleh admin.'
            : 'Fitur Bilik Polling sedang dinonaktifkan oleh admin.',
        );
      }
      if (cfg.pollingOpen === false) {
        throw new Error('Pemungutan suara sedang ditutup oleh panitia.');
      }
      if (!voterSnap.exists()) {
        throw new Error('NISN tidak terdaftar dalam DPT.');
      }
      if (voterSnap.data().hasVoted === true) {
        throw new Error('NISN ini sudah menggunakan hak pilihnya.');
      }
      if (!candSnap.exists()) {
        throw new Error('Kandidat tidak valid.');
      }

      tx.update(voterRef, {
        hasVoted: true,
        votedAt: fsMod.serverTimestamp(),
      });
      tx.update(tallyRef, {
        [`counts.${candidateId}`]: fsMod.increment(1),
        updatedAt: fsMod.serverTimestamp(),
      });
      tx.update(progressRef, {
        votedCount: fsMod.increment(1),
        updatedAt: fsMod.serverTimestamp(),
      });
    });
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function upsertVoter({ originalNisn = '', nisn, name, className }) {
  const cleanName = name.trim().replace(/\s+/g, ' ');
  const cleanClass = className.trim().replace(/\s+/g, ' ') || 'Umum';

  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    const isEdit = Boolean(originalNisn);
    if (!isEdit) {
      if (db.voters.some((v) => v.nisn === nisn)) {
        throw new Error(`NISN ${nisn} sudah terdaftar di DPT.`);
      }
      db.voters.push({ nisn, name: cleanName, className: cleanClass, hasVoted: false, votedAt: null });
    } else if (originalNisn === nisn) {
      const target = db.voters.find((v) => v.nisn === originalNisn);
      if (!target) throw new Error('Data siswa tidak ditemukan.');
      target.name = cleanName;
      target.className = cleanClass;
    } else {
      if (db.voters.some((v) => v.nisn === nisn)) {
        throw new Error(`NISN baru ${nisn} sudah dipakai siswa lain.`);
      }
      const target = db.voters.find((v) => v.nisn === originalNisn);
      if (!target) throw new Error('Data siswa tidak ditemukan.');
      target.nisn = nisn;
      target.name = cleanName;
      target.className = cleanClass;
    }
    saveDemoDb(db);
    return;
  }

  try {
    const { db, fsMod } = fb;
    const isEdit = Boolean(originalNisn);
    if (!isEdit) {
      const ref = fsMod.doc(db, 'voters', nisn);
      const existing = await fsMod.getDoc(ref);
      if (existing.exists()) throw new Error(`NISN ${nisn} sudah terdaftar di DPT.`);
      const batch = fsMod.writeBatch(db);
      batch.set(ref, { nisn, name: cleanName, className: cleanClass, hasVoted: false, votedAt: null });
      batch.set(
        fsMod.doc(db, 'progress', 'summary'),
        { totalVoters: fsMod.increment(1), updatedAt: fsMod.serverTimestamp() },
        { merge: true },
      );
      await batch.commit();
    } else if (originalNisn === nisn) {
      await fsMod.setDoc(
        fsMod.doc(db, 'voters', nisn),
        { nisn, name: cleanName, className: cleanClass },
        { merge: true },
      );
    } else {
      const oldRef = fsMod.doc(db, 'voters', originalNisn);
      const newRef = fsMod.doc(db, 'voters', nisn);
      const [oldSnap, newSnap] = await Promise.all([fsMod.getDoc(oldRef), fsMod.getDoc(newRef)]);
      if (!oldSnap.exists()) throw new Error('Data siswa tidak ditemukan.');
      if (newSnap.exists()) throw new Error(`NISN baru ${nisn} sudah dipakai siswa lain.`);
      const prev = oldSnap.data();
      const batch = fsMod.writeBatch(db);
      batch.set(newRef, {
        nisn,
        name: cleanName,
        className: cleanClass,
        hasVoted: Boolean(prev.hasVoted),
        votedAt: prev.votedAt || null,
      });
      batch.delete(oldRef);
      await batch.commit();
    }
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function deleteVoter(nisn) {
  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    db.voters = db.voters.filter((v) => v.nisn !== nisn);
    saveDemoDb(db);
    return;
  }

  try {
    const { db, fsMod } = fb;
    const ref = fsMod.doc(db, 'voters', nisn);
    const snap = await fsMod.getDoc(ref);
    if (!snap.exists()) return;
    const wasVoted = Boolean(snap.data().hasVoted);
    const batch = fsMod.writeBatch(db);
    batch.delete(ref);
    batch.set(
      fsMod.doc(db, 'progress', 'summary'),
      {
        totalVoters: fsMod.increment(-1),
        votedCount: wasVoted ? fsMod.increment(-1) : fsMod.increment(0),
        updatedAt: fsMod.serverTimestamp(),
      },
      { merge: true },
    );
    await batch.commit();
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

/**
 * Import massal siswa (mendukung 550+ siswa dengan pemecahan writeBatch per 400 dokumen).
 * Status hasVoted siswa yang sudah memilih tetap dipertahankan.
 */
export async function importVoters(records, onProgress) {
  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    const map = new Map(db.voters.map((v) => [v.nisn, v]));
    for (const r of records) {
      const prev = map.get(r.nisn);
      if (prev) {
        prev.name = r.name;
        prev.className = r.className;
      } else {
        map.set(r.nisn, { nisn: r.nisn, name: r.name, className: r.className, hasVoted: false, votedAt: null });
      }
    }
    db.voters = [...map.values()];
    onProgress?.(records.length, records.length);
    saveDemoDb(db);
    return { totalProcessed: records.length };
  }

  try {
    const { db, fsMod } = fb;
    const existingSnap = await fsMod.getDocs(fsMod.collection(db, 'voters'));
    const existingSet = new Set(existingSnap.docs.map((d) => d.id));
    let processed = 0;

    for (let i = 0; i < records.length; i += FIRESTORE_BATCH_LIMIT) {
      const slice = records.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = fsMod.writeBatch(db);
      for (const r of slice) {
        const ref = fsMod.doc(db, 'voters', r.nisn);
        if (existingSet.has(r.nisn)) {
          batch.set(ref, { nisn: r.nisn, name: r.name, className: r.className }, { merge: true });
        } else {
          batch.set(ref, { nisn: r.nisn, name: r.name, className: r.className, hasVoted: false, votedAt: null });
        }
      }
      await batch.commit();
      processed += slice.length;
      onProgress?.(processed, records.length);
    }

    await recalculateCounters();
    return { totalProcessed: processed };
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

/**
 * Mengatur ulang seluruh perolehan suara & status hasVoted menjadi belum memilih (untuk pasca uji coba).
 */
export async function resetAllVotes(onProgress) {
  const zeroCounts = {};
  for (const c of state.candidates) zeroCounts[c.id] = 0;

  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    db.voters = db.voters.map((v) => ({ ...v, hasVoted: false, votedAt: null }));
    db.tallies = zeroCounts;
    onProgress?.(db.voters.length, db.voters.length);
    saveDemoDb(db);
    return;
  }

  try {
    const { db, fsMod } = fb;
    const snap = await fsMod.getDocs(fsMod.collection(db, 'voters'));
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += FIRESTORE_BATCH_LIMIT) {
      const slice = docs.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = fsMod.writeBatch(db);
      for (const d of slice) {
        if (d.data().hasVoted) {
          batch.update(d.ref, { hasVoted: false, votedAt: null });
        }
      }
      await batch.commit();
      onProgress?.(Math.min(i + slice.length, docs.length), docs.length);
    }
    await fsMod.setDoc(fsMod.doc(db, 'tallies', 'summary'), {
      counts: zeroCounts,
      updatedAt: fsMod.serverTimestamp(),
    });
    await fsMod.setDoc(fsMod.doc(db, 'progress', 'summary'), {
      totalVoters: docs.length,
      votedCount: 0,
      updatedAt: fsMod.serverTimestamp(),
    });
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function deleteAllVoters(onProgress) {
  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    db.voters = [];
    onProgress?.(1, 1);
    saveDemoDb(db);
    return;
  }

  try {
    const { db, fsMod } = fb;
    const snap = await fsMod.getDocs(fsMod.collection(db, 'voters'));
    const docs = snap.docs;
    for (let i = 0; i < docs.length; i += FIRESTORE_BATCH_LIMIT) {
      const slice = docs.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = fsMod.writeBatch(db);
      for (const d of slice) batch.delete(d.ref);
      await batch.commit();
      onProgress?.(Math.min(i + slice.length, docs.length), docs.length);
    }
    await fsMod.setDoc(fsMod.doc(db, 'progress', 'summary'), {
      totalVoters: 0,
      votedCount: 0,
      updatedAt: fsMod.serverTimestamp(),
    });
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function recalculateCounters() {
  if (state.mode === 'demo') {
    const db = readDemoDbSync();
    if (db) applyDemoDbToState(db);
    return { totalVoters: state.voters.length, votedCount: state.voters.filter((v) => v.hasVoted).length };
  }

  try {
    const { db, fsMod } = fb;
    const snap = await fsMod.getDocs(fsMod.collection(db, 'voters'));
    const totalVoters = snap.size;
    let votedCount = 0;
    for (const d of snap.docs) {
      if (d.data().hasVoted) votedCount += 1;
    }
    await fsMod.setDoc(fsMod.doc(db, 'progress', 'summary'), {
      totalVoters,
      votedCount,
      updatedAt: fsMod.serverTimestamp(),
    });
    return { totalVoters, votedCount };
  } catch (err) {
    throw new Error(mapFirebaseError(err));
  }
}

export async function seedSampleVoters() {
  const samples = createSampleVoters().map((v) => ({
    nisn: v.nisn,
    name: v.name,
    className: v.className,
  }));
  await importVoters(samples);
  return samples.length;
}
