/**
 * Menu Polling (Mode Bilik Suara Layar Penuh):
 * 1. Layar siaga petugas (+ login Firebase sekali per laptop jika mode Firebase)
 * 2. Aktivasi Fullscreen API & kunci mode bilik (keluar hanya dengan PIN petugas)
 * 3. Siswa memasukkan 10 digit NISN -> verifikasi DPT & belum pernah memilih
 * 4. Surat suara simetris 3 kandidat -> dialog konfirmasi pilihan
 * 5. Transaksi suara atomik rahasia -> layar "Terima kasih telah memilih" -> auto reset ke NISN
 */

import {
  castVote,
  getState,
  lookupVoterForPolling,
  signIn,
  verifyKioskPin,
} from '../store.js';
import { DEFAULT_KIOSK_PIN, getDefaultPhotoForNumber } from '../data/defaults.js';
import {
  createSvgIcon,
  el,
  isValidNisn,
  openManifestoDialog,
  sanitizeDigits,
  sanitizeHexColor,
  sanitizeImageUrl,
  showToast,
} from '../utils/dom.js';

const THANK_YOU_DURATION_MS = 4000;

let hostContainer = null;
let kioskActive = false;
let step = 'nisn'; // 'nisn' | 'ballot' | 'thanks'
let activeVoter = null;
let showNumpad = false;
let lookupBusy = false;
let voteBusy = false;
let lastRenderKey = '';
let thanksTimer = null;
let thanksInterval = null;
let pendingExitCallback = null;
let pendingCandidate = null;
let dialogsWired = false;

export function isKioskActive() {
  return kioskActive;
}

function clearThanksTimers() {
  clearTimeout(thanksTimer);
  clearInterval(thanksInterval);
  thanksTimer = null;
  thanksInterval = null;
}

function updateFullscreenBanner() {
  const banner = document.getElementById('kiosk-fs-warning');
  if (!banner) return;
  const inFs = Boolean(document.fullscreenElement);
  banner.hidden = !kioskActive || inFs;
}

async function enterBrowserFullscreen() {
  const target = document.documentElement;
  if (typeof target.requestFullscreen === 'function' && !document.fullscreenElement) {
    try {
      await target.requestFullscreen();
    } catch {
      // Tetap lanjut ke mode bilik terkunci; banner pengingat layar penuh akan muncul.
    }
  }
  updateFullscreenBanner();
}

async function exitBrowserFullscreen() {
  if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
    try {
      await document.exitFullscreen();
    } catch {
      // Abaikan jika browser sudah keluar fullscreen
    }
  }
}

function startKiosk() {
  kioskActive = true;
  step = 'nisn';
  activeVoter = null;
  document.body.classList.add('kiosk-active');
  enterBrowserFullscreen();
  lastRenderKey = '';
  if (hostContainer) renderPollingView(hostContainer, getState(), true);
}

async function completeExitKiosk() {
  clearThanksTimers();
  kioskActive = false;
  step = 'nisn';
  activeVoter = null;
  showNumpad = false;
  document.body.classList.remove('kiosk-active');
  await exitBrowserFullscreen();
  lastRenderKey = '';
  const cb = pendingExitCallback;
  pendingExitCallback = null;
  if (typeof cb === 'function') {
    cb();
  } else if (hostContainer) {
    renderPollingView(hostContainer, getState(), true);
  }
}

export function requestExitKiosk(onExited = null) {
  pendingExitCallback = onExited;
  const dialog = document.getElementById('dialog-kiosk-exit');
  const form = document.getElementById('form-kiosk-exit');
  const errBox = document.getElementById('kiosk-pin-server-error');
  const input = document.getElementById('kiosk-pin-input');
  form.reset();
  errBox.hidden = true;
  errBox.textContent = '';
  dialog.returnValue = '';
  dialog.showModal();
  requestAnimationFrame(() => input.focus());
}

