/**
 * Utilitas DOM aman (tanpa innerHTML untuk data dinamis), formatter lokal Indonesia,
 * kompresi foto kandidat, polyfill kondisional modern web platform, sinkronisasi ARIA
 * untuk :user-invalid, serta manajer toast berbasis popover="manual".
 */

/**
 * Membangun elemen DOM secara aman; seluruh teks dimasukkan lewat textContent.
 */
export function el(tag, props = null, ...children) {
  const node = document.createElement(tag);
  let deferredValue;
  let deferredChecked;
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'className') {
        node.className = value;
      } else if (key === 'value' && ('value' in node)) {
        deferredValue = String(value);
      } else if (key === 'checked' && ('checked' in node)) {
        deferredChecked = Boolean(value);
      } else if (key === 'style' && typeof value === 'object') {
        for (const [sKey, sVal] of Object.entries(value)) {
          if (sKey.startsWith('--')) node.style.setProperty(sKey, String(sVal));
          else node.style[sKey] = sVal;
        }
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dKey, dVal] of Object.entries(value)) {
          node.dataset[dKey] = String(dVal);
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (value === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  appendChildren(node, children);
  if (deferredValue !== undefined) node.value = deferredValue;
  if (deferredChecked !== undefined) {
    node.checked = deferredChecked;
    if (deferredChecked) node.setAttribute('checked', '');
  }
  return node;
}

function appendChildren(parent, items) {
  for (const item of items) {
    if (item === null || item === undefined || item === false) continue;
    if (Array.isArray(item)) {
      appendChildren(parent, item);
    } else if (item instanceof Node) {
      parent.append(item);
    } else {
      parent.append(document.createTextNode(String(item)));
    }
  }
}

export function clear(node) {
  node.replaceChildren();
}

export function formatNumber(value) {
  return new Intl.NumberFormat('id-ID').format(Number(value) || 0);
}

export function formatPercent(part, total) {
  if (!total || total <= 0) return '0,0%';
  const pct = (part / total) * 100;
  return `${new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(pct)}%`;
}

export function formatTimeShort(timestamp) {
  if (!timestamp) return '—';
  const date = typeof timestamp?.toDate === 'function' ? timestamp.toDate() : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatClock(timestamp) {
  if (!timestamp) return '—';
  const date = typeof timestamp?.toDate === 'function' ? timestamp.toDate() : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

export function sanitizeDigits(raw, maxLen = 10) {
  return String(raw ?? '').replace(/\D+/g, '').slice(0, maxLen);
}

export function isValidNisn(value) {
  return /^[0-9]{10}$/.test(String(value ?? ''));
}

export function sanitizeImageUrl(url, fallback) {
  const trimmed = String(url ?? '').trim();
  if (!trimmed) return fallback;
  if (/^data:image\/(png|jpeg|jpg|webp|svg\+xml);/i.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed, window.location.href);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return fallback;
  }
  return fallback;
}

export function sanitizeHexColor(color, fallback = '#1d4ed8') {
  return /^#[0-9a-fA-F]{6}$/.test(String(color ?? '')) ? color : fallback;
}

export function createSvgIcon(paths, size = 20) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  for (const def of paths) {
    const shape = document.createElementNS(ns, def.tag || 'path');
    for (const [k, v] of Object.entries(def)) {
      if (k === 'tag') continue;
      shape.setAttribute(k, String(v));
    }
    svg.append(shape);
  }
  return svg;
}

/**
 * Mengompresi file gambar kandidat secara lokal di browser (canvas) agar ukuran
 * data URL ringan (~25–75 KB) dan aman disimpan di dokumen Firestore gratis.
 */
export async function compressImageFile(file, maxWidth = 560, quality = 0.78) {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('Berkas harus berupa gambar (JPG, PNG, atau WebP).');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
      image.src = objectUrl;
    });
    const ratio = Math.min(1, maxWidth / Math.max(img.naturalWidth, 1));
    const width = Math.max(1, Math.round(img.naturalWidth * ratio));
    const height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (!dataUrl.startsWith('data:image/webp')) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }
    if (dataUrl.length > 260_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    }
    if (dataUrl.length > 350_000) {
      throw new Error('Ukuran gambar masih terlalu besar setelah kompresi. Gunakan foto beresolusi lebih kecil.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Memuat polyfill web modern secara kondisional hanya bila fitur native belum tersedia.
 */
export const polyfillState = {
  focusgroupReady: Object.hasOwn(HTMLElement.prototype, 'focusGroup'),
};

export function initModernPolyfills() {
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    import('https://unpkg.com/@oddbird/popover-polyfill@0.6.1/dist/popover.min.js').catch(() => {});
  }
  if (!('switch' in HTMLInputElement.prototype)) {
    import('https://cdn.jsdelivr.net/npm/input-switch-polyfill@1/+esm').catch(() => {});
  }
  if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
    import('https://cdn.jsdelivr.net/npm/@microsoft/focusgroup-polyfill/+esm')
      .then((mod) => {
        if (typeof mod.polyfill === 'function') {
          mod.polyfill();
          polyfillState.focusgroupReady = true;
        }
      })
      .catch(() => {
        polyfillState.focusgroupReady = false;
      });
  }
}

