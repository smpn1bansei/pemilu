/**
 * Halaman Admin Panitia:
 * - Login email/password (Firebase Auth atau akun demo lokal)
 * - Tab Pengaturan: switch Live Result, switch Live Progress, switch Polling, metadata, PIN bilik, rekap privat admin, reset suara
 * - Tab Data Siswa & Excel: import .xlsx/.xls/.csv (dengan preview & pemecahan batch 400), template Excel, export 3-sheet Excel, CRUD manual, tabel responsif terpaginasi
 * - Tab Kandidat: ubah profil & unggah foto terkompresi untuk 3 paslon
 * - Tab Cetak Kartu: filter semua/per kelas/belum memilih/pilih manual, pratinjau langsung, cetak A4 (2×5 atau 2×4)
 * - Tab Setup Firebase: status koneksi, langkah setup ringkas, salin firestore.rules
 */

import {
  deleteAllVoters,
  deleteVoter,
  getState,
  importVoters,
  recalculateCounters,
  resetAllVotes,
  seedSampleVoters,
  sendPasswordReset,
  signIn,
  signOut,
  updateCandidate,
  updateSettings,
  upsertVoter,
} from '../store.js';
import {
  DEMO_ADMIN_EMAIL,
  DEMO_ADMIN_PASS,
  FIRESTORE_RULES_SNIPPET,
  getDefaultPhotoForNumber,
} from '../data/defaults.js';
import {
  compressImageFile,
  confirmDialog,
  el,
  formatNumber,
  formatPercent,
  formatTimeShort,
  isValidNisn,
  polyfillState,
  sanitizeDigits,
  sanitizeHexColor,
  sanitizeImageUrl,
  showToast,
} from '../utils/dom.js';
import {
  downloadVoterTemplate,
  exportElectionReport,
  parseVoterSpreadsheet,
  validateParsedVoters,
} from '../utils/excel.js';
import { buildVoterCardElement, printVoterCards } from '../utils/print.js';

const TABS = [
  { id: 'settings', label: 'Pengaturan' },
  { id: 'voters', label: 'Data Siswa & Excel' },
  { id: 'candidates', label: 'Kandidat (3)' },
  { id: 'cards', label: 'Cetak Kartu' },
  { id: 'setup', label: 'Setup Firebase' },
];

let mountedMode = null; // null | 'login' | 'panel'
let activeTab = 'settings';
let revealAdminTally = true;
let searchQuery = '';
let classFilter = 'ALL';
let statusFilter = 'ALL';
let pageSize = 25;
let currentPage = 1;

let cardScope = 'all'; // 'all' | 'class' | 'unvoted' | 'manual'
let selectedClasses = new Set();
let selectedNisns = new Set();
let cardManualSearch = '';
let cardsPerPage = 10;

let pendingImportRaw = [];
let padShortNisn = false;
let candDraftPhoto = '';
let dialogsWired = false;
let refs = {};

function getSortedClasses(voters) {
  return [...new Set(voters.map((v) => v.className || 'Umum'))].sort((a, b) =>
    a.localeCompare(b, 'id', { numeric: true }),
  );
}

function getSortedVoters(voters) {
  return voters.toSorted((a, b) => {
    const cls = (a.className || '').localeCompare(b.className || '', 'id', { numeric: true });
    return cls !== 0 ? cls : (a.name || '').localeCompare(b.name || '', 'id');
  });
}

/* ==========================================================================
   Modal Dialog Controllers (Voter, Candidate, Excel Import)
   ========================================================================== */

function openVoterDialog(voter = null) {
  const dialog = document.getElementById('dialog-voter');
  const title = document.getElementById('dialog-voter-title');
  const form = document.getElementById('form-voter');
  const orig = document.getElementById('voter-original-nisn');
  const nisnInput = document.getElementById('voter-nisn-input');
  const nameInput = document.getElementById('voter-name-input');
  const classInput = document.getElementById('voter-class-input');
  const errBox = document.getElementById('voter-form-server-error');

  form.reset();
  errBox.hidden = true;
  if (voter) {
    title.textContent = 'Edit Data Pemilih';
    orig.value = voter.nisn;
    nisnInput.value = voter.nisn;
    nameInput.value = voter.name;
    classInput.value = voter.className;
  } else {
    title.textContent = 'Tambah Pemilih Baru';
    orig.value = '';
  }

  dialog.returnValue = '';
  dialog.showModal();
  requestAnimationFrame(() => nisnInput.focus());
}

function openCandidateDialog(candidate) {
  const dialog = document.getElementById('dialog-candidate');
  const title = document.getElementById('dialog-candidate-title');
  const form = document.getElementById('form-candidate');
  const errBox = document.getElementById('cand-form-server-error');
  const preview = document.getElementById('cand-photo-preview');
  const urlInput = document.getElementById('cand-photo-url');
  const fileInput = document.getElementById('cand-photo-file');
  const accent = sanitizeHexColor(candidate.accentColor, '#1d4ed8');
  const photo = sanitizeImageUrl(candidate.photoUrl, getDefaultPhotoForNumber(candidate.number, accent));

  form.reset();
  errBox.hidden = true;
  fileInput.value = '';
  title.textContent = `Edit Pasangan Calon ${String(candidate.number).padStart(2, '0')}`;
  document.getElementById('cand-id-input').value = candidate.id;
  document.getElementById('cand-ketua-name').value = candidate.ketuaName || '';
  document.getElementById('cand-ketua-class').value = candidate.ketuaClass || '';
  document.getElementById('cand-wakil-name').value = candidate.wakilName || '';
  document.getElementById('cand-wakil-class').value = candidate.wakilClass || '';
  document.getElementById('cand-tagline').value = candidate.tagline || '';
  document.getElementById('cand-accent').value = accent;
  document.getElementById('cand-vision').value = candidate.vision || '';
  document.getElementById('cand-missions').value = (candidate.missions || []).join('\n');

  candDraftPhoto = photo;
  preview.src = photo;
  urlInput.value = /^https?:\/\//i.test(photo) ? photo : '';
  dialog.dataset.candNumber = String(candidate.number);
  dialog.returnValue = '';
  dialog.showModal();
}

function renderImportPreviewDialog() {
  const body = document.getElementById('dialog-import-body');
  const confirmBtn = document.getElementById('btn-import-confirm');
  const existingMap = new Map(getState().voters.map((v) => [v.nisn, v]));
  const result = validateParsedVoters(pendingImportRaw, existingMap, { padShortNisn });

  confirmBtn.disabled = result.allValid.length === 0;
  confirmBtn.textContent = `Import ${formatNumber(result.allValid.length)} Data Valid`;

  const previewRows = result.allValid.slice(0, 8);
  const padCheckbox = el('input', {
    type: 'checkbox',
    id: 'chk-pad-nisn',
    checked: padShortNisn,
    onChange: () => {
      padShortNisn = padCheckbox.checked;
      renderImportPreviewDialog();
    },
  });

  body.replaceChildren(
    el(
      'div',
      { className: 'import-summary-grid' },
      el('div', { className: 'import-stat' }, el('strong', { className: 'tabular' }, formatNumber(result.validNew.length)), el('span', null, 'Siswa Baru')),
      el('div', { className: 'import-stat' }, el('strong', { className: 'tabular' }, formatNumber(result.validUpdate.length)), el('span', null, 'Perbarui Data')),
      el('div', { className: 'import-stat' }, el('strong', { className: 'tabular' }, formatNumber(result.errors.length)), el('span', null, 'Baris Dilewati')),
    ),
    el(
      'div',
      { className: 'inline-alert inline-alert--info small-text' },
      'Status “Sudah Memilih” siswa yang sudah terdaftar tetap dipertahankan agar tidak dapat memilih dua kali.',
    ),
    result.padCandidateCount > 0
      ? el(
          'label',
          { className: 'row-wrap small-text', style: { cursor: 'pointer', padding: '0.55rem 0.75rem', borderRadius: '8px', background: 'var(--warn-soft)', border: '1px solid var(--warn-border)' } },
          padCheckbox,
          el(
            'span',
            null,
            `Ditemukan ${formatNumber(result.padCandidateCount)} baris NISN berisi 8–9 digit (kemungkinan angka 0 di depan terpotong Excel). Lengkapi angka 0 di depan hingga 10 digit secara otomatis.`,
          ),
        )
      : null,
    previewRows.length > 0
      ? el(
          'div',
          { className: 'stack-sm' },
          el('strong', { className: 'small-text' }, `Contoh ${previewRows.length} data pertama yang akan diimport:`),
          el(
            'div',
            { className: 'table-wrapper', style: { maxBlockSize: '210px' } },
            el(
              'table',
              { className: 'data-table' },
              el(
                'thead',
                null,
                el('tr', null, el('th', null, 'NISN'), el('th', null, 'Nama Lengkap'), el('th', null, 'Kelas'), el('th', null, 'Keterangan')),
              ),
              el(
                'tbody',
                null,
                ...previewRows.map((r) =>
                  el(
                    'tr',
                    null,
                    el('th', { scope: 'row' }, r.nisn),
                    el('td', null, r.name),
                    el('td', null, r.className),
                    el('td', null, existingMap.has(r.nisn) ? 'Perbarui' : 'Baru'),
                  ),
                ),
              ),
            ),
          ),
        )
      : null,
    result.errors.length > 0
      ? el(
          'div',
          { className: 'stack-sm' },
          el('strong', { className: 'small-text', style: { color: 'var(--danger)' } }, `Catatan baris tidak valid (${formatNumber(result.errors.length)}):`),
          el(
            'ul',
            { className: 'import-error-list' },
            ...result.errors.slice(0, 60).map((msg) => el('li', null, msg)),
            result.errors.length > 60
              ? el('li', null, `…dan ${formatNumber(result.errors.length - 60)} baris lainnya.`)
              : null,
          ),
        )
      : null,
  );
}