function openVoteConfirmDialog(candidate) {
  pendingCandidate = candidate;
  const dialog = document.getElementById('dialog-vote-confirm');
  const body = document.getElementById('dialog-vote-body');
  const errBox = document.getElementById('dialog-vote-error');
  const cancelBtn = document.getElementById('btn-vote-cancel');
  const submitBtn = document.getElementById('btn-vote-submit');
  const num = String(candidate.number).padStart(2, '0');
  const accent = sanitizeHexColor(candidate.accentColor, '#1d4ed8');
  const photo = sanitizeImageUrl(candidate.photoUrl, getDefaultPhotoForNumber(candidate.number, accent));

  errBox.hidden = true;
  errBox.textContent = '';
  cancelBtn.disabled = false;
  submitBtn.disabled = false;
  submitBtn.textContent = 'Ya, Saya Yakin Memilih';

  body.replaceChildren(
    el('p', { style: { marginBottom: '0.25rem' } }, `Anda akan memilih pasangan calon nomor urut ${num}:`),
    el(
      'div',
      { className: 'confirm-cand-box', style: { '--cand-accent': accent } },
      el('img', { src: photo, alt: `Foto Pasangan Calon ${num}` }),
      el(
        'div',
        { className: 'cand-pair' },
        el('strong', { style: { fontSize: '0.78rem', color: accent, letterSpacing: '0.06em' } }, `PASLON ${num}`),
        el('div', { className: 'cand-person-name' }, candidate.ketuaName),
        el('div', { className: 'small-text muted' }, `Wakil: ${candidate.wakilName}`),
      ),
    ),
    el(
      'p',
      { className: 'small-text muted', style: { marginBottom: '0' } },
      'Suara disimpan secara rahasia dan tidak dapat diubah kembali setelah dikirim.',
    ),
  );

  dialog.returnValue = '';
  dialog.showModal();
}

export function initPollingView() {
  if (dialogsWired) return;
  dialogsWired = true;

  document.addEventListener('fullscreenchange', updateFullscreenBanner);

  // Dialog konfirmasi suara
  const voteDialog = document.getElementById('dialog-vote-confirm');
  const voteCancel = document.getElementById('btn-vote-cancel');
  const voteSubmit = document.getElementById('btn-vote-submit');
  const voteError = document.getElementById('dialog-vote-error');

  voteCancel.addEventListener('click', () => {
    if (!voteBusy) voteDialog.close('cancel');
  });

  voteDialog.addEventListener('cancel', (e) => {
    if (voteBusy) e.preventDefault();
  });

  voteDialog.addEventListener('close', () => {
    voteDialog.returnValue = '';
    pendingCandidate = null;
  });

  voteSubmit.addEventListener('click', async () => {
    if (voteBusy || !activeVoter || !pendingCandidate) return;
    voteBusy = true;
    voteCancel.disabled = true;
    voteSubmit.disabled = true;
    voteSubmit.textContent = 'Menyimpan suara…';
    voteError.hidden = true;

    try {
      await castVote(activeVoter.nisn, pendingCandidate.id);
      // Hapus referensi pemilih & kandidat seketika agar tidak tersisa di memori UI
      activeVoter = null;
      pendingCandidate = null;
      voteBusy = false;
      voteDialog.close('submitted');
      transitionToThanks();
    } catch (err) {
      voteBusy = false;
      voteCancel.disabled = false;
      voteSubmit.disabled = false;
      voteSubmit.textContent = 'Ya, Saya Yakin Memilih';
      voteError.textContent = err.message || 'Gagal menyimpan suara. Coba lagi atau panggil petugas.';
      voteError.hidden = false;
    }
  });

  // Dialog keluar mode bilik (PIN Petugas)
  const exitDialog = document.getElementById('dialog-kiosk-exit');
  const exitForm = document.getElementById('form-kiosk-exit');
  const exitCancel = document.getElementById('btn-kiosk-exit-cancel');
  const exitPinInput = document.getElementById('kiosk-pin-input');
  const exitError = document.getElementById('kiosk-pin-server-error');

  exitPinInput.addEventListener('input', () => {
    exitPinInput.value = sanitizeDigits(exitPinInput.value, 8);
    exitError.hidden = true;
  });

  exitCancel.addEventListener('click', () => exitDialog.close('cancel'));

  exitDialog.addEventListener('close', () => {
    const val = exitDialog.returnValue;
    exitDialog.returnValue = '';
    if (val !== 'unlocked') {
      pendingExitCallback = null;
      if (kioskActive && step === 'nisn') {
        document.getElementById('kiosk-nisn-field')?.focus();
      }
    }
  });

  exitForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = sanitizeDigits(exitPinInput.value, 8);
    exitPinInput.value = pin;
    if (!exitForm.checkValidity()) {
      exitForm.querySelector(':invalid')?.focus();
      return;
    }
    const ok = await verifyKioskPin(pin);
    if (!ok) {
      exitError.textContent = 'PIN petugas salah. Silakan coba lagi.';
      exitError.hidden = false;
      exitPinInput.value = '';
      exitPinInput.focus();
      return;
    }
    exitDialog.close('unlocked');
    await completeExitKiosk();
    showToast('Mode bilik suara telah ditutup.', { variant: 'info' });
  });
}

