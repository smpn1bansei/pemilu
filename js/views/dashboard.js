/**
 * Halaman Utama (Dashboard): menampilkan Live Progress partisipasi pemilih
 * dan Live Result perolehan suara sesuai toggle pengaturan Admin.
 */

import {
  createSvgIcon,
  el,
  formatClock,
  formatNumber,
  formatPercent,
  openManifestoDialog,
  sanitizeHexColor,
  sanitizeImageUrl,
} from '../utils/dom.js';
import { getDefaultPhotoForNumber } from '../data/defaults.js';

function lockIcon() {
  return createSvgIcon(
    [
      { tag: 'rect', x: '4', y: '11', width: '16', height: '10', rx: '2' },
      { tag: 'path', d: 'M8 11V7a4 4 0 0 1 8 0v4' },
    ],
    22,
  );
}

function buildProgressSection(state) {
  const { settings, progress } = state;
  const visible = Boolean(settings.showLiveProgress);

  const lastTs = Math.max(
    Number(progress?.updatedAt) || 0,
    Number(settings.updatedAt) || 0,
    Number(state.lastUpdated) || 0,
  );

  const header = el(
    'div',
    { className: 'section-header' },
    el('h2', { className: 'section-title' }, 'Live Progress Partisipasi'),
    visible
      ? el(
          'span',
          { className: 'small-text muted tabular' },
          `Pembaruan terakhir: ${formatClock(lastTs)}`,
        )
      : el('span', { className: 'badge' }, 'Disembunyikan'),
  );

  if (!visible) {
    return el(
      'section',
      { className: 'card', 'aria-label': 'Live Progress Partisipasi' },
      header,
      el(
        'div',
        { className: 'sealed-panel' },
        el('div', { className: 'sealed-icon' }, lockIcon()),
        el('h3', null, 'Progres partisipasi sedang dinonaktifkan'),
        el(
          'p',
          null,
          'Panitia menonaktifkan tampilan progres kehadiran pemilih di halaman utama. Aktifkan kembali melalui menu Admin → Pengaturan.',
        ),
      ),
    );
  }

  const totalVoters = Number(progress?.totalVoters) || 0;
  const votedCount = Math.min(Number(progress?.votedCount) || 0, Math.max(totalVoters, Number(progress?.votedCount) || 0));
  const remaining = Math.max(0, totalVoters - votedCount);
  const pctRaw = totalVoters > 0 ? Math.min(100, (votedCount / totalVoters) * 100) : 0;

  return el(
    'section',
    { className: 'card', 'aria-label': 'Live Progress Partisipasi' },
    header,
    el(
      'div',
      { className: 'metrics-grid' },
      el(
        'div',
        { className: 'metric-card' },
        el('span', { className: 'metric-label' }, 'Total Pemilih (DPT)'),
        el('div', { className: 'metric-value tabular' }, formatNumber(totalVoters)),
      ),
      el(
        'div',
        { className: 'metric-card' },
        el('span', { className: 'metric-label' }, 'Sudah Memilih'),
        el('div', { className: 'metric-value tabular' }, formatNumber(votedCount)),
      ),
      el(
        'div',
        { className: 'metric-card' },
        el('span', { className: 'metric-label' }, 'Belum Memilih'),
        el('div', { className: 'metric-value tabular' }, formatNumber(remaining)),
      ),
      el(
        'div',
        { className: 'metric-card metric-card--accent' },
        el('span', { className: 'metric-label' }, 'Partisipasi'),
        el('div', { className: 'metric-value tabular' }, formatPercent(votedCount, totalVoters)),
      ),
    ),
    el(
      'div',
      {
        className: 'progress-track progress-track--lg',
        role: 'progressbar',
        'aria-label': 'Persentase partisipasi pemilih',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': pctRaw.toFixed(1),
      },
      el('div', {
        className: 'progress-fill',
        style: { inlineSize: `${pctRaw.toFixed(2)}%` },
      }),
    ),
    el(
      'div',
      { className: 'row-between small-text muted', style: { marginTop: '0.55rem' } },
      el('span', { className: 'tabular' }, `${formatNumber(votedCount)} dari ${formatNumber(totalVoters)} siswa telah menyalurkan hak suara.`),
      el('span', null, state.mode === 'firebase' ? 'Sinkronisasi real-time aktif' : 'Sinkron otomatis antar tab (Mode Demo)'),
    ),
  );
}