export function initAdminView() {
  if (dialogsWired) return;
  dialogsWired = true;

  // Dialog Tambah / Edit Siswa
  const voterDialog = document.getElementById('dialog-voter');
  const voterForm = document.getElementById('form-voter');
  const voterNisn = document.getElementById('voter-nisn-input');
  const voterName = document.getElementById('voter-name-input');
  const voterClass = document.getElementById('voter-class-input');
  const voterOrig = document.getElementById('voter-original-nisn');
  const voterErr = document.getElementById('voter-form-server-error');
  const voterSave = document.getElementById('btn-voter-save');

  voterNisn.addEventListener('input', () => {
    voterNisn.value = sanitizeDigits(voterNisn.value, 10);
    voterErr.hidden = true;
  });

  document.getElementById('btn-voter-cancel').addEventListener('click', () => voterDialog.close('cancel'));
  voterDialog.addEventListener('close', () => { voterDialog.returnValue = ''; });

  voterForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    voterErr.hidden = true;
    voterNisn.value = sanitizeDigits(voterNisn.value, 10);
    if (!voterForm.checkValidity() || !isValidNisn(voterNisn.value)) {
      voterForm.querySelector(':invalid')?.focus();
      return;
    }
    voterSave.disabled = true;
    voterSave.textContent = 'Menyimpan…';
    try {
      const isEdit = Boolean(voterOrig.value);
      await upsertVoter({
        originalNisn: voterOrig.value,
        nisn: voterNisn.value,
        name: voterName.value,
        className: voterClass.value,
      });
      voterDialog.close('saved');
      showToast(isEdit ? 'Data pemilih berhasil diperbarui.' : 'Pemilih baru berhasil ditambahkan.', { variant: 'success' });
    } catch (err) {
      voterErr.textContent = err.message;
      voterErr.hidden = false;
    } finally {
      voterSave.disabled = false;
      voterSave.textContent = 'Simpan Data';
    }
  });

  // Dialog Edit Kandidat
  const candDialog = document.getElementById('dialog-candidate');
  const candForm = document.getElementById('form-candidate');
  const candFile = document.getElementById('cand-photo-file');
  const candUrl = document.getElementById('cand-photo-url');
  const candPreview = document.getElementById('cand-photo-preview');
  const candAccent = document.getElementById('cand-accent');
  const candErr = document.getElementById('cand-form-server-error');
  const candSave = document.getElementById('btn-cand-save');

  candFile.addEventListener('change', async () => {
    const file = candFile.files?.[0];
    if (!file) return;
    candErr.hidden = true;
    try {
      candDraftPhoto = await compressImageFile(file);
      candPreview.src = candDraftPhoto;
      candUrl.value = '';
    } catch (err) {
      candErr.textContent = err.message;
      candErr.hidden = false;
    }
  });

  candUrl.addEventListener('input', () => {
    const val = candUrl.value.trim();
    if (/^https?:\/\//i.test(val)) {
      candDraftPhoto = val;
      candPreview.src = val;
    }
  });

  document.getElementById('btn-cand-photo-reset').addEventListener('click', () => {
    const num = Number(candDialog.dataset.candNumber) || 1;
    candDraftPhoto = getDefaultPhotoForNumber(num, sanitizeHexColor(candAccent.value));
    candPreview.src = candDraftPhoto;
    candUrl.value = '';
    candFile.value = '';
  });

  document.getElementById('btn-cand-cancel').addEventListener('click', () => candDialog.close('cancel'));
  candDialog.addEventListener('close', () => { candDialog.returnValue = ''; });

  candForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    candErr.hidden = true;
    if (!candForm.checkValidity()) {
      candForm.querySelector(':invalid')?.focus();
      return;
    }
    const missions = document
      .getElementById('cand-missions')
      .value.split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (!missions.length) {
      candErr.textContent = 'Masukkan minimal satu poin misi.';
      candErr.hidden = false;
      return;
    }
    const id = document.getElementById('cand-id-input').value;
    const num = Number(candDialog.dataset.candNumber) || 1;
    const accent = sanitizeHexColor(candAccent.value, '#1d4ed8');
    const finalPhoto = sanitizeImageUrl(candDraftPhoto, getDefaultPhotoForNumber(num, accent));

    candSave.disabled = true;
    candSave.textContent = 'Menyimpan…';
    try {
      await updateCandidate(id, {
        ketuaName: document.getElementById('cand-ketua-name').value.trim(),
        ketuaClass: document.getElementById('cand-ketua-class').value.trim(),
        wakilName: document.getElementById('cand-wakil-name').value.trim(),
        wakilClass: document.getElementById('cand-wakil-class').value.trim(),
        tagline: document.getElementById('cand-tagline').value.trim(),
        accentColor: accent,
        photoUrl: finalPhoto,
        vision: document.getElementById('cand-vision').value.trim(),
        missions,
      });
      candDialog.close('saved');
      showToast(`Data Paslon ${String(num).padStart(2, '0')} berhasil disimpan.`, { variant: 'success' });
    } catch (err) {
      candErr.textContent = err.message;
      candErr.hidden = false;
    } finally {
      candSave.disabled = false;
      candSave.textContent = 'Simpan Kandidat';
    }
  });

  // Dialog Pratinjau Import Excel
  const importDialog = document.getElementById('dialog-import');
  const importCancel = document.getElementById('btn-import-cancel');
  const importConfirm = document.getElementById('btn-import-confirm');
  const importProgress = document.getElementById('dialog-import-progress');
  const importBar = document.getElementById('dialog-import-bar');
  const importStatus = document.getElementById('dialog-import-status');
  let importing = false;

  importCancel.addEventListener('click', () => {
    if (!importing) importDialog.close('cancel');
  });

  importDialog.addEventListener('cancel', (e) => {
    if (importing) e.preventDefault();
  });

  importDialog.addEventListener('close', () => {
    importDialog.returnValue = '';
    pendingImportRaw = [];
    padShortNisn = false;
    importProgress.hidden = true;
  });

  importConfirm.addEventListener('click', async () => {
    if (importing) return;
    const existingMap = new Map(getState().voters.map((v) => [v.nisn, v]));
    const { allValid } = validateParsedVoters(pendingImportRaw, existingMap, { padShortNisn });
    if (!allValid.length) return;

    importing = true;
    importCancel.disabled = true;
    importConfirm.disabled = true;
    importProgress.hidden = false;
    importBar.style.inlineSize = '5%';
    importStatus.textContent = `Menyimpan 0 / ${formatNumber(allValid.length)} siswa…`;

    try {
      await importVoters(allValid, (done, total) => {
        const pct = total > 0 ? Math.round((done / total) * 100) : 100;
        importBar.style.inlineSize = `${pct}%`;
        importStatus.textContent = `Menyimpan ${formatNumber(done)} / ${formatNumber(total)} siswa (${pct}%)…`;
      });
      importing = false;
      importCancel.disabled = false;
      importDialog.close('imported');
      showToast(`Berhasil mengimport ${formatNumber(allValid.length)} data pemilih.`, { variant: 'success' });
    } catch (err) {
      importing = false;
      importCancel.disabled = false;
      importConfirm.disabled = false;
      importStatus.textContent = `Gagal: ${err.message}`;
    }
  });
}

/* ==========================================================================
   Login View (Unauthenticated Admin)
   ========================================================================== */