/**
 * Fallback light-dismiss untuk <dialog closedby="any"> pada browser yang belum mendukung `closedBy`.
 * Menguji koordinat pointer (bukan event.target) dan mewajibkan press + release di luar batas dialog.
 */
export function initDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close('');
      pressedOutside = false;
    });
  }
}

/**
 * Sinkronisasi programmatic aria-invalid & aria-describedby dengan CSS :user-invalid,
 * serta pengumuman error melalui satu polite live region terpusat.
 */
export function initValidationAriaSync() {
  const linkError = (field, shown) => {
    const errorId = field.dataset.error;
    if (!errorId) return;
    const ids = (field.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (shown) ids.push(errorId);
    if (ids.length) field.setAttribute('aria-describedby', ids.join(' '));
    else field.removeAttribute('aria-describedby');
  };

  const announcer = document.createElement('div');
  announcer.setAttribute('aria-live', 'polite');
  announcer.className = 'visually-hidden';
  document.body.append(announcer);
  let announceTimer;
  let announcedField;

  const spokenText = (node) => {
    const copy = node.cloneNode(true);
    copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    copy.querySelectorAll('[role="img"][aria-label]').forEach((n) => {
      n.replaceWith(`${n.getAttribute('aria-label')}: `);
    });
    return copy.textContent.replace(/\s+/g, ' ').trim();
  };

  const announceError = (field) => {
    const errEl = document.getElementById(field.dataset.error);
    if (!errEl) return;
    const label = field.labels?.[0] ? `${spokenText(field.labels[0])}: ` : '';
    clearTimeout(announceTimer);
    announcer.textContent = '';
    announcedField = field;
    announceTimer = setTimeout(() => {
      announcer.textContent = label + spokenText(errEl);
    }, 500);
  };

  const flagged = new WeakSet();
  const announced = new WeakSet();

  const syncAria = (field, announce = false) => {
    if (!field?.matches?.('input, select, textarea')) return;
    let invalid = false;
    try {
      invalid = field.matches(':user-invalid');
    } catch {
      invalid = false;
    }
    if (invalid) {
      if (announce && !announced.has(field)) {
        announceError(field);
        announced.add(field);
      }
      field.setAttribute('aria-invalid', 'true');
      linkError(field, true);
      flagged.add(field);
    } else if (flagged.has(field) || field.getAttribute('aria-invalid') !== 'true') {
      field.setAttribute('aria-invalid', 'false');
      linkError(field, false);
      flagged.delete(field);
      announced.delete(field);
      if (announcedField === field) {
        clearTimeout(announceTimer);
        announcer.textContent = '';
      }
    }
  };

  document.querySelectorAll('input, select, textarea').forEach((f) => syncAria(f));
  document.addEventListener('blur', (e) => syncAria(e.target, true), true);
  document.addEventListener('input', (e) => {
    if (e.target.hasAttribute?.('aria-invalid')) syncAria(e.target);
  });
  document.addEventListener('change', (e) => syncAria(e.target, true), true);
  document.addEventListener(
    'invalid',
    (e) => {
      announced.add(e.target);
      syncAria(e.target);
    },
    true,
  );
  document.addEventListener(
    'reset',
    (e) => {
      setTimeout(() => {
        for (const field of e.target.elements || []) syncAria(field);
      });
    },
    true,
  );
}

/**
 * Manajer notifikasi toast aksesibel berbasis popover="manual".
 * Menahan toast saat modal <dialog> sedang terbuka agar tidak tertutup konteks inert.
 */
const activeToasts = [];
const queuedToasts = [];
let toastSeq = 0;

function layoutToasts() {
  let offset = 16;
  for (let i = activeToasts.length - 1; i >= 0; i -= 1) {
    const item = activeToasts[i];
    item.node.style.setProperty('--toast-offset', `${offset}px`);
    offset += item.node.offsetHeight + 10;
  }
}

function announceToast(message) {
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
    return;
  }
  const live = document.getElementById('toast-live-region');
  if (!live) return;
  live.textContent = '';
  requestAnimationFrame(() => {
    live.textContent = message;
  });
}

export function flushQueuedToasts() {
  if (document.querySelector('dialog:modal')) return;
  while (queuedToasts.length > 0) {
    const next = queuedToasts.shift();
    showToast(next.message, next.options);
  }
}