function transitionToNisn() {
  clearThanksTimers();
  step = 'nisn';
  activeVoter = null;
  lastRenderKey = '';
  if (hostContainer) renderPollingView(hostContainer, getState(), true);
}

function transitionToThanks() {
  clearThanksTimers();
  step = 'thanks';
  lastRenderKey = '';
  if (hostContainer) renderPollingView(hostContainer, getState(), true);

  const startedAt = Date.now();
  thanksInterval = setInterval(() => {
    const elapsed = Date.now() - startedAt;
    const remainingMs = Math.max(0, THANK_YOU_DURATION_MS - elapsed);
    const bar = document.getElementById('thanks-countdown-bar');
    const label = document.getElementById('thanks-countdown-label');
    if (bar) bar.style.inlineSize = `${(remainingMs / THANK_YOU_DURATION_MS) * 100}%`;
    if (label) {
      const secs = Math.ceil(remainingMs / 1000);
      label.textContent = `Layar kembali ke input NISN dalam ${secs} detik…`;
    }
  }, 100);

  thanksTimer = setTimeout(() => {
    transitionToNisn();
  }, THANK_YOU_DURATION_MS);
}

/* ==========================================================================
   Pre-Kiosk Launcher (Officer View)
   ========================================================================== */

function buildOfficerAuthCard() {
  const errBox = el('div', { className: 'inline-alert inline-alert--error', hidden: true, role: 'alert' });
  const emailInput = el('input', {
    type: 'email',
    id: 'booth-login-email',
    name: 'email',
    autocomplete: 'username',
    spellcheck: 'false',
    enterkeyhint: 'next',
    required: true,
    'data-error': 'booth-login-email-err',
  });
  const passInput = el('input', {
    type: 'password',
    id: 'booth-login-password',
    name: 'password',
    autocomplete: 'current-password',
    enterkeyhint: 'done',
    required: true,
    'data-error': 'booth-login-pass-err',
  });
  const toggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'password-toggle',
      'aria-pressed': 'false',
      onClick: () => {
        const show = passInput.type === 'password';
        passInput.type = show ? 'text' : 'password';
        toggleBtn.textContent = show ? 'Sembunyikan' : 'Tampilkan';
        toggleBtn.setAttribute('aria-pressed', String(show));
      },
    },
    'Tampilkan',
  );
  const submitBtn = el('button', { type: 'submit', className: 'btn btn--primary btn--lg btn--block' }, 'Login Petugas Bilik');

  const form = el(
    'form',
    {
      className: 'stack-md',
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        if (!form.checkValidity()) {
          form.querySelector(':invalid')?.focus();
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = 'Memverifikasi…';
        try {
          await signIn(emailInput.value, passInput.value);
          showToast('Laptop bilik siap digunakan.', { variant: 'success' });
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
          submitBtn.disabled = false;
          submitBtn.textContent = 'Login Petugas Bilik';
        }
      },
    },
    el(
      'div',
      { className: 'field' },
      el('label', { for: 'booth-login-email' }, 'Email Petugas / Admin Firebase'),
      el('span', { className: 'hint', id: 'booth-email-hint' }, 'Login cukup sekali per laptop bilik suara.'),
      emailInput,
      el('div', { id: 'booth-login-email-err', className: 'error-msg' }, '⚠ Masukkan alamat email yang valid.'),
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { for: 'booth-login-password' }, 'Kata Sandi'),
      el('div', { className: 'password-wrap' }, passInput, toggleBtn),
      el('div', { id: 'booth-login-pass-err', className: 'error-msg' }, '⚠ Kata sandi wajib diisi.'),
    ),
    errBox,
    submitBtn,
  );
  emailInput.setAttribute('aria-describedby', 'booth-email-hint');

  return el(
    'div',
    { className: 'container polling-launcher-wrap' },
    el(
      'div',
      { className: 'card stack-md' },
      el('span', { className: 'badge badge--brand', style: { alignSelf: 'flex-start' } }, 'Otorisasi Bilik TPS'),
      el('h1', { style: { fontSize: '1.55rem', marginBottom: '0' } }, 'Aktivasi Laptop Bilik Suara'),
      el(
        'p',
        { className: 'muted', style: { marginBottom: '0' } },
        'Demi keamanan data 550 NISN siswa, petugas wajib login terlebih dahulu sebelum membuka mode bilik layar penuh.',
      ),
      form,
    ),
  );
}