function buildAdminLogin(state) {
  const errBox = el('div', { className: 'inline-alert inline-alert--error', hidden: true, role: 'alert' });
  const infoBox = el('div', { className: 'inline-alert inline-alert--success', hidden: true, role: 'status' });

  const emailInput = el('input', {
    type: 'email',
    id: 'admin-email',
    name: 'email',
    autocomplete: 'username',
    spellcheck: 'false',
    enterkeyhint: 'next',
    required: true,
    'aria-describedby': 'admin-email-hint',
    'data-error': 'admin-email-error',
  });

  const passInput = el('input', {
    type: 'password',
    id: 'admin-password',
    name: 'password',
    autocomplete: 'current-password',
    enterkeyhint: 'done',
    required: true,
    'data-error': 'admin-password-error',
  });

  const toggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'password-toggle',
      'aria-pressed': 'false',
      onClick: () => {
        const reveal = passInput.type === 'password';
        passInput.type = reveal ? 'text' : 'password';
        toggleBtn.textContent = reveal ? 'Sembunyikan' : 'Tampilkan';
        toggleBtn.setAttribute('aria-pressed', String(reveal));
      },
    },
    'Tampilkan',
  );

  const submitBtn = el('button', { type: 'submit', className: 'btn btn--primary btn--lg btn--block' }, 'Masuk Admin');

  const form = el(
    'form',
    {
      className: 'stack-md',
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        errBox.hidden = true;
        infoBox.hidden = true;
        if (!form.checkValidity()) {
          form.querySelector(':invalid')?.focus();
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = 'Memeriksa akun…';
        try {
          await signIn(emailInput.value, passInput.value);
          showToast('Berhasil masuk ke panel Admin.', { variant: 'success' });
        } catch (err) {
          errBox.textContent = err.message;
          errBox.hidden = false;
          submitBtn.disabled = false;
          submitBtn.textContent = 'Masuk Admin';
        }
      },
    },
    el(
      'div',
      { className: 'field' },
      el('label', { for: 'admin-email' }, 'Email Admin'),
      el('span', { id: 'admin-email-hint', className: 'hint' }, 'Contoh: panitia@sekolah.sch.id'),
      emailInput,
      el('div', { id: 'admin-email-error', className: 'error-msg' }, el('span', { role: 'img', 'aria-label': 'Galat' }, '⚠'), ' Masukkan alamat email yang valid.'),
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { for: 'admin-password' }, 'Kata Sandi'),
      el('div', { className: 'password-wrap' }, passInput, toggleBtn),
      el('div', { id: 'admin-password-error', className: 'error-msg' }, el('span', { role: 'img', 'aria-label': 'Galat' }, '⚠'), ' Kata sandi wajib diisi.'),
    ),
    errBox,
    infoBox,
    submitBtn,
    state.mode === 'firebase'
      ? el(
          'button',
          {
            type: 'button',
            className: 'btn btn--ghost btn--sm',
            style: { alignSelf: 'center' },
            onClick: async () => {
              errBox.hidden = true;
              infoBox.hidden = true;
              try {
                await sendPasswordReset(emailInput.value);
                infoBox.textContent = 'Tautan atur ulang kata sandi telah dikirim ke email Anda.';
                infoBox.hidden = false;
              } catch (err) {
                errBox.textContent = err.message;
                errBox.hidden = false;
              }
            },
          },
          'Lupa kata sandi?',
        )
      : null,
  );

  return el(
    'div',
    { className: 'container' },
    el(
      'div',
      { className: 'card login-card stack-md' },
      el(
        'div',
        null,
        el('span', { className: 'badge badge--brand' }, 'Akses Panitia'),
        el('h1', { style: { fontSize: '1.55rem', margin: '0.55rem 0 0.25rem' } }, 'Masuk Panel Admin'),
        el('p', { className: 'muted small-text', style: { margin: '0' } }, 'Kelola tampilan live result, live progress, import/export Excel DPT, kandidat, dan cetak kartu pemilih.'),
      ),
      state.mode === 'demo'
        ? el(
            'div',
            { className: 'inline-alert inline-alert--info small-text' },
            el(
              'div',
              null,
              el('strong', null, 'Akun Demo Lokal:'),
              el('br'),
              'Email: ',
              el('code', null, DEMO_ADMIN_EMAIL),
              el('br'),
              'Sandi: ',
              el('code', null, DEMO_ADMIN_PASS),
            ),
          )
        : null,
      form,
    ),
  );
}

/* ==========================================================================
   Authenticated Admin Panel Shell (Mounted Once per Session)
   ========================================================================== */

