/**
 * Titik masuk aplikasi PEMIRA OSIS 2027.
 * Mengatur routing berbasis hash (aman di subpath GitHub Pages),
 * pembaruan judul halaman SPA, penguncian rute saat Mode Bilik Suara aktif,
 * status header, dan siklus store.
 */

import { getState, initStore, setVotersSubscriptionActive, subscribe } from './store.js';
import {
  initDialogLightDismissFallback,
  initModernPolyfills,
  initValidationAriaSync,
} from './utils/dom.js';
import { renderDashboardView } from './views/dashboard.js';
import {
  initPollingView,
  isKioskActive,
  renderPollingView,
  requestExitKiosk,
  resetPollingRenderCache,
} from './views/bilik-suara.js';
import { renderEvotingView, resetEvotingRenderCache } from './views/e-voting.js';
import { initAdminView, renderAdminView } from './views/admin.js';

const ROUTES = ['dashboard', 'bilik-suara', 'e-voting', 'admin'];
const ROUTE_TITLES = {
  dashboard: 'Beranda',
  'bilik-suara': 'Bilik Suara',
  'e-voting': 'E-Voting',
  admin: 'Panel Admin',
};

let currentRoute = 'dashboard';

const viewEls = {
  dashboard: document.getElementById('view-dashboard'),
  'bilik-suara': document.getElementById('view-bilik-suara'),
  'e-voting': document.getElementById('view-e-voting'),
  admin: document.getElementById('view-admin'),
};

function parseRouteFromHash() {
  const raw = (window.location.hash || '#/dashboard').replace(/^#\/?/, '').split('?')[0].toLowerCase();
  if (raw === 'polling') return 'bilik-suara';
  return ROUTES.includes(raw) ? raw : 'dashboard';
}

function updateDocumentTitle(state) {
  const period = state.settings?.period || '2027';
  const school = state.settings?.schoolName || 'SMPN 1 Bandar Seikijang';
  const pageLabel = ROUTE_TITLES[currentRoute] || 'Beranda';
  document.title = `${pageLabel} | PEMIRA OSIS ${period} — ${school}`;
}

function updateHeader(state) {
  const titleEl = document.getElementById('header-brand-title');
  const schoolEl = document.getElementById('header-school-name');
  const footerCopy = document.getElementById('footer-copy');
  const badge = document.getElementById('connection-badge');
  const badgeLabel = document.getElementById('connection-badge-label');

  const period = state.settings?.period || '2027';
  const school = state.settings?.schoolName || 'SMPN 1 Bandar Seikijang';

  titleEl.textContent = `PEMIRA OSIS ${period}`;
  schoolEl.textContent = school;
  footerCopy.textContent = `Panitia Pemilihan OSIS Periode ${period} · ${school}.`;
  updateDocumentTitle(state);

  if (state.mode === 'firebase') {
    badge.className = 'status-pill status-pill--live';
    badgeLabel.textContent = 'Live';
  } else {
    badge.className = 'status-pill status-pill--demo';
    badgeLabel.textContent = 'Mode Demo Lokal';
  }

  const isEvoting = state.settings?.votingMode === 'evoting';
  document.querySelectorAll('.nav-link[data-route]').forEach((link) => {
    const r = link.dataset.route;
    if (r === currentRoute) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');

    const hideLink =
      (r === 'bilik-suara' && isEvoting) ||
      (r === 'e-voting' && !isEvoting);
    link.hidden = hideLink;
  });
}

function syncOfflineBanner() {
  const banner = document.getElementById('offline-banner');
  if (!banner) return;
  const isFirebase = getState().mode === 'firebase';
  banner.hidden = !isFirebase || navigator.onLine !== false;
}

function renderActiveView(state) {
  setVotersSubscriptionActive(currentRoute === 'admin' && Boolean(state.user));
  for (const r of ROUTES) {
    viewEls[r].hidden = r !== currentRoute;
  }
  updateHeader(state);
  syncOfflineBanner();

  if (currentRoute === 'dashboard') {
    renderDashboardView(viewEls.dashboard, state);
  } else if (currentRoute === 'bilik-suara') {
    renderPollingView(viewEls['bilik-suara'], state);
  } else if (currentRoute === 'e-voting') {
    renderEvotingView(viewEls['e-voting'], state);
  } else if (currentRoute === 'admin') {
    renderAdminView(viewEls.admin, state);
  }
}

function handleRouteChange() {
  const target = parseRouteFromHash();

  // Cegah siswa meninggalkan bilik suara melalui tombol Back browser atau sunting hash URL
  if (isKioskActive() && target !== 'bilik-suara') {
    history.replaceState(null, '', '#/bilik-suara');
    requestExitKiosk(() => {
      window.location.hash = `#/${target}`;
    });
    return;
  }

  const changed = target !== currentRoute;
  currentRoute = target;
  if (changed && currentRoute === 'bilik-suara') {
    resetPollingRenderCache();
  }
  if (changed && currentRoute === 'e-voting') {
    resetEvotingRenderCache();
  }
  renderActiveView(getState());
  if (changed && !isKioskActive()) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function initHeaderFullscreenToggle() {
  const btn = document.getElementById('btn-header-fullscreen');
  const iconEnter = document.getElementById('icon-fs-enter');
  const iconExit = document.getElementById('icon-fs-exit');
  if (!btn) return;

  if (typeof document.documentElement.requestFullscreen !== 'function') {
    btn.hidden = true;
    return;
  }

  const sync = () => {
    const active = Boolean(document.fullscreenElement);
    btn.setAttribute('aria-pressed', String(active));
    btn.setAttribute('aria-label', active ? 'Keluar layar penuh' : 'Masuk layar penuh');
    if (iconEnter) iconEnter.hidden = active;
    if (iconExit) iconExit.hidden = !active;
  };

  btn.addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Abaikan jika browser menolak perubahan fullscreen
    } finally {
      sync();
    }
  });

  document.addEventListener('fullscreenchange', sync);
  sync();
}

async function bootstrap() {
  initModernPolyfills();
  initDialogLightDismissFallback();
  initValidationAriaSync();
  initHeaderFullscreenToggle();
  initPollingView();
  initAdminView();

  if (!window.location.hash) {
    history.replaceState(null, '', '#/dashboard');
  }
  currentRoute = parseRouteFromHash();

  window.addEventListener('hashchange', handleRouteChange);
  window.addEventListener('online', syncOfflineBanner);
  window.addEventListener('offline', syncOfflineBanner);
  window.addEventListener('beforeunload', (e) => {
    if (isKioskActive()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  subscribe((state) => {
    renderActiveView(state);
  });

  await initStore();
}

bootstrap();