function buildLauncherCard(state) {
  const { settings, mode } = state;
  const fsIcon = createSvgIcon(
    [
      { tag: 'path', d: 'M8 3H5a2 2 0 0 0-2 2v3' },
      { tag: 'path', d: 'M21 8V5a2 2 0 0 0-2-2h-3' },
      { tag: 'path', d: 'M3 16v3a2 2 0 0 0 2 2h3' },
      { tag: 'path', d: 'M16 21h3a2 2 0 0 0 2-2v-3' },
    ],
    20,
  );

  return el(
    'div',
    { className: 'container polling-launcher-wrap' },
    el(
      'div',
      { className: 'card stack-md' },
      el(
        'div',
        { className: 'row-between' },
        el('span', { className: 'badge badge--brand' }, 'Layar Siaga Petugas'),
        settings.pollingOpen
          ? el('span', { className: 'badge badge--success' }, 'Polling Dibuka')
          : el('span', { className: 'badge badge--warn' }, 'Polling Sedang Ditutup'),
      ),
      el('h1', { style: { fontSize: '1.7rem', marginBottom: '0' } }, 'Bilik Pemungutan Suara'),
      el(
        'p',
        { className: 'muted', style: { marginBottom: '0' } },
        'Persiapan singkat sebelum siswa masuk ke bilik suara:',
      ),
      el(
        'ol',
        { className: 'sop-list' },
        el(
          'li',
          null,
          el('span', { className: 'sop-step' }, '1'),
          el('span', null, 'Pastikan laptop bilik terhubung ke daya listrik dan koneksi internet stabil.'),
        ),
        el(
          'li',
          null,
          el('span', { className: 'sop-step' }, '2'),
          el('span', null, 'Klik tombol di bawah untuk mengunci tampilan ke mode layar penuh (Full Screen). Menu Beranda dan Admin disembunyikan otomatis.'),
        ),
        el(
          'li',
          null,
          el('span', { className: 'sop-step' }, '3'),
          el('span', null, 'Persilakan siswa mengetik 10 digit NISN, memilih 1 dari 3 pasangan calon, lalu layar otomatis kembali ke input NISN setelah konfirmasi.'),
        ),
      ),
      !settings.pollingOpen
        ? el(
            'div',
            { className: 'inline-alert inline-alert--warn', role: 'alert' },
            'Pemungutan suara sedang dinonaktifkan. Buka menu Admin → Pengaturan untuk mengaktifkan toggle Polling sebelum siswa memilih.',
          )
        : null,
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn--primary btn--xl btn--block',
          onClick: startKiosk,
        },
        fsIcon,
        'Aktifkan Mode Full Screen & Mulai Polling',
      ),
      el(
        'p',
        { className: 'small-text muted', style: { textAlign: 'center', marginBottom: '0' } },
        'Untuk keluar dari mode bilik, klik tombol kecil “Keluar Bilik (PIN)” di sudut kanan atas (PIN bawaan: ',
        el('strong', { className: 'mono' }, DEFAULT_KIOSK_PIN),
        ' — ubah di menu Admin → Pengaturan).',
      ),
      mode === 'demo'
        ? el(
            'div',
            { className: 'inline-alert inline-alert--info small-text' },
            el(
              'div',
              null,
              el('strong', null, 'NISN Contoh (Mode Demo): '),
              'Belum memilih: ',
              el('code', null, '0091234510'),
              ' s.d. ',
              el('code', null, '0091234518'),
              ' · Sudah memilih: ',
              el('code', null, '0091234501'),
              '.',
            ),
          )
        : null,
    ),
  );
}

/* ==========================================================================
   Active Kiosk Stages
   ========================================================================== */