function selectTab(tabId, { focusTab = false } = {}) {
  activeTab = tabId;
  for (const t of TABS) {
    const btn = refs.tabButtons[t.id];
    const panel = refs.tabPanels[t.id];
    const selected = t.id === tabId;
    btn.setAttribute('aria-selected', String(selected));
    btn.toggleAttribute('focusgroupstart', selected);
    if (!polyfillState.focusgroupReady) {
      btn.tabIndex = selected ? 0 : -1;
    }
    if (selected) {
      panel.removeAttribute('hidden');
      try {
        btn.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest' });
      } catch {
        btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      if (focusTab) btn.focus();
    } else {
      panel.hidden = 'until-found';
    }
  }
}

function wireTablistEnhancements(tablist) {
  // Fallback keyboard arrow navigation hanya ketika native focusgroup/polyfill belum aktif
  tablist.addEventListener('keydown', (e) => {
    if (polyfillState.focusgroupReady) return;
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const idx = TABS.findIndex((t) => t.id === activeTab);
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;
    e.preventDefault();
    selectTab(TABS[nextIdx].id, { focusTab: true });
  });

  // Fallback fade indicator untuk browser tanpa scroll-driven animation-timeline
  if (!CSS.supports('animation-timeline', 'scroll()') && 'IntersectionObserver' in window) {
    const first = tablist.firstElementChild;
    const last = tablist.lastElementChild;
    if (first && last) {
      const obs = new IntersectionObserver(
        (entries) => {
          for (const { target, intersectionRatio } of entries) {
            tablist.classList.toggle(target === first ? 'more-start' : 'more-end', intersectionRatio < 1);
          }
        },
        { root: tablist, threshold: 1, rootMargin: '1px' },
      );
      obs.observe(first);
      obs.observe(last);
    }
  }
}

function buildAdminShell(state) {
  refs = { tabButtons: {}, tabPanels: {} };

  // Header stats summary
  refs.headerMeta = el('p', { className: 'muted small-text tabular', style: { margin: '0' } });

  // --- TAB 1: PENGATURAN ---
  const makeSwitch = (id, title, desc, fieldName) => {
    const input = el('input', {
      type: 'checkbox',
      id,
      switch: true,
      onChange: async () => {
        const nextVal = input.checked;
        input.disabled = true;
        try {
          await updateSettings({ [fieldName]: nextVal });
          showToast(`${title}: ${nextVal ? 'Aktif' : 'Nonaktif'}.`, { variant: 'success' });
        } catch (err) {
          input.checked = !nextVal;
          showToast(err.message, { variant: 'error' });
        } finally {
          input.disabled = false;
        }
      },
    });
    refs[`sw_${fieldName}`] = input;
    return el(
      'div',
      { className: 'switch-row' },
      el('label', { className: 'switch-row-copy', for: id }, el('strong', null, title), el('span', null, desc)),
      input,
    );
  };

  const applyVotingModeSwitch = async (targetMode) => {
    const swBilik = refs.sw_mode_bilik;
    const swEvoting = refs.sw_mode_evoting;
    swBilik.disabled = true;
    swEvoting.disabled = true;
    try {
      await updateSettings({ votingMode: targetMode });
      showToast(
        targetMode === 'evoting'
          ? 'Mode E-Voting diaktifkan (Mode Bilik Suara otomatis dinonaktifkan).'
          : 'Mode Bilik Suara diaktifkan (Mode E-Voting otomatis dinonaktifkan).',
        { variant: 'success' },
      );
    } catch (err) {
      const prevMode = getState().settings?.votingMode === 'evoting' ? 'evoting' : 'bilik';
      swBilik.checked = prevMode === 'bilik';
      swEvoting.checked = prevMode === 'evoting';
      showToast(err.message, { variant: 'error' });
    } finally {
      swBilik.disabled = false;
      swEvoting.disabled = false;
    }
  };

  refs.activeModeBadge = el('span', { className: 'badge badge--brand' }, 'Mode Aktif: Bilik Suara');

  refs.sw_mode_evoting = el('input', {
    type: 'checkbox',
    id: 'sw-mode-evoting',
    switch: true,
    onChange: () => {
      const nextMode = refs.sw_mode_evoting.checked ? 'evoting' : 'bilik';
      refs.sw_mode_bilik.checked = nextMode === 'bilik';
      applyVotingModeSwitch(nextMode);
    },
  });

  refs.sw_mode_bilik = el('input', {
    type: 'checkbox',
    id: 'sw-mode-bilik',
    switch: true,
    onChange: () => {
      const nextMode = refs.sw_mode_bilik.checked ? 'bilik' : 'evoting';
      refs.sw_mode_evoting.checked = nextMode === 'evoting';
      applyVotingModeSwitch(nextMode);
    },
  });

  refs.metaTitle = el('input', { type: 'text', id: 'set-title', required: true, maxlength: '120', 'data-error': 'set-title-err' });
  refs.metaSchool = el('input', { type: 'text', id: 'set-school', required: true, maxlength: '100', 'data-error': 'set-school-err' });
  refs.metaPeriod = el('input', { type: 'text', id: 'set-period', required: true, maxlength: '20', 'data-error': 'set-period-err' });
  refs.metaPin = el('input', {
    type: 'password',
    id: 'set-pin',
    inputmode: 'numeric',
    autocomplete: 'new-password',
    minlength: '4',
    maxlength: '8',
    pattern: '[0-9]{4,8}',
    placeholder: 'Kosongkan jika tidak diubah',
    'aria-describedby': 'set-pin-hint',
    'data-error': 'set-pin-err',
    onInput: () => {
      refs.metaPin.value = sanitizeDigits(refs.metaPin.value, 8);
    },
  });
  const saveMetaBtn = el('button', { type: 'submit', className: 'btn btn--primary' }, 'Simpan Pengaturan');

  const metaForm = el(
    'form',
    {
      className: 'stack-md',
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        if (!metaForm.checkValidity()) {
          metaForm.querySelector(':invalid')?.focus();
          return;
        }
        saveMetaBtn.disabled = true;
        saveMetaBtn.textContent = 'Menyimpan…';
        try {
          await updateSettings(
            {
              title: refs.metaTitle.value.trim(),
              schoolName: refs.metaSchool.value.trim(),
              period: refs.metaPeriod.value.trim(),
            },
            refs.metaPin.value,
          );
          const pinChanged = refs.metaPin.value.length > 0;
          refs.metaPin.value = '';
          showToast(pinChanged ? 'Pengaturan dan PIN bilik diperbarui.' : 'Pengaturan pemilihan disimpan.', {
            variant: 'success',
          });
        } catch (err) {
          showToast(err.message, { variant: 'error' });
        } finally {
          saveMetaBtn.disabled = false;
          saveMetaBtn.textContent = 'Simpan Pengaturan';
        }
      },
    },
    el(
      'div',
      { className: 'field' },
      el('label', { for: 'set-title' }, 'Judul Pemilihan'),
      refs.metaTitle,
      el('div', { id: 'set-title-err', className: 'error-msg' }, '⚠ Judul wajib diisi.'),
    ),
    el(
      'div',
      { className: 'form-grid-2' },
      el(
        'div',
        { className: 'field' },
        el('label', { for: 'set-school' }, 'Nama Sekolah'),
        refs.metaSchool,
        el('div', { id: 'set-school-err', className: 'error-msg' }, '⚠ Nama sekolah wajib diisi.'),
      ),
      el(
        'div',
        { className: 'field' },
        el('label', { for: 'set-period' }, 'Periode'),
        refs.metaPeriod,
        el('div', { id: 'set-period-err', className: 'error-msg' }, '⚠ Periode wajib diisi.'),
      ),
    ),
    el(
      'div',
      { className: 'field' },
      el('label', { for: 'set-pin' }, 'Ganti PIN Keluar Mode Bilik'),
      el('span', { id: 'set-pin-hint', className: 'hint' }, '4–8 digit angka. Disimpan terenkripsi (SHA-256).'),
      refs.metaPin,
      el('div', { id: 'set-pin-err', className: 'error-msg' }, '⚠ PIN harus berisi 4 hingga 8 digit angka.'),
    ),
    el('div', { className: 'row-wrap' }, saveMetaBtn),
  );

  refs.miniTallyList = el('div', { className: 'mini-tally-list' });
  refs.toggleTallyBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn--secondary btn--sm',
      onClick: () => {
        revealAdminTally = !revealAdminTally;
        refs.toggleTallyBtn.textContent = revealAdminTally ? 'Sembunyikan Angka' : 'Tampilkan Angka';
        updateAdminTally(getState());
      },
    },
    'Sembunyikan Angka',
  );

  const settingsInner = el(
    'div',
    { className: 'tab-panel-inner' },
    el(
      'div',
      { className: 'admin-grid-2' },
      el(
        'div',
        { className: 'card stack-md' },
        el(
          'div',
          { className: 'row-between' },
          el('h2', { className: 'section-title' }, 'Mode Pemilihan & Tampilan Utama'),
          refs.activeModeBadge,
        ),
        el(
          'div',
          { className: 'mode-pair-box stack-sm' },
          el(
            'div',
            { className: 'switch-row' },
            el(
              'label',
              { className: 'switch-row-copy', for: 'sw-mode-evoting' },
              el('strong', null, 'Aktifkan Mode E-Voting'),
              el('span', null, 'Tanpa layar penuh & tanpa PIN pengawas. Siswa ketik 10 digit NISN lalu langsung memilih (otomatis menonaktifkan Mode Bilik Suara).'),
            ),
            refs.sw_mode_evoting,
          ),
          el(
            'div',
            { className: 'switch-row' },
            el(
              'label',
              { className: 'switch-row-copy', for: 'sw-mode-bilik' },
              el('strong', null, 'Aktifkan Mode Bilik Suara (Full Screen + PIN)'),
              el('span', null, 'Mode bilik suara terkunci layar penuh dengan PIN petugas (otomatis menonaktifkan Mode E-Voting).'),
            ),
            refs.sw_mode_bilik,
          ),
        ),
        makeSwitch(
          'sw-polling-open',
          'Buka Pemungutan Suara',
          'Saklar utama: nonaktifkan untuk menjeda atau menutup pemilihan di seluruh perangkat.',
          'pollingOpen',
        ),
        makeSwitch(
          'sw-live-result',
          'Tampilkan Live Result',
          'Memunculkan atau menyembunyikan perolehan suara 3 kandidat di halaman utama.',
          'showLiveResult',
        ),
        makeSwitch(
          'sw-live-progress',
          'Aktifkan Live Progress',
          'Menampilkan atau menyembunyikan total DPT, jumlah sudah memilih, dan bilah partisipasi.',
          'showLiveProgress',
        ),
      ),
      el(
        'div',
        { className: 'card stack-md' },
        el(
          'div',
          { className: 'row-between' },
          el('h2', { className: 'section-title' }, 'Pantauan Suara Khusus Admin'),
          refs.toggleTallyBtn,
        ),
        el('p', { className: 'small-text muted', style: { margin: '0' } }, 'Tetap tersedia bagi panitia walaupun Live Result halaman utama sedang dimatikan.'),
        refs.miniTallyList,
      ),
    ),
    el(
      'div',
      { className: 'admin-grid-2' },
      el(
        'div',
        { className: 'card stack-md' },
        el('h2', { className: 'section-title' }, 'Identitas Pemilihan & PIN Bilik'),
        metaForm,
      ),
      el(
        'div',
        { className: 'card danger-zone stack-md' },
        el('h2', { className: 'section-title' }, 'Pemeliharaan & Uji Coba'),
        el('p', { className: 'small-text muted', style: { margin: '0' } }, 'Gunakan Reset Semua Suara setelah simulasi agar seluruh siswa kembali berstatus Belum Memilih dan perolehan suara mulai dari 0.'),
        el(
          'div',
          { className: 'row-wrap' },
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn--secondary',
              onClick: async () => {
                try {
                  const res = await recalculateCounters();
                  showToast(`Counter disinkronkan: ${formatNumber(res.votedCount)} / ${formatNumber(res.totalVoters)} memilih.`, { variant: 'success' });
                } catch (err) {
                  showToast(err.message, { variant: 'error' });
                }
              },
            },
            'Sinkronkan Ulang Counter',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn--danger-outline',
              onClick: async () => {
                const ok = await confirmDialog({
                  title: 'Reset Semua Suara?',
                  message: 'Seluruh perolehan suara kandidat akan dikembalikan ke 0 dan status seluruh siswa menjadi Belum Memilih. Data nama & NISN tidak dihapus.',
                  confirmLabel: 'Ya, Reset Semua Suara',
                  requirePhrase: 'RESET SUARA',
                });
                if (!ok) return;
                try {
                  await resetAllVotes();
                  showToast('Seluruh suara telah diatur ulang menjadi 0.', { variant: 'success' });
                } catch (err) {
                  showToast(err.message, { variant: 'error' });
                }
              },
            },
            'Reset Semua Suara',
          ),
        ),
      ),
    ),
  );

  // --- TAB 2: DATA SISWA & EXCEL ---
  const fileInput = el('input', {
    type: 'file',
    accept: '.xlsx,.xls,.csv,text/csv',
    hidden: true,
    onChange: async () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      try {
        pendingImportRaw = await parseVoterSpreadsheet(file);
        padShortNisn = false;
        renderImportPreviewDialog();
        const dialog = document.getElementById('dialog-import');
        dialog.returnValue = '';
        dialog.showModal();
      } catch (err) {
        showToast(err.message, { variant: 'error', duration: 6000 });
      }
    },
  });

  refs.voterSearch = el('input', {
    type: 'search',
    placeholder: 'Cari NISN, nama lengkap, atau kelas…',
    'aria-label': 'Cari data siswa',
    value: searchQuery,
    onInput: () => {
      searchQuery = refs.voterSearch.value;
      currentPage = 1;
      updateVotersTable(getState());
    },
  });

  refs.classFilter = el('select', {
    'aria-label': 'Filter berdasarkan kelas',
    onChange: () => {
      classFilter = refs.classFilter.value;
      currentPage = 1;
      updateVotersTable(getState());
    },
  });

  refs.statusFilter = el(
    'select',
    {
      'aria-label': 'Filter berdasarkan status memilih',
      value: statusFilter,
      onChange: () => {
        statusFilter = refs.statusFilter.value;
        currentPage = 1;
        updateVotersTable(getState());
      },
    },
    el('option', { value: 'ALL' }, 'Semua Status'),
    el('option', { value: 'VOTED' }, 'Sudah Memilih'),
    el('option', { value: 'PENDING' }, 'Belum Memilih'),
  );

  refs.pageSizeSelect = el(
    'select',
    {
      'aria-label': 'Jumlah baris per halaman',
      value: String(pageSize),
      onChange: () => {
        pageSize = Number(refs.pageSizeSelect.value) || 25;
        currentPage = 1;
        updateVotersTable(getState());
      },
    },
    el('option', { value: '25' }, '25 / hal'),
    el('option', { value: '50' }, '50 / hal'),
    el('option', { value: '100' }, '100 / hal'),
  );

  refs.votersCaption = el('caption', { id: 'voters-table-caption' }, 'Memuat data pemilih…');
  refs.votersTbody = el('tbody');
  refs.votersPagination = el('div', { className: 'pagination-bar' });
  refs.classRecapSummary = el('summary', { className: 'class-recap-summary' }, 'Rekap Partisipasi Per Kelas');
  refs.classRecapGrid = el('div', { className: 'class-recap-grid' });

  const votersInner = el(
    'div',
    { className: 'tab-panel-inner' },
    el(
      'div',
      { className: 'card stack-md' },
      el(
        'div',
        { className: 'toolbar' },
        el(
          'div',
          { className: 'row-wrap' },
          fileInput,
          el('button', { type: 'button', className: 'btn btn--primary', onClick: () => fileInput.click() }, 'Import dari Excel / CSV'),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn--secondary',
              onClick: async () => {
                const fmt = await downloadVoterTemplate();
                showToast(`Template DPT (.${fmt}) berhasil diunduh.`, { variant: 'success' });
              },
            },
            'Download Template',
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn--secondary',
              onClick: async () => {
                const s = getState();
                const fmt = await exportElectionReport({
                  settings: s.settings,
                  candidates: s.candidates,
                  tallies: s.tallies,
                  voters: s.voters,
                });
                showToast(`Laporan DPT & rekap suara (.${fmt}) berhasil diekspor.`, { variant: 'success' });
              },
            },
            'Export ke Excel',
          ),
        ),
        el(
          'div',
          { className: 'row-wrap' },
          el('button', { type: 'button', className: 'btn btn--dark', onClick: () => openVoterDialog() }, '+ Tambah Siswa'),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn--danger-outline btn--sm',
              onClick: async () => {
                const ok = await confirmDialog({
                  title: 'Hapus Semua Data Pemilih?',
                  message: 'Seluruh daftar siswa (DPT) akan dihapus permanen dari database. Lakukan hanya jika Anda ingin mengunggah ulang daftar DPT yang benar-benar baru.',
                  confirmLabel: 'Hapus Semua DPT',
                  requirePhrase: 'HAPUS DPT',
                });
                if (!ok) return;
                try {
                  await deleteAllVoters();
                  selectedClasses.clear();
                  selectedNisns.clear();
                  showToast('Seluruh data pemilih berhasil dihapus.', { variant: 'success' });
                } catch (err) {
                  showToast(err.message, { variant: 'error' });
                }
              },
            },
            'Hapus Semua',
          ),
        ),
      ),
      el(
        'details',
        { className: 'class-recap-details' },
        refs.classRecapSummary,
        el(
          'div',
          { className: 'class-recap-body' },
          el('p', { className: 'small-text muted', style: { margin: '0 0 0.65rem' } }, 'Klik kartu kelas untuk langsung memfilter siswa yang belum memilih di kelas tersebut.'),
          refs.classRecapGrid,
        ),
      ),
      el('search', { className: 'filters-bar', 'aria-label': 'Pencarian dan filter data siswa' }, refs.voterSearch, refs.classFilter, refs.statusFilter, refs.pageSizeSelect),
      el(
        'div',
        { tabindex: '0', role: 'region', 'aria-labelledby': 'voters-table-caption', className: 'table-wrapper' },
        el(
          'table',
          { className: 'data-table' },
          refs.votersCaption,
          el(
            'thead',
            null,
            el(
              'tr',
              null,
              el('th', { scope: 'col' }, 'NISN'),
              el('th', { scope: 'col' }, 'Nama Lengkap'),
              el('th', { scope: 'col' }, 'Kelas'),
              el('th', { scope: 'col' }, 'Status'),
              el('th', { scope: 'col' }, 'Waktu Memilih'),
              el('th', { scope: 'col' }, 'Aksi'),
            ),
          ),
          refs.votersTbody,
        ),
      ),
      refs.votersPagination,
    ),
  );

  // --- TAB 3: KANDIDAT ---
  refs.candidatesGrid = el('div', { className: 'candidates-grid' });
  const candidatesInner = el(
    'div',
    { className: 'tab-panel-inner' },
    el(
      'div',
      { className: 'card stack-md' },
      el(
        'div',
        { className: 'section-header', style: { marginBottom: '0' } },
        el('h2', { className: 'section-title' }, 'Tampilan Informasi Kandidat'),
        el('span', { className: 'small-text muted' }, 'Berlaku di Beranda, Bilik Suara, dan E-Voting.'),
      ),
      el(
        'div',
        { className: 'cand-visibility-bar' },
        makeSwitch(
          'sw-cand-tagline',
          'Tampilkan Slogan Singkat',
          'Memunculkan atau menyembunyikan slogan singkat pada kartu pasangan calon.',
          'showCandidateTagline',
        ),
        makeSwitch(
          'sw-cand-manifesto',
          'Tampilkan Visi & Misi',
          'Memunculkan atau menyembunyikan tombol Lihat Visi & Misi pada kartu kandidat.',
          'showCandidateVisionMission',
        ),
      ),
    ),
    el(
      'div',
      { className: 'section-header', style: { marginBottom: '0' } },
      el('h2', { className: 'section-title' }, 'Kelola 3 Pasangan Calon OSIS'),
      el('span', { className: 'small-text muted' }, 'Foto yang diunggah dikompresi otomatis agar ringan di Firebase Spark (gratis).'),
    ),
    refs.candidatesGrid,
  );

  // --- TAB 4: CETAK KARTU ---
  refs.cardScopeSelect = el(
    'select',
    {
      id: 'card-scope-select',
      value: cardScope,
      onChange: () => {
        cardScope = refs.cardScopeSelect.value;
        updateCardsSection(getState());
      },
    },
    el('option', { value: 'all' }, 'Semua Siswa (DPT)'),
    el('option', { value: 'class' }, 'Pilih Per Kelas'),
    el('option', { value: 'unvoted' }, 'Hanya Siswa Belum Memilih'),
    el('option', { value: 'manual' }, 'Pilih Siswa Tertentu (Kartu Pengganti)'),
  );

  refs.cardLayoutSelect = el(
    'select',
    {
      id: 'card-layout-select',
      value: String(cardsPerPage),
      onChange: () => {
        cardsPerPage = Number(refs.cardLayoutSelect.value) || 10;
        updateCardsSection(getState());
      },
    },
    el('option', { value: '10' }, 'A4 — 10 kartu / halaman (2×5)'),
    el('option', { value: '8' }, 'A4 — 8 kartu / halaman (2×4, lebih besar)'),
  );

  refs.cardFilterExtra = el('div');
  refs.cardCountInfo = el('span', { className: 'small-text muted tabular' });
  refs.cardPrintBtn = el(
    'button',
    {
      type: 'button',
      className: 'btn btn--primary btn--lg',
      onClick: () => {
        const s = getState();
        const targets = getFilteredPrintVoters(s.voters);
        if (!targets.length) {
          showToast('Tidak ada kartu pemilih yang dipilih untuk dicetak.', { variant: 'warn' });
          return;
        }
        printVoterCards(targets, s.settings, cardsPerPage);
      },
    },
    'Cetak Kartu (Print / Simpan PDF)',
  );
  refs.cardPreviewGrid = el('div', { className: 'card-preview-grid' });

  const cardsInner = el(
    'div',
    { className: 'tab-panel-inner' },
    el(
      'div',
      { className: 'card stack-md' },
      el('h2', { className: 'section-title' }, 'Cetak Kartu Pemilih (Nama Lengkap & NISN)'),
      el(
        'div',
        { className: 'form-grid-2' },
        el('div', { className: 'field' }, el('label', { for: 'card-scope-select' }, 'Siswa yang Dicetak'), refs.cardScopeSelect),
        el('div', { className: 'field' }, el('label', { for: 'card-layout-select' }, 'Ukuran Kertas & Grid'), refs.cardLayoutSelect),
      ),
      refs.cardFilterExtra,
      el('div', { className: 'row-between' }, refs.cardCountInfo, refs.cardPrintBtn),
    ),
    el(
      'div',
      { className: 'stack-sm' },
      el('strong', { className: 'small-text muted' }, 'Pratinjau Kartu (menampilkan maksimal 10 kartu pertama):'),
      refs.cardPreviewGrid,
    ),
  );

  // --- TAB 5: SETUP FIREBASE ---
  const setupInner = el(
    'div',
    { className: 'tab-panel-inner' },
    el(
      'div',
      { className: 'card stack-md' },
      el(
        'div',
        { className: 'row-between' },
        el('h2', { className: 'section-title' }, 'Status Koneksi & Panduan Firebase'),
        state.mode === 'firebase'
          ? el('span', { className: 'badge badge--success' }, 'Terhubung ke Firebase')
          : el('span', { className: 'badge badge--warn' }, 'Mode Demo Lokal'),
      ),
      el(
        'ol',
        { className: 'sop-list', style: { marginBottom: '0' } },
        el('li', null, el('span', { className: 'sop-step' }, '1'), el('span', null, 'Buat proyek di Firebase Console (paket Spark gratis, tanpa kartu kredit) lalu tambahkan Web App (</>).')),
        el('li', null, el('span', { className: 'sop-step' }, '2'), el('span', null, 'Aktifkan Authentication → Sign-in method → Email/Password, lalu tambahkan 1 akun email admin/petugas.')),
        el('li', null, el('span', { className: 'sop-step' }, '3'), el('span', null, 'Aktifkan Cloud Firestore (Start in production mode, lokasi asia-southeast2 Jakarta).')),
        el('li', null, el('span', { className: 'sop-step' }, '4'), el('span', null, 'Salin aturan keamanan di bawah ke Firestore Database → Rules lalu klik Publish.')),
        el('li', null, el('span', { className: 'sop-step' }, '5'), el('span', null, 'Isi kredensial firebaseConfig di file js/firebase-config.js, lalu unggah repositori ke GitHub Pages.')),
      ),
      el(
        'div',
        { className: 'row-wrap' },
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn--secondary',
            onClick: async () => {
              try {
                await navigator.clipboard.writeText(FIRESTORE_RULES_SNIPPET);
                showToast('Firestore Rules berhasil disalin ke clipboard.', { variant: 'success' });
              } catch {
                showToast('Gagal menyalin otomatis. Salin teks dari kotak kode atau file firestore.rules.', { variant: 'warn' });
              }
            },
          },
          'Salin Firestore Rules',
        ),
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn--ghost',
            onClick: async () => {
              const ok = await confirmDialog({
                title: 'Tambahkan 18 Data Siswa Contoh?',
                message: 'Akan menambahkan 18 NISN simulasi (0091234501–0091234518) untuk menguji bilik suara dan cetak kartu tanpa menimpa status pemilih yang ada.',
                confirmLabel: 'Tambahkan Contoh',
                confirmVariant: 'primary',
              });
              if (!ok) return;
              try {
                const count = await seedSampleVoters();
                showToast(`${count} siswa contoh berhasil dimasukkan.`, { variant: 'success' });
              } catch (err) {
                showToast(err.message, { variant: 'error' });
              }
            },
          },
          'Isi 18 Siswa Contoh',
        ),
      ),
      el(
        'pre',
        {
          className: 'code-block',
          tabindex: '0',
          role: 'region',
          'aria-label': 'Aturan keamanan Firestore Rules',
        },
        el('code', null, FIRESTORE_RULES_SNIPPET),
      ),
    ),
  );

  const panelContents = {
    settings: settingsInner,
    voters: votersInner,
    candidates: candidatesInner,
    cards: cardsInner,
    setup: setupInner,
  };

  // Single-row focusgroup tablist (no aria-controls per modern-web-guidance)
  const tablist = el(
    'div',
    { className: 'tablist', focusgroup: 'tablist nomemory', 'aria-label': 'Menu panel administrasi' },
    ...TABS.map((t) => {
      const selected = t.id === activeTab;
      const btn = el(
        'button',
        {
          type: 'button',
          id: `admin-tab-${t.id}`,
          'aria-selected': String(selected),
          focusgroupstart: selected,
          onClick: () => selectTab(t.id),
        },
        t.label,
      );
      if (!polyfillState.focusgroupReady) btn.tabIndex = selected ? 0 : -1;
      refs.tabButtons[t.id] = btn;
      return btn;
    }),
  );
  wireTablistEnhancements(tablist);

  const panelStack = el(
    'div',
    { className: 'tab-panel-stack' },
    ...TABS.map((t) => {
      const panel = el(
        'div',
        {
          role: 'tabpanel',
          'aria-labelledby': `admin-tab-${t.id}`,
        },
        panelContents[t.id],
      );
      if (t.id !== activeTab) panel.hidden = 'until-found';
      panel.addEventListener('beforematch', () => selectTab(t.id));
      refs.tabPanels[t.id] = panel;
      return panel;
    }),
  );

  refs.headerModeLink = el('a', { href: '#/bilik-suara', className: 'btn btn--secondary' }, 'Buka Bilik Suara');

  return el(
    'div',
    { className: 'container' },
    el(
      'header',
      { className: 'admin-header' },
      el('div', null, el('h1', null, 'Panel Admin Panitia'), refs.headerMeta),
      el(
        'div',
        { className: 'row-wrap' },
        refs.headerModeLink,
        el(
          'button',
          {
            type: 'button',
            className: 'btn btn--ghost',
            onClick: async () => {
              await signOut();
              showToast('Anda telah keluar dari panel Admin.', { variant: 'info' });
            },
          },
          'Keluar',
        ),
      ),
    ),
    el('div', { className: 'tabs' }, tablist, panelStack),
  );
}

