/**
 * Pembuat elemen kartu pemilih (pratinjau & cetak A4 2×5 atau 2×4 per halaman).
 */

import { el } from './dom.js';

export function buildVoterCardElement(voter, settings) {
  const schoolName = settings?.schoolName || 'SMPN 1 Bandar Seikijang';
  const period = settings?.period || '2027';

  return el(
    'article',
    { className: 'voter-card' },
    el(
      'div',
      { className: 'voter-card-head' },
      el(
        'div',
        { className: 'voter-card-head-left' },
        el('img', { src: './logo.png', alt: '', className: 'voter-card-logo', 'aria-hidden': 'true' }),
        el('strong', null, `Kartu Pemilih · OSIS ${period}`),
      ),
      el('span', null, schoolName),
    ),
    el(
      'div',
      { className: 'voter-card-body' },
      el(
        'div',
        null,
        el('span', { className: 'voter-card-label' }, 'Nama Lengkap'),
        el('div', { className: 'voter-card-name' }, voter.name),
      ),
      el(
        'div',
        { className: 'voter-card-nisn-box' },
        el(
          'div',
          null,
          el('span', { className: 'voter-card-label' }, 'NISN (10 Digit)'),
          el('span', { className: 'voter-card-nisn' }, voter.nisn),
        ),
        el('span', { className: 'voter-card-class' }, voter.className || 'Umum'),
      ),
    ),
    el(
      'div',
      { className: 'voter-card-foot' },
      el('span', null, 'Masukkan NISN di bilik suara · Berlaku 1× pilih'),
      el('span', null, `PEMIRA ${period}`),
    ),
  );
}

/**
 * Mengisi #print-sheet-root dengan seluruh kartu pemilih terpilih lalu memicu dialog cetak browser.
 */
export function printVoterCards(voters, settings, perPage = 10) {
  const root = document.getElementById('print-sheet-root');
  if (!root || !voters.length) return;

  const gridClass = perPage === 8 ? 'print-grid print-grid--8' : 'print-grid print-grid--10';
  const fragment = document.createDocumentFragment();
  const grid = el('div', { className: gridClass });

  for (const voter of voters) {
    grid.append(buildVoterCardElement(voter, settings));
  }
  fragment.append(grid);
  root.replaceChildren(fragment);
  root.setAttribute('aria-hidden', 'false');

  const cleanup = () => {
    root.replaceChildren();
    root.setAttribute('aria-hidden', 'true');
  };

  window.addEventListener('afterprint', cleanup, { once: true });
  requestAnimationFrame(() => {
    window.print();
  });
}