function buildNisnStage(state) {
  const { settings } = state;
  const errBox = el('div', { className: 'inline-alert inline-alert--error', hidden: true, role: 'alert' });
  const counterEl = el('div', { className: 'nisn-counter tabular', id: 'kiosk-nisn-counter' }, '0 / 10 digit');

  const input = el('input', {
    type: 'text',
    id: 'kiosk-nisn-field',
    name: 'voterNisn',
    className: 'kiosk-nisn-input no-valid-ring',
    inputmode: 'numeric',
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    minlength: '10',
    maxlength: '10',
    pattern: '[0-9]{10}',
    placeholder: '0091234510',
    enterkeyhint: 'go',
    required: true,
    'aria-describedby': 'kiosk-nisn-hint kiosk-nisn-counter',
    'aria-invalid': 'false',
  });

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn--primary btn--xl btn--block' },
    'Lanjutkan ke Surat Suara',
  );

  const syncCounter = () => {
    const clean = sanitizeDigits(input.value, 10);
    if (input.value !== clean) input.value = clean;
    counterEl.textContent = `${clean.length} / 10 digit`;
    counterEl.classList.toggle('nisn-counter--ready', clean.length === 10);
    if (!errBox.hidden) {
      errBox.hidden = true;
      errBox.textContent = '';
      input.setAttribute('aria-invalid', 'false');
    }
  };

  input.addEventListener('input', syncCounter);

  const showError = (msg) => {
    errBox.textContent = msg;
    errBox.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    input.select();
  };

  const handleLookup = async (e) => {
    e.preventDefault();
    if (lookupBusy) return;
    const nisn = sanitizeDigits(input.value, 10);
    input.value = nisn;
    syncCounter();

    if (!isValidNisn(nisn)) {
      showError('NISN harus terdiri dari tepat 10 digit angka sesuai kartu pemilih.');
      return;
    }

    lookupBusy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Memeriksa NISN…';

    try {
      const result = await lookupVoterForPolling(nisn);
      lookupBusy = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Lanjutkan ke Surat Suara';

      if (result.status !== 'eligible') {
        showError(result.message);
        return;
      }

      activeVoter = result.voter;
      step = 'ballot';
      lastRenderKey = '';
      if (hostContainer) renderPollingView(hostContainer, getState(), true);
    } catch (err) {
      lookupBusy = false;
      submitBtn.disabled = false;
      submitBtn.textContent = 'Lanjutkan ke Surat Suara';
      showError(err.message || 'Gagal memeriksa data pemilih. Coba lagi.');
    }
  };

  const pressKey = (key) => {
    if (key === 'clear') {
      input.value = '';
    } else if (key === 'back') {
      input.value = input.value.slice(0, -1);
    } else if (input.value.length < 10) {
      input.value += key;
    }
    syncCounter();
    input.focus();
  };

  const numpad = el(
    'div',
    { className: 'numpad', id: 'kiosk-numpad', hidden: !showNumpad, 'aria-label': 'Papan angka layar sentuh' },
    ...['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) =>
      el('button', { type: 'button', className: 'numpad-key', onClick: () => pressKey(d) }, d),
    ),
    el('button', { type: 'button', className: 'numpad-key numpad-key--action', onClick: () => pressKey('clear') }, 'Hapus'),
    el('button', { type: 'button', className: 'numpad-key', onClick: () => pressKey('0') }, '0'),
    el(
      'button',
      { type: 'button', className: 'numpad-key numpad-key--action', 'aria-label': 'Hapus satu angka', onClick: () => pressKey('back') },
      '⌫',
    ),
  );

  const toggleNumpadBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn--ghost btn--sm',
      style: { alignSelf: 'center' },
      'aria-expanded': String(showNumpad),
      onClick: () => {
        showNumpad = !showNumpad;
        numpad.hidden = !showNumpad;
        toggleNumpadBtn.textContent = showNumpad ? 'Sembunyikan Papan Angka' : 'Tampilkan Papan Angka Layar';
        toggleNumpadBtn.setAttribute('aria-expanded', String(showNumpad));
        input.focus();
      },
    },
    showNumpad ? 'Sembunyikan Papan Angka' : 'Tampilkan Papan Angka Layar',
  );

  return el(
    'div',
    { className: 'kiosk-nisn-card' },
    el('img', {
      src: './logo.png',
      alt: `Logo ${settings.schoolName || 'SMPN 1 Bandar Seikijang'}`,
      className: 'kiosk-logo-emblem',
      width: '76',
      height: '76',
    }),
    el('h1', null, 'Masukkan NISN Anda'),
    el('p', { className: 'muted', style: { marginBottom: '0' } }, settings.title || 'Pemilihan OSIS 2027'),
    !settings.pollingOpen
      ? el(
          'div',
          { className: 'inline-alert inline-alert--warn', style: { marginTop: '1rem', textAlign: 'start' }, role: 'alert' },
          'Pemungutan suara sedang dijeda oleh panitia. Mohon tunggu arahan petugas TPS.',
        )
      : null,
    el(
      'form',
      { className: 'kiosk-nisn-form', novalidate: true, onSubmit: handleLookup },
      el(
        'div',
        { className: 'field' },
        el('label', { for: 'kiosk-nisn-field', className: 'visually-hidden' }, 'Nomor Induk Siswa Nasional (10 digit)'),
        el('span', { id: 'kiosk-nisn-hint', className: 'hint' }, 'Ketik tepat 10 digit angka NISN sesuai kartu pemilih Anda.'),
        input,
      ),
      counterEl,
      errBox,
      submitBtn,
      toggleNumpadBtn,
      numpad,
    ),
  );
}