/* ==========================================================================
   Incremental Panel Updaters (Never Clobber Focused Inputs)
   ========================================================================== */

function updateAdminTally(state) {
  if (!refs.miniTallyList) return;
  const totalVotes = state.candidates.reduce((sum, c) => sum + (Number(state.tallies?.[c.id]) || 0), 0);
  refs.miniTallyList.replaceChildren(
    ...state.candidates.map((c) => {
      const num = String(c.number).padStart(2, '0');
      const count = Number(state.tallies?.[c.id]) || 0;
      const pct = totalVotes > 0 ? (count / totalVotes) * 100 : 0;
      const accent = sanitizeHexColor(c.accentColor, '#1d4ed8');
      return el(
        'div',
        { className: 'mini-tally-row' },
        el(
          'div',
          { className: 'row-between small-text' },
          el('strong', null, `${num}. ${c.ketuaName} & ${c.wakilName}`),
          el('span', { className: 'tabular muted' }, revealAdminTally ? `${formatNumber(count)} suara (${formatPercent(count, totalVotes)})` : '••• suara'),
        ),
        el(
          'div',
          { className: 'cand-bar-track', 'aria-hidden': 'true' },
          el('div', {
            className: 'cand-bar-fill',
            style: { inlineSize: revealAdminTally ? `${pct.toFixed(2)}%` : '0%', backgroundColor: accent },
          }),
        ),
      );
    }),
  );
}