document.addEventListener(
  'close',
  (e) => {
    if (e.target instanceof HTMLDialogElement) {
      setTimeout(flushQueuedToasts, 60);
    }
  },
  true,
);

export function showToast(message, options = {}) {
  const { variant = 'info', duration = 4200 } = options;
  if (document.querySelector('dialog:modal')) {
    queuedToasts.push({ message, options });
    return;
  }

  const region = document.getElementById('toast-region');
  if (!region) return;

  const priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const id = `app-toast-${++toastSeq}`;
  const closeBtn = el(
    'button',
    {
      type: 'button',
      className: 'toast-close',
      popovertarget: id,
      popovertargetaction: 'hide',
      'aria-label': 'Tutup notifikasi',
    },
    '✕',
  );
  const node = el(
    'div',
    {
      id,
      className: `toast toast--${variant}`,
    },
    el('span', { className: 'toast-text' }, message),
    closeBtn,
  );
  // Gunakan setAttribute agar aman sebelum polyfill popover selesai dimuat
  node.setAttribute('popover', 'manual');

  const entry = { node, closeBtn, priorFocus, timer: null };

  const removeEntry = (restoreFocus) => {
    clearTimeout(entry.timer);
    const idx = activeToasts.indexOf(entry);
    if (idx !== -1) activeToasts.splice(idx, 1);
    node.remove();
    layoutToasts();
    if (restoreFocus) {
      const next = activeToasts[Math.min(idx, activeToasts.length - 1)];
      if (next?.closeBtn?.isConnected) next.closeBtn.focus();
      else if (entry.priorFocus?.isConnected) entry.priorFocus.focus();
    }
  };

  node.addEventListener('toggle', (e) => {
    if (e.newState === 'closed') {
      const wasFocused = node.contains(document.activeElement);
      removeEntry(wasFocused);
    } else {
      layoutToasts();
    }
  });

  const startTimer = () => {
    if (!duration || duration <= 0) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      if (node.contains(document.activeElement)) return;
      if (typeof node.hidePopover === 'function') {
        try {
          node.hidePopover();
          return;
        } catch {
          // fallback di bawah
        }
      }
      removeEntry(false);
    }, duration);
  };

  node.addEventListener('focusin', () => clearTimeout(entry.timer));
  node.addEventListener('focusout', () => startTimer());
  node.addEventListener('pointerenter', () => clearTimeout(entry.timer));
  node.addEventListener('pointerleave', () => startTimer());

  region.append(node);
  activeToasts.push(entry);
  if (typeof node.showPopover === 'function') {
    try {
      node.showPopover();
    } catch {
      node.classList.add(':popover-open');
    }
  } else {
    node.classList.add(':popover-open');
  }
  layoutToasts();
  announceToast(message);
  startTimer();
}

/**
 * Membuka dialog konfirmasi generik berbasis native <dialog>.
 * Selalu mereset dialog.returnValue menjadi '' setelah dibaca.
 */
export function confirmDialog({
  title = 'Konfirmasi Tindakan',
  message = '',
  confirmLabel = 'Lanjutkan',
  confirmVariant = 'danger',
  requirePhrase = '',
}) {
  return new Promise((resolve) => {
    const dialog = document.getElementById('dialog-confirm');
    const titleEl = document.getElementById('dialog-confirm-title');
    const msgEl = document.getElementById('dialog-confirm-message');
    const phraseWrap = document.getElementById('dialog-confirm-phrase-wrap');
    const phraseLabel = document.getElementById('dialog-confirm-phrase-label');
    const phraseInput = document.getElementById('dialog-confirm-phrase');
    const okBtn = document.getElementById('btn-confirm-ok');

    titleEl.textContent = title;
    msgEl.textContent = message;
    okBtn.textContent = confirmLabel;
    okBtn.className = `btn btn--${confirmVariant}`;
    phraseInput.value = '';

    const onInput = () => {
      okBtn.disabled = phraseInput.value.trim().toUpperCase() !== requirePhrase.toUpperCase();
    };

    if (requirePhrase) {
      phraseWrap.hidden = false;
      phraseLabel.textContent = `Ketik "${requirePhrase}" untuk mengonfirmasi:`;
      okBtn.disabled = true;
      phraseInput.addEventListener('input', onInput);
    } else {
      phraseWrap.hidden = true;
      okBtn.disabled = false;
    }

    const onClose = () => {
      const choice = dialog.returnValue;
      dialog.returnValue = '';
      phraseInput.removeEventListener('input', onInput);
      resolve(choice === 'confirm');
    };

    dialog.addEventListener('close', onClose, { once: true });
    dialog.returnValue = '';
    dialog.showModal();
  });
}

