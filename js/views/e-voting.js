/**
 * Mode E-Voting (#/e-voting):
 * - Aktif secara eksklusif saat Admin mengaktifkan Mode E-Voting (otomatis menonaktifkan Mode Bilik Suara).
 * - Tidak memerlukan mode layar penuh, tidak memerlukan PIN pengawas, dan tidak wajib login petugas.
 * - Siswa cukup mengetik 10 digit NISN -> pilih 1 dari 3 kandidat -> konfirmasi -> "Terima kasih telah memilih".
 * - 1 NISN hanya dapat memilih 1 kali saja (dijamin oleh transaksi Firestore + Firestore Rules).
 */

import { castVote, getState, lookupVoterForVoting } from '../store.js';
import { getDefaultPhotoForNumber } from '../data/defaults.js';
import {
  createSvgIcon,
  el,
  formatNumber,
  formatPercent,
  isValidNisn,
  openManifestoDialog,
  openVoteConfirmDialog,
  sanitizeDigits,
  sanitizeHexColor,
  sanitizeImageUrl,
} from '../utils/dom.js';

const THANK_YOU_DURATION_MS = 4000;

let hostContainer = null;
let step = 'nisn'; // 'nisn' | 'ballot' | 'thanks'
let activeVoter = null;
let showNumpad = false;
let lookupBusy = false;
let lastRenderKey = '';
let thanksTimer = null;
let thanksInterval = null;

function clearThanksTimers() {
  clearTimeout(thanksTimer);
  clearInterval(thanksInterval);
  thanksTimer = null;
  thanksInterval = null;
}

function transitionToNisn() {
  clearThanksTimers();
  step = 'nisn';
  activeVoter = null;
  lastRenderKey = '';
  if (hostContainer) renderEvotingView(hostContainer, getState(), true);
}

function transitionToThanks() {
  clearThanksTimers();
  step = 'thanks';
  lastRenderKey = '';
  if (hostContainer) renderEvotingView(hostContainer, getState(), true);

  const startedAt = Date.now();
  thanksInterval = setInterval(() => {
    const elapsed = Date.now() - startedAt;
    const remainingMs = Math.max(0, THANK_YOU_DURATION_MS - elapsed);
    const bar = document.getElementById('evoting-thanks-countdown-bar');
    const label = document.getElementById('evoting-thanks-countdown-label');
    if (bar) bar.style.inlineSize = `${(remainingMs / THANK_YOU_DURATION_MS) * 100}%`;
    if (label) {
      const secs = Math.ceil(remainingMs / 1000);
      label.textContent = `Siap untuk pemilih berikutnya dalam ${secs} detik…`;
    }
  }, 100);

  thanksTimer = setTimeout(() => {
    transitionToNisn();
  }, THANK_YOU_DURATION_MS);
}

function buildInactiveCard(state) {
  const lockIcon = createSvgIcon(
    [
      { tag: 'rect', x: '4', y: '11', width: '16', height: '10', rx: '2' },
      { tag: 'path', d: 'M8 11V7a4 4 0 0 1 8 0v4' },
    ],
    24,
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
        el('span', { className: 'badge' }, 'E-Voting Nonaktif'),
        el('span', { className: 'badge badge--brand' }, 'Mode Aktif: Bilik Suara'),
      ),
      el(
        'div',
        { className: 'sealed-panel' },
        el('div', { className: 'sealed-icon' }, lockIcon),
        el('h1', { style: { fontSize: '1.35rem', margin: '0' } }, 'Mode E-Voting Sedang Dinonaktifkan'),
        el(
          'p',
          null,
          'Saat ini panitia sedang mengaktifkan Mode Bilik Suara (Full Screen + PIN). Untuk menggunakan Mode E-Voting, aktifkan switch Mode E-Voting di Panel Admin → Pengaturan.',
        ),
        el(
          'div',
          { className: 'row-wrap', style: { marginTop: '0.65rem', justifyContent: 'center' } },
          el('a', { href: '#/bilik-suara', className: 'btn btn--primary' }, 'Buka Bilik Suara'),
          el('a', { href: '#/dashboard', className: 'btn btn--secondary' }, 'Kembali ke Beranda'),
          state.user ? el('a', { href: '#/admin', className: 'btn btn--ghost' }, 'Ubah di Admin') : null,
        ),
      ),
    ),
  );
}