function buildCandidateCard(candidate, { showVotes, showTagline, showManifesto, votes, totalVotes, leadLabel }) {
  const num = String(candidate.number).padStart(2, '0');
  const accent = sanitizeHexColor(candidate.accentColor, '#1d4ed8');
  const photo = sanitizeImageUrl(candidate.photoUrl, getDefaultPhotoForNumber(candidate.number, accent));
  const pctRaw = totalVotes > 0 ? (votes / totalVotes) * 100 : 0;

  return el(
    'article',
    {
      className: `result-card${leadLabel ? ' result-card--leading' : ''}`,
      style: { '--cand-accent': accent },
    },
    el(
      'div',
      { className: 'cand-media' },
      el('img', {
        src: photo,
        alt: `Pasangan Calon nomor urut ${num}: ${candidate.ketuaName} dan ${candidate.wakilName}`,
        loading: 'lazy',
      }),
      el('span', { className: 'cand-number-chip tabular', 'aria-label': `Nomor urut ${num}` }, num),
      leadLabel ? el('span', { className: 'badge badge--lead cand-lead-chip' }, leadLabel) : null,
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
          el('span', { className: 'cand-person-name' }, candidate.ketuaName),
          el('span', { className: 'cand-person-class' }, candidate.ketuaClass),
        ),
        el(
          'div',
          null,
          el('span', { className: 'cand-person-role' }, 'Calon Wakil Ketua OSIS'),
          el('span', { className: 'cand-person-name' }, candidate.wakilName),
          el('span', { className: 'cand-person-class' }, candidate.wakilClass),
        ),
      ),
      showTagline && candidate.tagline ? el('p', { className: 'cand-tagline' }, `“${candidate.tagline}”`) : null,
      showVotes
        ? el(
            'div',
            { className: 'cand-tally' },
            el(
              'div',
              { className: 'cand-tally-top' },
              el('span', { className: 'cand-pct tabular' }, formatPercent(votes, totalVotes)),
              el('span', { className: 'cand-votes tabular' }, `${formatNumber(votes)} suara`),
            ),
            el(
              'div',
              { className: 'cand-bar-track', 'aria-hidden': 'true' },
              el('div', { className: 'cand-bar-fill', style: { inlineSize: `${pctRaw.toFixed(2)}%` } }),
            ),
          )
        : null,
      showManifesto
        ? el(
            'div',
            { style: { marginTop: showVotes ? '0.3rem' : 'auto', paddingTop: showVotes ? '0' : '0.4rem' } },
            el(
              'button',
              {
                type: 'button',
                className: 'btn btn--secondary btn--sm btn--block',
                onClick: () => openManifestoDialog(candidate, { showTagline }),
              },
              'Lihat Visi & Misi',
            ),
          )
        : null,
    ),
  );
}

function buildResultsSection(state) {
  const { settings, candidates, tallies } = state;
  const visible = Boolean(settings.showLiveResult);
  const showTagline = settings.showCandidateTagline !== false;
  const showManifesto = settings.showCandidateVisionMission !== false;

  if (!visible) {
    return el(
      'div',
      { className: 'stack-lg' },
      el(
        'section',
        { className: 'card', 'aria-label': 'Live Result Perolehan Suara' },
        el(
          'div',
          { className: 'section-header' },
          el('h2', { className: 'section-title' }, 'Live Result Perolehan Suara'),
          el('span', { className: 'badge' }, 'Tertutup Sementara'),
        ),
        el(
          'div',
          { className: 'sealed-panel' },
          el('div', { className: 'sealed-icon' }, lockIcon()),
          el('h3', null, 'Hasil perolehan suara sedang disembunyikan'),
          el(
            'p',
            null,
            'Kotak suara digital tetap berjalan dan mencatat suara secara rahasia. Perolehan suara dapat ditampilkan sewaktu-waktu oleh panitia melalui menu Admin → Pengaturan.',
          ),
        ),
      ),
      el(
        'section',
        { 'aria-label': 'Daftar Pasangan Calon' },
        el(
          'div',
          { className: 'section-header' },
          el('h2', { className: 'section-title' }, 'Pasangan Calon Periode ' + (settings.period || '2027')),
          el('span', { className: 'small-text muted' }, `${candidates.length} pasangan calon resmi`),
        ),
        el(
          'div',
          { className: 'candidates-grid' },
          ...candidates.map((cand) =>
            buildCandidateCard(cand, {
              showVotes: false,
              showTagline,
              showManifesto,
              votes: 0,
              totalVotes: 0,
              leadLabel: '',
            }),
          ),
        ),
      ),
    );
  }

  const voteMap = new Map();
  let totalVotes = 0;
  let maxVotes = 0;
  for (const cand of candidates) {
    const count = Number(tallies?.[cand.id]) || 0;
    voteMap.set(cand.id, count);
    totalVotes += count;
    if (count > maxVotes) maxVotes = count;
  }
  const leaders = maxVotes > 0 ? candidates.filter((c) => voteMap.get(c.id) === maxVotes) : [];
  const leadText = leaders.length === 1 ? 'Unggul Sementara' : leaders.length > 1 ? 'Imbang Teratas' : '';

  return el(
    'section',
    { className: 'card', 'aria-label': 'Live Result Perolehan Suara' },
    el(
      'div',
      { className: 'section-header' },
      el('h2', { className: 'section-title' }, 'Live Result Perolehan Suara'),
      el('span', { className: 'badge badge--success tabular' }, `Total suara masuk: ${formatNumber(totalVotes)}`),
    ),
    el(
      'div',
      { className: 'stacked-bar', 'aria-hidden': 'true' },
      ...candidates.map((cand) => {
        const count = voteMap.get(cand.id) || 0;
        const pct = totalVotes > 0 ? (count / totalVotes) * 100 : 0;
        return el('div', {
          className: 'stacked-segment',
          style: {
            inlineSize: `${pct.toFixed(2)}%`,
            backgroundColor: sanitizeHexColor(cand.accentColor, '#1d4ed8'),
          },
          title: `Paslon ${String(cand.number).padStart(2, '0')}: ${formatNumber(count)} suara (${formatPercent(count, totalVotes)})`,
        });
      }),
    ),
    el(
      'div',
      { className: 'candidates-grid' },
      ...candidates.map((cand) => {
        const count = voteMap.get(cand.id) || 0;
        const isLeader = maxVotes > 0 && count === maxVotes;
        return buildCandidateCard(cand, {
          showVotes: true,
          showTagline,
          showManifesto,
          votes: count,
          totalVotes,
          leadLabel: isLeader ? leadText : '',
        });
      }),
    ),
  );
}