/**
 * Menampilkan dialog Visi & Misi lengkap kandidat (read-only).
 */
export function openManifestoDialog(candidate, { showTagline = true } = {}) {
  const dialog = document.getElementById('dialog-manifesto');
  const titleEl = document.getElementById('dialog-manifesto-title');
  const bodyEl = document.getElementById('dialog-manifesto-body');
  const num = String(candidate.number).padStart(2, '0');
  const accent = sanitizeHexColor(candidate.accentColor, '#1d4ed8');

  titleEl.textContent = `Visi & Misi — Paslon ${num}`;
  bodyEl.replaceChildren(
    el(
      'div',
      { className: 'confirm-cand-box', style: { '--cand-accent': accent } },
      el('img', {
        src: sanitizeImageUrl(candidate.photoUrl, ''),
        alt: `Pasangan Calon ${num}: ${candidate.ketuaName} dan ${candidate.wakilName}`,
        width: '112',
        height: '74',
      }),
      el(
        'div',
        { className: 'cand-pair' },
        el(
          'div',
          null,
          el('span', { className: 'cand-person-role' }, 'Calon Ketua OSIS'),
          el('span', { className: 'cand-person-name' }, candidate.ketuaName),
          el('span', { className: 'cand-person-class' }, `(${candidate.ketuaClass})`),
        ),
        el(
          'div',
          null,
          el('span', { className: 'cand-person-role' }, 'Calon Wakil Ketua OSIS'),
          el('span', { className: 'cand-person-name' }, candidate.wakilName),
          el('span', { className: 'cand-person-class' }, `(${candidate.wakilClass})`),
        ),
      ),
    ),
    showTagline && candidate.tagline
      ? el('p', { className: 'cand-tagline' }, `“${candidate.tagline}”`)
      : null,
    el(
      'div',
      null,
      el('h2', { style: { fontSize: '1rem', marginBottom: '0.35rem' } }, 'Visi'),
      el('p', { style: { marginBottom: '0' } }, candidate.vision || '—'),
    ),
    el(
      'div',
      null,
      el('h2', { style: { fontSize: '1rem', marginBottom: '0.4rem' } }, 'Misi'),
      el(
        'ol',
        { style: { paddingInlineStart: '1.25rem', display: 'grid', gap: '0.4rem', margin: '0' } },
        ...(candidate.missions || []).map((item) => el('li', null, item)),
      ),
    ),
  );

  dialog.returnValue = '';
  dialog.showModal();
}

/**
 * Dialog konfirmasi suara bersama untuk Mode Bilik Suara dan Mode E-Voting.
 * Memastikan tidak ada listener ganda, tombol terkunci saat submit, dan returnValue selalu direset.
 */
let voteConfirmWired = false;
let voteConfirmBusy = false;
let voteConfirmHandler = null;

export function openVoteConfirmDialog(candidate, fallbackPhotoUrl, onConfirm) {
  const dialog = document.getElementById('dialog-vote-confirm');
  const body = document.getElementById('dialog-vote-body');
  const errBox = document.getElementById('dialog-vote-error');
  const cancelBtn = document.getElementById('btn-vote-cancel');
  const submitBtn = document.getElementById('btn-vote-submit');

  if (!voteConfirmWired) {
    voteConfirmWired = true;
    cancelBtn.addEventListener('click', () => {
      if (!voteConfirmBusy) dialog.close('cancel');
    });
    dialog.addEventListener('cancel', (e) => {
      if (voteConfirmBusy) e.preventDefault();
    });
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      if (!voteConfirmBusy) voteConfirmHandler = null;
    });
    submitBtn.addEventListener('click', async () => {
      if (voteConfirmBusy || typeof voteConfirmHandler !== 'function') return;
      const run = voteConfirmHandler;
      voteConfirmBusy = true;
      cancelBtn.disabled = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Menyimpan suara…';
      errBox.hidden = true;
      try {
        await run();
        voteConfirmBusy = false;
        voteConfirmHandler = null;
        dialog.close('submitted');
      } catch (err) {
        voteConfirmBusy = false;
        cancelBtn.disabled = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Ya, Saya Yakin Memilih';
        errBox.textContent = err?.message || 'Gagal menyimpan suara. Silakan coba lagi.';
        errBox.hidden = false;
      }
    });
  }

  voteConfirmHandler = onConfirm;
  const num = String(candidate.number).padStart(2, '0');
  const accent = sanitizeHexColor(candidate.accentColor, '#1d4ed8');
  const photo = sanitizeImageUrl(candidate.photoUrl, fallbackPhotoUrl || '');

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
      el('img', {
        src: photo,
        alt: `Pasangan Calon ${num}: ${candidate.ketuaName} dan ${candidate.wakilName}`,
        width: '112',
        height: '74',
      }),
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