function buildEvotingProgressPill(state) {
  if (!state.settings?.showLiveProgress || !state.progress) return null;
  const total = Number(state.progress.totalVoters) || 0;
  const voted = Number(state.progress.votedCount) || 0;
  return el(
    'span',
    { className: 'badge badge--success tabular' },
    `Masuk: ${formatNumber(voted)} / ${formatNumber(total)} (${formatPercent(voted, total)})`,
  );
}

function buildNisnStage(state) {
  const { settings, mode } = state;
  const errBox = el('div', { className: 'inline-alert inline-alert--error', hidden: true, role: 'alert' });
  const counterEl = el('div', { className: 'nisn-counter tabular', id: 'evoting-nisn-counter' }, '0 / 10 digit');

  const input = el('input', {
    type: 'text',
    id: 'evoting-nisn-field',
    name: 'evotingNisn',
    className: 'kiosk-nisn-input no-valid-ring',
    inputmode: 'numeric',
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    minlength: '10',
    maxlength: '10',
    pattern: '[0-9]{10}',
    enterkeyhint: 'go',
    required: true,
    'aria-describedby': 'evoting-nisn-hint evoting-nisn-counter',
    'aria-invalid': 'false',
  });

  const submitBtn = el(
    'button',
    { type: 'submit', className: 'btn btn--primary btn--xl btn--block', disabled: !settings.pollingOpen },
    'Lanjutkan & Pilih Kandidat',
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
      const result = await lookupVoterForVoting(nisn, 'evoting');
      lookupBusy = false;
      submitBtn.disabled = !getState().settings?.pollingOpen;
      submitBtn.textContent = 'Lanjutkan & Pilih Kandidat';

      if (result.status !== 'eligible') {
        showError(result.message);
        return;
      }

      activeVoter = result.voter;
      step = 'ballot';
      lastRenderKey = '';
      if (hostContainer) renderEvotingView(hostContainer, getState(), true);
    } catch (err) {
      lookupBusy = false;
      submitBtn.disabled = !getState().settings?.pollingOpen;
      submitBtn.textContent = 'Lanjutkan & Pilih Kandidat';
      showError(err.message || 'Gagal memeriksa NISN. Coba lagi.');
    }
  };

  const pressKey = (key) => {
    if (key === 'clear') input.value = '';
    else if (key === 'back') input.value = input.value.slice(0, -1);
    else if (input.value.length < 10) input.value += key;
    syncCounter();
    input.focus();
  };

  const numpad = el(
    'div',
    { className: 'numpad', id: 'evoting-numpad', hidden: !showNumpad, 'aria-label': 'Papan angka layar sentuh' },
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
    { className: 'evoting-center-wrap' },
    el(
      'div',
      { className: 'kiosk-nisn-card' },
      el(
        'div',
        { className: 'row-wrap', style: { justifyContent: 'center', marginBottom: '0.85rem' } },
        el('span', { className: 'badge badge--brand' }, 'Mode E-Voting'),
        buildEvotingProgressPill(state),
      ),
      el('img', {
        src: './logo.png',
        alt: `Logo ${settings.schoolName || 'SMPN 1 Bandar Seikijang'}`,
        className: 'kiosk-logo-emblem',
        width: '76',
        height: '76',
      }),
      el('h1', null, 'Masukkan NISN Anda'),
      el(
        'p',
        { className: 'muted', style: { marginBottom: '0' } },
        `${settings.title || 'Pemilihan OSIS 2027'} · ${settings.schoolName || 'SMPN 1 Bandar Seikijang'}`,
      ),
      !settings.pollingOpen
        ? el(
            'div',
            { className: 'inline-alert inline-alert--warn', style: { marginTop: '1rem', textAlign: 'start' }, role: 'alert' },
            'Pemungutan suara sedang ditutup sementara oleh panitia.',
          )
        : null,
      el(
        'form',
        { className: 'kiosk-nisn-form', novalidate: true, onSubmit: handleLookup },
        el(
          'div',
          { className: 'field' },
          el('label', { for: 'evoting-nisn-field', className: 'visually-hidden' }, 'Nomor Induk Siswa Nasional (10 digit)'),
          el('span', { id: 'evoting-nisn-hint', className: 'hint' }, 'Ketik tepat 10 digit NISN. Setiap siswa hanya dapat memilih satu kali.'),
          input,
        ),
        counterEl,
        errBox,
        submitBtn,
        toggleNumpadBtn,
        numpad,
      ),
      mode === 'demo'
        ? el(
            'div',
            { className: 'inline-alert inline-alert--info small-text', style: { marginTop: '1rem', textAlign: 'start' } },
            el(
              'div',
              null,
              el('strong', null, 'NISN Contoh (Demo): '),
              'Belum memilih: ',
              el('code', null, '0091234510'),
              '–',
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

function buildBallotStage(state) {
  const { candidates, settings } = state;
  const showTagline = settings.showCandidateTagline !== false;
  const showManifesto = settings.showCandidateVisionMission !== false;

  const chooseCandidate = (cand) => {
    const accent = sanitizeHexColor(cand.accentColor, '#1d4ed8');
    const fallbackPhoto = getDefaultPhotoForNumber(cand.number, accent);
    openVoteConfirmDialog(cand, fallbackPhoto, async () => {
      await castVote(activeVoter.nisn, cand.id, 'evoting');
      activeVoter = null;
      transitionToThanks();
    });
  };

  return el(
    'div',
    { className: 'container' },
    el(
      'div',
      { className: 'kiosk-ballot-wrap', style: { marginInline: 'auto' } },
      el(
        'div',
        { className: 'voter-banner' },
        el(
          'div',
          null,
          el(
            'div',
            { className: 'row-wrap', style: { marginBottom: '0.2rem' } },
            el('span', { className: 'badge badge--brand' }, 'E-Voting'),
            el('span', { className: 'small-text muted' }, `Periode ${settings.period || '2027'}`),
          ),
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
          '← Ganti NISN',
        ),
      ),
      el(
        'p',
        { className: 'muted', style: { margin: '0', textAlign: 'center', fontWeight: '500' } },
        'Pilih salah satu dari 3 pasangan calon Ketua & Wakil Ketua OSIS di bawah ini.',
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
                width: '640',
                height: '420',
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
              showTagline && cand.tagline ? el('p', { className: 'cand-tagline' }, `“${cand.tagline}”`) : null,
              el(
                'div',
                { className: 'ballot-actions' },
                showManifesto
                  ? el(
                      'button',
                      {
                        type: 'button',
                        className: 'btn btn--ghost btn--sm btn--block',
                        onClick: () => openManifestoDialog(cand, { showTagline }),
                      },
                      'Lihat Visi & Misi ',
                      el('span', { className: 'visually-hidden' }, `Paslon ${num}`),
                    )
                  : null,
                el(
                  'button',
                  {
                    type: 'button',
                    className: 'btn-vote-choice',
                    onClick: () => chooseCandidate(cand),
                  },
                  `Pilih Paslon ${num}`,
                ),
              ),
            ),
          );
        }),
      ),
    ),
  );
}