function buildBallotStage(state) {
  const { candidates, settings } = state;

  return el(
    'div',
    { className: 'kiosk-ballot-wrap' },
    el(
      'div',
      { className: 'voter-banner' },
      el(
        'div',
        null,
        el('span', { className: 'small-text muted' }, `Surat Suara Resmi · Periode ${settings.period || '2027'}`),
        el('h1', null, `Selamat datang, ${activeVoter.name}`),
        el(
          'div',
          { className: 'row-wrap', style: { marginTop: '0.25rem' } },
          el('span', { className: 'badge' }, activeVoter.className),
          el('span', { className: 'small-text muted mono' }, `NISN: ${activeVoter.nisn}`),
        ),
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary',
          onClick: transitionToNisn,
        },
        '← Bukan Anda? Kembali',
      ),
    ),
    el(
      'p',
      { className: 'muted', style: { margin: '0', textAlign: 'center', fontWeight: '500' } },
      'Silakan pilih salah satu dari 3 pasangan calon Ketua & Wakil Ketua OSIS di bawah ini.',
    ),
    el(
      'div',
      { className: 'candidates-grid' },
      ...candidates.map((cand) => {
        const num = String(cand.number).padStart(2, '0');
        const accent = sanitizeHexColor(cand.accentColor, '#1d4ed8');
        const photo = sanitizeImageUrl(cand.photoUrl, getDefaultPhotoForNumber(cand.number, accent));

        return el(
          'article',
          { className: 'ballot-card', style: { '--cand-accent': accent } },
          el(
            'div',
            { className: 'cand-media' },
            el('img', {
              src: photo,
              alt: `Pasangan Calon nomor urut ${num}: ${cand.ketuaName} dan ${cand.wakilName}`,
            }),
            el('span', { className: 'cand-number-chip tabular' }, num),
          ),
          el(
            'div',
            { className: 'cand-body' },
            el(
              'div',
              { className: 'cand-pair' },
              el(
                'div',
                null,
                el('span', { className: 'cand-person-role' }, 'Calon Ketua OSIS'),
                el('span', { className: 'cand-person-name' }, cand.ketuaName),
                el('span', { className: 'cand-person-class' }, cand.ketuaClass),
              ),
              el(
                'div',
                null,
                el('span', { className: 'cand-person-role' }, 'Calon Wakil Ketua OSIS'),
                el('span', { className: 'cand-person-name' }, cand.wakilName),
                el('span', { className: 'cand-person-class' }, cand.wakilClass),
              ),
            ),
            cand.tagline ? el('p', { className: 'cand-tagline' }, `“${cand.tagline}”`) : null,
            el(
              'div',
              { className: 'ballot-actions' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn--ghost btn--sm btn--block',
                  onClick: () => openManifestoDialog(cand),
                },
                'Lihat Visi & Misi',
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn-vote-choice',
                  onClick: () => openVoteConfirmDialog(cand),
                },
                `Pilih Paslon ${num}`,
              ),
            ),
          ),
        );
      }),
    ),
  );
}