function updateSettingsFields(state) {
  const s = state.settings;
  if (!s || !refs.sw_showLiveResult) return;
  const isEvoting = s.votingMode === 'evoting';
  if (refs.sw_mode_evoting && !refs.sw_mode_evoting.disabled) {
    refs.sw_mode_evoting.checked = isEvoting;
  }
  if (refs.sw_mode_bilik && !refs.sw_mode_bilik.disabled) {
    refs.sw_mode_bilik.checked = !isEvoting;
  }
  if (refs.activeModeBadge) {
    refs.activeModeBadge.textContent = isEvoting ? 'Mode Aktif: E-Voting' : 'Mode Aktif: Bilik Suara';
  }
  if (refs.headerModeLink) {
    refs.headerModeLink.href = isEvoting ? '#/e-voting' : '#/bilik-suara';
    refs.headerModeLink.textContent = isEvoting ? 'Buka E-Voting' : 'Buka Bilik Suara';
  }
  if (!refs.sw_showLiveResult.disabled) refs.sw_showLiveResult.checked = Boolean(s.showLiveResult);
  if (!refs.sw_showLiveProgress.disabled) refs.sw_showLiveProgress.checked = Boolean(s.showLiveProgress);
  if (!refs.sw_pollingOpen.disabled) refs.sw_pollingOpen.checked = Boolean(s.pollingOpen);
  if (refs.sw_showCandidateTagline && !refs.sw_showCandidateTagline.disabled) {
    refs.sw_showCandidateTagline.checked = s.showCandidateTagline !== false;
  }
  if (refs.sw_showCandidateVisionMission && !refs.sw_showCandidateVisionMission.disabled) {
    refs.sw_showCandidateVisionMission.checked = s.showCandidateVisionMission !== false;
  }

  if (document.activeElement !== refs.metaTitle) refs.metaTitle.value = s.title || '';
  if (document.activeElement !== refs.metaSchool) refs.metaSchool.value = s.schoolName || '';
  if (document.activeElement !== refs.metaPeriod) refs.metaPeriod.value = s.period || '';
}