function buildThanksStage(state) {
  const checkIcon = createSvgIcon([{ tag: 'path', d: 'M5 13l4.5 4.5L19 7' }], 42);
  const canSeeDashboard = Boolean(state.settings?.showLiveResult || state.settings?.showLiveProgress);

  return el(
    'div',
    { className: 'evoting-center-wrap' },
    el(
      'div',
      { className: 'kiosk-thanks-card', role: 'status', 'aria-live': 'polite' },
      el('div', { className: 'thanks-check' }, checkIcon),
      el('h1', null, 'Terima kasih telah memilih'),
      el(
        'p',
        { className: 'muted', style: { fontSize: '1rem', marginBottom: '0' } },
        `Suara Anda untuk ${state.settings.title || 'Pemilihan OSIS 2027'} telah tersimpan secara rahasia.`,
      ),
      el(
        'div',
        { className: 'countdown-track', 'aria-hidden': 'true' },
        el('div', { id: 'evoting-thanks-countdown-bar', className: 'countdown-fill' }),
      ),
      el(
        'p',
        { id: 'evoting-thanks-countdown-label', className: 'small-text muted tabular', style: { marginBottom: '1.15rem' } },
        `Siap untuk pemilih berikutnya dalam ${Math.round(THANK_YOU_DURATION_MS / 1000)} detik…`,
      ),
      el(
        'div',
        { className: 'row-wrap', style: { justifyContent: 'center' } },
        el(
          'button',
          {
            type: 'button',
            id: 'btn-evoting-next-voter',
            className: 'btn btn--dark btn--lg',
            onClick: transitionToNisn,
          },
          'Pemilih Berikutnya',
        ),
        canSeeDashboard
          ? el('a', { href: '#/dashboard', className: 'btn btn--secondary btn--lg' }, 'Lihat Live Dashboard')
          : null,
      ),
    ),
  );
}