export function renderDashboardView(container, state) {
  if (!state.ready || !state.settings) {
    container.replaceChildren(
      el(
        'div',
        { className: 'container' },
        el('div', { className: 'card muted' }, 'Memuat dashboard pemilihan…'),
      ),
    );
    return;
  }

  const { settings } = state;
  const isQuickCount = settings.votingMode === 'quickcount';
  const pollingStatusBadge = settings.pollingOpen
    ? el(
        'span',
        { className: 'status-pill status-pill--live' },
        el('span', { className: 'status-dot', 'aria-hidden': 'true' }),
        isQuickCount ? 'Quick Count Dibuka' : 'Pemungutan Suara Dibuka',
      )
    : el(
        'span',
        { className: 'status-pill status-pill--closed' },
        el('span', { className: 'status-dot', 'aria-hidden': 'true' }),
        'Pemungutan Suara Ditutup',
      );

  const wrapper = el(
    'div',
    { className: 'container stack-lg' },
    state.error
      ? el('div', { className: 'inline-alert inline-alert--warn', role: 'alert' }, state.error)
      : null,
    state.mode === 'demo'
      ? el(
          'div',
          { className: 'inline-alert inline-alert--info' },
          el(
            'div',
            null,
            el('strong', null, 'Mode Demo Lokal aktif. '),
            'Semua fitur sudah bisa langsung diuji di browser ini (sinkron antar tab). Untuk menghubungkan ke Firebase, isi ',
            el('code', null, 'js/firebase-config.js'),
            ' atau buka tab ',
            el('a', { href: '#/admin' }, 'Admin → Setup Firebase'),
            '.',
          ),
        )
      : null,
    el(
      'header',
      { className: 'hero-panel' },
      el(
        'div',
        null,
        el(
          'div',
          { className: 'row-wrap' },
          el('span', { className: 'badge badge--brand' }, `Periode ${settings.period || '2027'}`),
          pollingStatusBadge,
          el('span', { className: 'badge' }, isQuickCount ? 'Mode: Quick Count' : 'Mode: Bilik Polling'),
        ),
        el('h1', { className: 'hero-title' }, settings.title || 'Pemilihan Ketua & Wakil Ketua OSIS 2027'),
        el(
          'p',
          { className: 'hero-subtitle' },
          `${settings.schoolName || 'SMPN 1 Bandar Seikijang'} · ${
            isQuickCount
              ? 'Mode Quick Count aktif — siswa dapat langsung memilih menggunakan 10 digit NISN.'
              : 'Pantauan langsung pemungutan suara di bilik TPS sekolah.'
          }`,
        ),
      ),
    ),
    buildProgressSection(state),
    buildResultsSection(state),
  );

  container.replaceChildren(wrapper);
}