function updateClassRecap(state) {
  if (!refs.classRecapGrid || !refs.classRecapSummary) return;
  const map = new Map();
  for (const v of state.voters) {
    const key = v.className || 'Umum';
    const item = map.get(key) || { className: key, total: 0, voted: 0 };
    item.total += 1;
    if (v.hasVoted) item.voted += 1;
    map.set(key, item);
  }
  const rows = [...map.values()].sort((a, b) => a.className.localeCompare(b.className, 'id', { numeric: true }));
  const completedClasses = rows.filter((r) => r.total > 0 && r.voted === r.total).length;
  refs.classRecapSummary.textContent = `Rekap Partisipasi Per Kelas (${rows.length} kelas · ${completedClasses} selesai 100%)`;

  if (!rows.length) {
    refs.classRecapGrid.replaceChildren(
      el('p', { className: 'small-text muted', style: { margin: '0' } }, 'Belum ada data kelas.'),
    );
    return;
  }

  refs.classRecapGrid.replaceChildren(
    ...rows.map((r) => {
      const remaining = r.total - r.voted;
      const pct = r.total > 0 ? (r.voted / r.total) * 100 : 0;
      const done = remaining === 0;
      return el(
        'button',
        {
          type: 'button',
          className: `class-recap-card${done ? ' class-recap-card--done' : ''}`,
          onClick: () => {
            classFilter = r.className;
            statusFilter = remaining > 0 ? 'PENDING' : 'ALL';
            refs.classFilter.value = classFilter;
            refs.statusFilter.value = statusFilter;
            currentPage = 1;
            updateVotersTable(getState());
          },
        },
        el(
          'div',
          { className: 'row-between' },
          el('strong', null, r.className),
          el('span', { className: `badge${done ? ' badge--success' : ''}` }, done ? '100%' : `${formatNumber(remaining)} belum`),
        ),
        el(
          'div',
          { className: 'cand-bar-track', style: { blockSize: '6px' }, 'aria-hidden': 'true' },
          el('div', {
            className: 'cand-bar-fill',
            style: { inlineSize: `${pct.toFixed(1)}%`, backgroundColor: done ? 'var(--success)' : 'var(--brand)' },
          }),
        ),
        el('span', { className: 'small-text muted tabular' }, `${formatNumber(r.voted)} / ${formatNumber(r.total)} (${formatPercent(r.voted, r.total)})`),
      );
    }),
  );
}

