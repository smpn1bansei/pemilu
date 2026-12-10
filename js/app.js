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
import { initAdminView, renderAdminView } from './views/admin.js';

const ROUTES = ['dashboard', 'polling', 'admin'];
let currentRoute = 'dashboard';

const viewEls = {
  dashboard: document.getElementById('view-dashboard'),
  polling: document.getElementById('view-polling'),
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
  const school = state.settings?.schoolName || 'SMA Negeri Nusantara';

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

  document.querySelectorAll('.nav-link[data-route]').forEach((link) => {
    if (link.dataset.route === currentRoute) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function renderActiveView(state) {
  setVotersSubscriptionActive(currentRoute === 'admin' && Boolean(state.user));
  for (const r of ROUTES) {
    viewEls[r].hidden = r !== currentRoute;
  }
  updateHeader(state);

  if (currentRoute === 'dashboard') {
    renderDashboardView(viewEls.dashboard, state);
  } else if (currentRoute === 'polling') {
    renderPollingView(viewEls.polling, state);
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
  renderActiveView(getState());
  if (changed && !isKioskActive()) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

async function bootstrap() {
  initModernPolyfills();
  initDialogLightDismissFallback();
  initValidationAriaSync();
  initPollingView();
  initAdminView();

  if (!window.location.hash) {
    history.replaceState(null, '', '#/dashboard');
  }
  currentRoute = parseRouteFromHash();

  window.addEventListener('hashchange', handleRouteChange);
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
