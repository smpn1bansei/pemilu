/**
 * Titik masuk aplikasi PEMIRA OSIS 2027.
 * Mengatur routing berbasis hash (aman di subpath GitHub Pages),
 * penguncian rute saat bilik polling aktif, status header, dan siklus store.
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
} from './views/polling.js';
import { renderQuickCountView, resetQuickCountRenderCache } from './views/quick-count.js';
import { initAdminView, renderAdminView } from './views/admin.js';

const ROUTES = ['dashboard', 'polling', 'quick-count', 'admin'];
let currentRoute = 'dashboard';

const viewEls = {
  dashboard: document.getElementById('view-dashboard'),
  polling: document.getElementById('view-polling'),
  'quick-count': document.getElementById('view-quick-count'),
  admin: document.getElementById('view-admin'),
};

function parseRouteFromHash() {
  const raw = (window.location.hash || '#/dashboard').replace(/^#\/?/, '').split('?')[0].toLowerCase();
  return ROUTES.includes(raw) ? raw : 'dashboard';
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
  footerCopy.textContent = `Panitia Pemilihan OSIS Periode ${period} · ${school} · LUBER JURDIL.`;

  if (state.mode === 'firebase') {
    badge.className = 'status-pill status-pill--live';
    badgeLabel.textContent = 'Firebase · Live';
  } else {
    badge.className = 'status-pill status-pill--demo';
    badgeLabel.textContent = 'Mode Demo Lokal';
  }

  const isQuickCount = state.settings?.votingMode === 'quickcount';
  document.querySelectorAll('.nav-link[data-route]').forEach((link) => {
    const r = link.dataset.route;
    if (r === currentRoute) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');

    const inactive =
      (r === 'polling' && isQuickCount) ||
      (r === 'quick-count' && !isQuickCount);
    link.classList.toggle('nav-link--inactive', inactive);
    if (inactive) {
      link.title =
        r === 'polling'
          ? 'Mode Bilik Polling sedang nonaktif (Quick Count aktif)'
          : 'Mode Quick Count sedang nonaktif (Bilik Polling aktif)';
    } else {
      link.removeAttribute('title');
    }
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
  } else if (currentRoute === 'polling') {
    renderPollingView(viewEls.polling, state);
  } else if (currentRoute === 'quick-count') {
    renderQuickCountView(viewEls['quick-count'], state);
  } else if (currentRoute === 'admin') {
    renderAdminView(viewEls.admin, state);
  }
}

function handleRouteChange() {
  const target = parseRouteFromHash();

  // Cegah siswa meninggalkan bilik suara melalui tombol Back browser atau sunting hash URL
  if (isKioskActive() && target !== 'polling') {
    history.replaceState(null, '', '#/polling');
    requestExitKiosk(() => {
      window.location.hash = `#/${target}`;
    });
    return;
  }

  const changed = target !== currentRoute;
  currentRoute = target;
  if (changed && currentRoute === 'polling') {
    resetPollingRenderCache();
  }
  if (changed && currentRoute === 'quick-count') {
    resetQuickCountRenderCache();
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
    btn.title = active ? 'Keluar Layar Penuh' : 'Layar Penuh';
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