function updateVotersTable(state) {
  if (!refs.votersTbody) return;
  const classes = getSortedClasses(state.voters);
  const currentOpts = [
    el('option', { value: 'ALL' }, `Semua Kelas (${classes.length})`),
    ...classes.map((cls) => el('option', { value: cls }, cls)),
  ];
  refs.classFilter.replaceChildren(...currentOpts);
  if (classFilter !== 'ALL' && !classes.includes(classFilter)) classFilter = 'ALL';
  refs.classFilter.value = classFilter;

  const q = searchQuery.trim().toLowerCase();
  const filtered = getSortedVoters(state.voters).filter((v) => {
    if (classFilter !== 'ALL' && v.className !== classFilter) return false;
    if (statusFilter === 'VOTED' && !v.hasVoted) return false;
    if (statusFilter === 'PENDING' && v.hasVoted) return false;
    if (q) {
      return (
        v.nisn.includes(q) ||
        v.name.toLowerCase().includes(q) ||
        (v.className || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  if (currentPage > totalPages) currentPage = totalPages;
  const start = (currentPage - 1) * pageSize;
  const slice = filtered.slice(start, start + pageSize);

  refs.votersCaption.textContent = state.votersLoaded
    ? `Menampilkan ${formatNumber(slice.length)} dari ${formatNumber(filtered.length)} siswa cocok (Total DPT: ${formatNumber(state.voters.length)})`
    : 'Memuat daftar pemilih dari Firebase…';

  if (!slice.length) {
    refs.votersTbody.replaceChildren(
      el(
        'tr',
        null,
        el('td', { colspan: '6', className: 'muted', style: { textAlign: 'center', padding: '1.8rem' } }, state.voters.length === 0 ? 'Belum ada data siswa. Klik “Import dari Excel / CSV” atau “+ Tambah Siswa”.' : 'Tidak ada siswa yang sesuai dengan filter pencarian.'),
      ),
    );
  } else {
    refs.votersTbody.replaceChildren(
      ...slice.map((v) =>
        el(
          'tr',
          null,
          el('th', { scope: 'row' }, v.nisn),
          el('td', { className: 'cell-name', title: v.name }, v.name),
          el('td', null, v.className),
          el(
            'td',
            null,
            v.hasVoted
              ? el('span', { className: 'badge badge--success' }, 'Sudah Memilih')
              : el('span', { className: 'badge' }, 'Belum Memilih'),
          ),
          el('td', { className: 'tabular muted small-text' }, v.hasVoted ? formatTimeShort(v.votedAt) : '—'),
          el(
            'td',
            null,
            el(
              'div',
              { className: 'table-actions' },
              el(
                'button',
                { type: 'button', className: 'btn btn--ghost btn--sm', onClick: () => openVoterDialog(v) },
                'Edit ',
                el('span', { className: 'visually-hidden' }, v.name),
              ),
              el(
                'button',
                {
                  type: 'button',
                  className: 'btn btn--ghost btn--sm',
                  style: { color: 'var(--danger)' },
                  onClick: async () => {
                    const ok = await confirmDialog({
                      title: 'Hapus Data Pemilih?',
                      message: `Hapus ${v.name} (NISN ${v.nisn}) dari Daftar Pemilih Tetap?${v.hasVoted ? ' Catatan: suara yang sudah masuk tetap tersimpan secara rahasia.' : ''}`,
                      confirmLabel: 'Hapus',
                    });
                    if (!ok) return;
                    try {
                      await deleteVoter(v.nisn);
                      selectedNisns.delete(v.nisn);
                      showToast(`Data ${v.name} dihapus.`, { variant: 'info' });
                    } catch (err) {
                      showToast(err.message, { variant: 'error' });
                    }
                  },
                },
                'Hapus ',
                el('span', { className: 'visually-hidden' }, v.name),
              ),
            ),
          ),
        ),
      ),
    );
  }

  refs.votersPagination.replaceChildren(
    el('span', { className: 'tabular' }, `Halaman ${currentPage} dari ${totalPages}`),
    el(
      'div',
      { className: 'row-wrap' },
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary btn--sm',
          disabled: currentPage <= 1,
          onClick: () => {
            currentPage -= 1;
            updateVotersTable(getState());
          },
        },
        '← Sebelumnya',
      ),
      el(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary btn--sm',
          disabled: currentPage >= totalPages,
          onClick: () => {
            currentPage += 1;
            updateVotersTable(getState());
          },
        },
        'Berikutnya →',
      ),
    ),
  );
}

function updateCandidatesSection(state) {
  if (!refs.candidatesGrid) return;
  const showTagline = state.settings?.showCandidateTagline !== false;
  const showManifesto = state.settings?.showCandidateVisionMission !== false;

  refs.candidatesGrid.replaceChildren(
    ...state.candidates.map((cand) => {
      const num = String(cand.number).padStart(2, '0');
      const accent = sanitizeHexColor(cand.accentColor, '#1d4ed8');
      const photo = sanitizeImageUrl(cand.photoUrl, getDefaultPhotoForNumber(cand.number, accent));
      return el(
        'article',
        { className: 'result-card', style: { '--cand-accent': accent } },
        el(
          'div',
          { className: 'cand-media' },
          el('img', { src: photo, alt: `Pasangan Calon ${num}: ${cand.ketuaName} dan ${cand.wakilName}`, width: '640', height: '420' }),
          el('span', { className: 'cand-number-chip tabular' }, num),
        ),
        el(
          'div',
          { className: 'cand-body' },
          el(
            'div',
            { className: 'cand-pair' },
            el('div', null, el('span', { className: 'cand-person-role' }, 'Calon Ketua'), el('span', { className: 'cand-person-name' }, cand.ketuaName), el('span', { className: 'cand-person-class' }, cand.ketuaClass)),
            el('div', null, el('span', { className: 'cand-person-role' }, 'Calon Wakil'), el('span', { className: 'cand-person-name' }, cand.wakilName), el('span', { className: 'cand-person-class' }, cand.wakilClass)),
          ),
          cand.tagline
            ? el(
                'p',
                { className: 'cand-tagline', style: showTagline ? null : { opacity: '0.45', textDecoration: 'line-through' } },
                `“${cand.tagline}”`,
              )
            : null,
          el(
            'div',
            { className: 'row-wrap' },
            el('span', { className: 'small-text muted' }, `${(cand.missions || []).length} poin misi`),
            !showTagline ? el('span', { className: 'badge' }, 'Slogan disembunyikan') : null,
            !showManifesto ? el('span', { className: 'badge' }, 'Visi & Misi disembunyikan') : null,
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'btn btn--secondary btn--block',
              style: { marginTop: 'auto' },
              onClick: () => openCandidateDialog(cand),
            },
            `Edit Paslon ${num}`,
          ),
        ),
      );
    }),
  );
}

function getFilteredPrintVoters(voters) {
  const sorted = getSortedVoters(voters);
  if (cardScope === 'unvoted') return sorted.filter((v) => !v.hasVoted);
  if (cardScope === 'class') return sorted.filter((v) => selectedClasses.has(v.className));
  if (cardScope === 'manual') return sorted.filter((v) => selectedNisns.has(v.nisn));
  return sorted;
}

function updateCardsSection(state) {
  if (!refs.cardPreviewGrid) return;
  const classes = getSortedClasses(state.voters);

  if (cardScope === 'class') {
    refs.cardFilterExtra.replaceChildren(
      el(
        'div',
        { className: 'stack-sm' },
        el(
          'div',
          { className: 'row-between' },
          el('span', { className: 'small-text muted' }, 'Centang kelas yang ingin dicetak:'),
          el(
            'div',
            { className: 'row-wrap' },
            el('button', { type: 'button', className: 'btn btn--ghost btn--sm', onClick: () => { selectedClasses = new Set(classes); updateCardsSection(getState()); } }, 'Pilih Semua'),
            el('button', { type: 'button', className: 'btn btn--ghost btn--sm', onClick: () => { selectedClasses.clear(); updateCardsSection(getState()); } }, 'Bersihkan'),
          ),
        ),
        el(
          'div',
          { className: 'class-chips' },
          ...classes.map((cls) => {
            const count = state.voters.filter((v) => v.className === cls).length;
            return el(
              'label',
              { className: 'class-chip-label' },
              el('input', {
                type: 'checkbox',
                checked: selectedClasses.has(cls),
                onChange: (e) => {
                  if (e.target.checked) selectedClasses.add(cls);
                  else selectedClasses.delete(cls);
                  updateCardsSection(getState());
                },
              }),
              `${cls} (${count})`,
            );
          }),
        ),
      ),
    );
  } else if (cardScope === 'manual') {
    const q = cardManualSearch.trim().toLowerCase();
    const matches = getSortedVoters(state.voters)
      .filter((v) => !q || v.nisn.includes(q) || v.name.toLowerCase().includes(q) || v.className.toLowerCase().includes(q))
      .slice(0, 30);

    const preserveFocus = document.activeElement?.id === 'card-manual-search';
    const selStart = preserveFocus ? document.activeElement.selectionStart : null;
    const searchInput = el('input', {
      type: 'search',
      id: 'card-manual-search',
      placeholder: 'Ketik nama atau NISN siswa untuk dicentang…',
      value: cardManualSearch,
      onInput: (e) => {
        cardManualSearch = e.target.value;
        updateCardsSection(getState());
      },
    });
    refs.cardFilterExtra.replaceChildren(
      el(
        'div',
        { className: 'stack-sm' },
        el(
          'div',
          { className: 'row-between' },
          el('div', { style: { flex: '1', minInlineSize: '220px' } }, searchInput),
          el('button', { type: 'button', className: 'btn btn--ghost btn--sm', onClick: () => { selectedNisns.clear(); updateCardsSection(getState()); } }, `Kosongkan Pilihan (${selectedNisns.size})`),
        ),
        el(
          'div',
          { className: 'class-chips', style: { maxBlockSize: '150px', overflowY: 'auto' } },
          ...matches.map((v) =>
            el(
              'label',
              { className: 'class-chip-label' },
              el('input', {
                type: 'checkbox',
                checked: selectedNisns.has(v.nisn),
                onChange: (e) => {
                  if (e.target.checked) selectedNisns.add(v.nisn);
                  else selectedNisns.delete(v.nisn);
                  updateCardsSection(getState());
                },
              }),
              `${v.name} · ${v.nisn}`,
            ),
          ),
        ),
      ),
    );
    if (preserveFocus) {
      searchInput.focus();
      if (selStart !== null) searchInput.setSelectionRange(selStart, selStart);
    }
  } else {
    refs.cardFilterExtra.replaceChildren();
  }

  const targets = getFilteredPrintVoters(state.voters);
  const pages = targets.length > 0 ? Math.ceil(targets.length / cardsPerPage) : 0;
  refs.cardCountInfo.textContent = `${formatNumber(targets.length)} kartu siap dicetak · ±${formatNumber(pages)} halaman A4`;
  refs.cardPrintBtn.disabled = targets.length === 0;

  if (!targets.length) {
    refs.cardPreviewGrid.replaceChildren(
      el('p', { className: 'muted small-text', style: { margin: '0.5rem 0' } }, 'Belum ada kartu sesuai filter yang dipilih.'),
    );
    return;
  }

  refs.cardPreviewGrid.replaceChildren(
    ...targets.slice(0, 10).map((v) => buildVoterCardElement(v, state.settings)),
  );
}

export function renderAdminView(container, state) {
  if (!state.ready || !state.authReady) {
    container.replaceChildren(
      el('div', { className: 'container' }, el('div', { className: 'card muted' }, 'Memuat panel admin…')),
    );
    return;
  }

  if (!state.user) {
    if (mountedMode !== 'login') {
      mountedMode = 'login';
      refs = {};
      container.replaceChildren(buildAdminLogin(state));
    }
    return;
  }

  if (mountedMode !== 'panel') {
    mountedMode = 'panel';
    container.replaceChildren(buildAdminShell(state));
  }

  const total = state.votersLoaded ? state.voters.length : Number(state.progress?.totalVoters) || 0;
  const voted = state.votersLoaded
    ? state.voters.filter((v) => v.hasVoted).length
    : Number(state.progress?.votedCount) || 0;

  refs.headerMeta.textContent = `Masuk sebagai ${state.user.email} · DPT: ${formatNumber(total)} · Memilih: ${formatNumber(voted)} (${formatPercent(voted, total)})`;
  updateSettingsFields(state);
  updateAdminTally(state);
  updateClassRecap(state);
  updateVotersTable(state);
  updateCandidatesSection(state);
  updateCardsSection(state);
}