export function renderEvotingView(container, state, force = false) {
  hostContainer = container;
  if (!state.ready || !state.settings) {
    container.replaceChildren(
      el('div', { className: 'container' }, el('div', { className: 'card muted' }, 'Menyiapkan E-Voting…')),
    );
    return;
  }

  const isEvoting = state.settings.votingMode === 'evoting';
  if (!isEvoting) {
    clearThanksTimers();
    step = 'nisn';
    activeVoter = null;
  }

  const candSig = step === 'ballot' ? state.candidates.map((c) => `${c.id}:${c.ketuaName}:${c.wakilName}`).join('|') : '';
  const progressSig =
    step === 'nisn' && state.settings.showLiveProgress && state.progress
      ? `${state.progress.votedCount}/${state.progress.totalVoters}`
      : '';

  const renderKey = JSON.stringify({
    isEvoting,
    step,
    nisn: activeVoter?.nisn || '',
    open: Boolean(state.settings.pollingOpen),
    title: state.settings.title,
    school: state.settings.schoolName,
    period: state.settings.period,
    showTagline: state.settings.showCandidateTagline !== false,
    showManifesto: state.settings.showCandidateVisionMission !== false,
    hasUser: Boolean(state.user),
    mode: state.mode,
    candSig,
    // Jangan re-render form NISN saat siswa sedang mengetik jika hanya angka progress berubah
    progressSig: document.activeElement?.id === 'evoting-nisn-field' ? 'typing' : progressSig,
  });

  if (!force && renderKey === lastRenderKey) {
    return;
  }
  lastRenderKey = renderKey;

  if (!isEvoting) {
    container.replaceChildren(buildInactiveCard(state));
    return;
  }

  if (step === 'ballot' && activeVoter) {
    container.replaceChildren(buildBallotStage(state));
  } else if (step === 'thanks') {
    container.replaceChildren(buildThanksStage(state));
    requestAnimationFrame(() => document.getElementById('btn-evoting-next-voter')?.focus());
  } else {
    container.replaceChildren(buildNisnStage(state));
    requestAnimationFrame(() => document.getElementById('evoting-nisn-field')?.focus());
  }
}

export function resetEvotingRenderCache() {
  clearThanksTimers();
  lastRenderKey = '';
}