function buildThanksStage(state) {
  const checkIcon = createSvgIcon([{ tag: 'path', d: 'M5 13l4.5 4.5L19 7' }], 42);
  return el(
    'div',
    { className: 'kiosk-thanks-card', role: 'status', 'aria-live': 'polite' },
    el('div', { className: 'thanks-check' }, checkIcon),
    el('h1', null, 'Terima kasih telah memilih'),
    el(
      'p',
      { className: 'muted', style: { fontSize: '1rem', marginBottom: '0' } },
      `Hak suara Anda untuk ${state.settings.title || 'Pemilihan OSIS 2027'} telah tersimpan secara rahasia. Silakan meninggalkan bilik suara.`,
    ),
    el(
      'div',
      { className: 'countdown-track', 'aria-hidden': 'true' },
      el('div', { id: 'thanks-countdown-bar', className: 'countdown-fill' }),
    ),
    el(
      'p',
      { id: 'thanks-countdown-label', className: 'small-text muted tabular', style: { marginBottom: '1.15rem' } },
      `Layar kembali ke input NISN dalam ${Math.round(THANK_YOU_DURATION_MS / 1000)} detik…`,
    ),
    el(
      'button',
      {
        type: 'button',
        id: 'btn-next-voter',
        className: 'btn btn--dark btn--lg',
        onClick: transitionToNisn,
      },
      'Selesai — Pemilih Berikutnya',
    ),
  );
}

function buildKioskShell(state) {
  const { settings } = state;
  let stageContent;
  if (step === 'ballot' && activeVoter) stageContent = buildBallotStage(state);
  else if (step === 'thanks') stageContent = buildThanksStage(state);
  else stageContent = buildNisnStage(state);

  return el(
    'div',
    { className: 'kiosk-shell' },
    el(
      'div',
      { id: 'kiosk-fs-warning', className: 'kiosk-fs-warning', hidden: Boolean(document.fullscreenElement) },
      el('span', null, 'Tampilan keluar dari layar penuh. Bilik tetap terkunci demi keamanan.'),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary btn--sm',
          onClick: enterBrowserFullscreen,
        },
        'Masuk Layar Penuh',
      ),
    ),
    el(
      'div',
      { className: 'kiosk-topbar' },
      el(
        'div',
        { className: 'kiosk-brand' },
        el('img', {
          src: './logo.png',
          alt: '',
          className: 'kiosk-topbar-logo',
          width: '28',
          height: '28',
          'aria-hidden': 'true',
        }),
        el('strong', null, `PEMIRA OSIS ${settings.period || '2027'}`),
        el('span', null, '·'),
        el('span', null, settings.schoolName || 'SMPN 1 Bandar Seikijang'),
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn kiosk-exit-btn',
          onClick: () => requestExitKiosk(),
        },
        'Keluar Bilik (PIN)',
      ),
    ),
    el('div', { className: 'kiosk-stage' }, stageContent),
  );
}

export function renderPollingView(container, state, force = false) {
  hostContainer = container;
  if (!state.ready || !state.settings) {
    container.replaceChildren(
      el('div', { className: 'container' }, el('div', { className: 'card muted' }, 'Menyiapkan bilik polling…')),
    );
    return;
  }

  const needsAuth = state.mode === 'firebase' && !state.user;
  const candSig = state.candidates.map((c) => `${c.id}:${c.ketuaName}:${c.wakilName}`).join('|');
  const renderKey = JSON.stringify({
    kioskActive,
    needsAuth,
    step,
    nisn: activeVoter?.nisn || '',
    open: Boolean(state.settings.pollingOpen),
    title: state.settings.title,
    school: state.settings.schoolName,
    period: state.settings.period,
    candSig: step === 'ballot' ? candSig : '',
    mode: state.mode,
  });

  if (!force && renderKey === lastRenderKey) {
    return;
  }
  // Jangan ganggu siswa yang sedang mengetik form login saat auth masih gagal/berubah sepele
  if (!force && needsAuth && container.querySelector('#booth-login-email')) {
    return;
  }
  lastRenderKey = renderKey;

  if (!kioskActive) {
    container.replaceChildren(needsAuth ? buildOfficerAuthCard() : buildLauncherCard(state));
    return;
  }

  container.replaceChildren(buildKioskShell(state));
  updateFullscreenBanner();

  if (step === 'nisn') {
    requestAnimationFrame(() => document.getElementById('kiosk-nisn-field')?.focus());
  } else if (step === 'thanks') {
    requestAnimationFrame(() => document.getElementById('btn-next-voter')?.focus());
  }
}

export function resetPollingRenderCache() {
  lastRenderKey = '';
}
