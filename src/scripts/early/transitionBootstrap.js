(() => {
  const root = document.documentElement;
  const key = 'smu1:page-transition:v2';
  const entryKey = 'smu1:entry-intro:v2';
  const tabKey = 'smu1:browser-tab:v1';
  const tabNameMarker = '__smu1_browser_tab_v1__:';
  const ttl = 20000;
  const labelLimit = 80;
  const rootIdPattern = /^[a-z\d][a-z\d-]{0,119}$/;
  const exactTarget = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  let state = 'static';
  let reason = 'no-token';

  const sanitizeLabel = (value) => Array.from(
    String(value ?? '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  ).slice(0, labelLimit).join('');
  const normalizeBase = (value) => {
    let pathname = '/';
    try { pathname = new URL(String(value || '/'), window.location.origin).pathname; }
    catch { pathname = '/'; }
    if (!pathname.startsWith('/')) pathname = `/${pathname}`;
    return pathname.endsWith('/') ? pathname : `${pathname}/`;
  };
  const routeWithinBase = (pathname, base) => {
    if (base === '/') return pathname || '/';
    const rootWithoutSlash = base.slice(0, -1);
    if (pathname === rootWithoutSlash || pathname === base) return '/';
    if (!pathname.startsWith(base)) return null;
    return `/${pathname.slice(base.length)}`;
  };
  const normalizeLogicalPath = (value) => {
    const raw = String(value || '/');
    const pathname = raw.startsWith('/') ? raw : `/${raw}`;
    if (pathname === '/') return '/';
    if (pathname === '/404/' || pathname === '/404.html/' || pathname === '/404.html') {
      return '/404.html';
    }
    if (/\.[a-z\d]{1,12}\/?$/i.test(pathname)) return pathname.replace(/\/$/, '');
    return pathname.endsWith('/') ? pathname : `${pathname}/`;
  };
  const validPathname = (value) => typeof value === 'string'
    && value.startsWith('/')
    && !/[?#]/.test(value)
    && normalizeLogicalPath(value) === value;
  const validRoot = (value) => value === null
    || (typeof value === 'string' && rootIdPattern.test(value));
  const record = (value) => value && typeof value === 'object' && !Array.isArray(value);

  delete root.dataset.v2PageVariant;
  delete root.dataset.v2PageNavigationId;
  delete root.dataset.v2PageFromRoot;
  delete root.dataset.v2PageToRoot;
  delete root.dataset.v2PageTransitionLabel;
  delete root.dataset.v2PageHandoffConsumed;

  try {
    // sessionStorage may be cloned into a newly opened tab. window.name
    // is browsing-context-local, so matching IDs keep a handoff bound to
    // the tab which initiated it.
    const markerPattern = /(?:^|\|)__smu1_browser_tab_v1__:([a-z\d-]+)$/i;
    const currentName = String(window.name || '');
    const nameMatch = currentName.match(markerPattern);
    const nameId = nameMatch ? nameMatch[1] : '';
    const storedId = window.sessionStorage.getItem(tabKey) || '';
    if (!nameId || nameId !== storedId) {
      let tabId = '';
      try {
        tabId = typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      } catch {
        tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      }
      const preservedName = currentName.replace(markerPattern, '');
      window.name = `${preservedName}${preservedName ? '|' : ''}${tabNameMarker}${tabId}`;
      window.sessionStorage.setItem(tabKey, tabId);
      window.sessionStorage.removeItem(entryKey);
      window.sessionStorage.removeItem(key);
    }

    const raw = window.sessionStorage.getItem(key);
    if (raw) {
      // Every observed record is one-shot, including malformed, stale or
      // target-mismatched records.
      window.sessionStorage.removeItem(key);
      state = 'fail-open';
      reason = 'invalid-token';
      try {
        const token = JSON.parse(raw);
        const age = Date.now() - Number(token && token.timestamp);
        const normalizedBase = normalizeBase(v2BasePath);
        const currentWithinBase = routeWithinBase(window.location.pathname, normalizedBase);
        const currentLogicalPath = currentWithinBase === null
          ? null
          : normalizeLogicalPath(currentWithinBase);
        const validVariant = token && (token.variant === 'h3' || token.variant === 'calm');
        const validNavigationId = token
          && typeof token.navigationId === 'string'
          && token.navigationId.length > 0
          && token.navigationId.length <= 128
          && token.navigationId === token.nonce;
        const validEndpoints = token
          && record(token.from)
          && record(token.to)
          && validPathname(token.from.pathname)
          && validPathname(token.to.pathname)
          && token.from.pathname !== token.to.pathname
          && validRoot(token.from.rootSectionId)
          && validRoot(token.to.rootSectionId)
          && token.to.pathname === currentLogicalPath;
        const sanitizedLabel = sanitizeLabel(token && token.label);
        const validCalmLabel = token && token.calmLabel === undefined
          ? true
          : typeof token.calmLabel === 'string'
            && sanitizeLabel(token.calmLabel) === token.calmLabel;
        const validH3 = token && token.variant !== 'h3'
          ? true
          : Boolean(
              token
              && typeof token.label === 'string'
              && sanitizedLabel
              && sanitizedLabel === token.label
              && typeof token.from.rootSectionId === 'string'
              && typeof token.to.rootSectionId === 'string'
              && token.from.rootSectionId !== token.to.rootSectionId
            );
        const validCalm = token && token.variant !== 'calm'
          ? true
          : Boolean(token && token.label === '' && validCalmLabel);
        const validShape = token
          && token.version === 2
          && validVariant
          && typeof token.target === 'string'
          && typeof token.timestamp === 'number'
          && Number.isFinite(age)
          && validNavigationId
          && validEndpoints
          && validH3
          && validCalm;

        if (!validShape) {
          reason = 'invalid-token';
        } else if (age < -1000 || age > ttl) {
          reason = 'stale-token';
        } else if (token.target !== exactTarget) {
          reason = 'target-mismatch';
        } else {
          state = 'arrival';
          reason = 'valid-token';
          root.dataset.v2PageVariant = token.variant;
          root.dataset.v2PageNavigationId = token.navigationId;
          root.dataset.v2PageFromRoot = token.from.rootSectionId || '';
          root.dataset.v2PageToRoot = token.to.rootSectionId || '';
          root.dataset.v2PageTransitionLabel = token.variant === 'h3'
            ? sanitizedLabel
            : '';
          root.dataset.v2PageHandoffConsumed = 'true';
        }
      } catch {
        reason = 'invalid-token';
      }
    }
  } catch {
    state = 'fail-open';
    reason = 'storage-error';
  }

  root.dataset.v2PageBootstrap = state;
  root.dataset.v2PageBootstrapReason = reason;
  root.dataset.v2PageState = state;

  if (state === 'arrival') {
    const variant = root.dataset.v2PageVariant;
    const bootstrapOverlay = document.createElement('div');
    bootstrapOverlay.className = variant === 'calm'
      ? 'v2-page-transition-bootstrap v2-page-transition-bootstrap--calm'
      : 'v2-page-transition-bootstrap';
    bootstrapOverlay.dataset.v2PageBootstrapOverlay = '';
    bootstrapOverlay.setAttribute('aria-hidden', 'true');
    bootstrapOverlay.inert = true;

    if (variant === 'h3') {
      const bootstrapShell = document.createElement('div');
      const bootstrapLabel = document.createElement('p');
      bootstrapShell.className = 'v2-page-transition-bootstrap__shell';
      bootstrapLabel.className = 'v2-page-transition-bootstrap__label';
      bootstrapLabel.textContent = root.dataset.v2PageTransitionLabel || '';
      bootstrapShell.append(bootstrapLabel);
      bootstrapOverlay.append(bootstrapShell);
    }
    root.append(bootstrapOverlay);

    window.__smu1PageTransitionFailSafe = window.setTimeout(() => {
      const current = root.dataset.v2PageState;
      if (root.dataset.v2PageBootstrap !== 'arrival'
        || (current !== 'arrival' && current !== 'waiting')) return;

      const detail = {
        state: 'fail-open',
        reason: 'controller-timeout',
        variant: root.dataset.v2PageVariant || null,
        navigationId: root.dataset.v2PageNavigationId || null
      };
      root.dataset.v2PageBootstrap = 'fail-open';
      root.dataset.v2PageBootstrapReason = 'controller-timeout';
      root.dataset.v2PageState = 'fail-open';
      root.classList.remove('v2-page-transition-locked');
      delete root.dataset.v2PageLock;
      document.querySelector('[data-v2-page-bootstrap-overlay]')?.remove();
      const overlay = document.querySelector('[data-v2-page-transition]');
      if (overlay instanceof HTMLElement) {
        overlay.dataset.v2PageState = 'fail-open';
        overlay.dataset.v2PageFailure = 'controller-timeout';
        overlay.dataset.v2PageSettled = 'true';
        delete overlay.dataset.v2PageLock;
      }
      document.dispatchEvent(new CustomEvent('v2:page-revealing', { detail }));
      document.dispatchEvent(new CustomEvent('v2:page-done', { detail }));
    }, 1600);
  }
})();
