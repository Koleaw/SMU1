(() => {
  const root = document.documentElement;
  const params = new URLSearchParams(window.location.search);
  const forcedReplay = params.get('intro') === 'replay' || params.get('intro') === 'slow';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const saveData = Boolean(connection && connection.saveData);
  let bootstrap = 'armed';

  try {
    if (root.dataset.v2PageBootstrap === 'arrival') {
      if (root.dataset.v2PageVariant === 'calm' && !reducedMotion && !saveData) {
        root.dataset.v2ImmediateEntry = 'true';
      }
      window.sessionStorage.setItem(entrySessionKey, 'seen');
      bootstrap = 'static';
    } else if (window.location.hash) {
      window.sessionStorage.setItem(entrySessionKey, 'seen');
      bootstrap = 'skipped';
    } else if (reducedMotion || saveData) {
      window.sessionStorage.setItem(entrySessionKey, 'seen');
      bootstrap = 'static';
    } else {
      const alreadySeen = window.sessionStorage.getItem(entrySessionKey) === 'seen';
      if (!forcedReplay && root.dataset.v2EntryEnabled === 'public') {
        window.sessionStorage.setItem(entrySessionKey, 'seen');
        root.dataset.v2ImmediateEntry = 'true';
        bootstrap = 'static';
      } else if (!forcedReplay && alreadySeen) {
        bootstrap = 'static';
      } else {
        window.sessionStorage.setItem(entrySessionKey, 'seen');
      }
    }
  } catch {
    bootstrap = 'fail-open';
  }

  root.dataset.v2EntryBootstrap = bootstrap;
  root.dataset.v2MotionState = bootstrap;
  if (bootstrap !== 'armed') return;

  root.classList.add('v2-entry-js');
  root.classList.add('v2-entry-scroll-locked');
  root.dataset.v2ScrollLocked = 'true';
  window.__smu1EntryFailSafe = window.setTimeout(() => {
    root.dataset.v2EntryBootstrap = 'fail-open';
    root.dataset.v2MotionState = 'fail-open';
    const motionRoot = document.querySelector('[data-v2-motion-root]');
    const entryRoot = document.querySelector('[data-v2-entry-root]');
    const header = document.querySelector('[data-home-v2-header]');
    if (motionRoot instanceof HTMLElement) {
      motionRoot.dataset.v2MotionState = 'fail-open';
      motionRoot.dataset.v2MotionStatic = 'true';
      motionRoot.dataset.v2CriticalStatus = 'controller-timeout';
      motionRoot.querySelectorAll('[data-v2-reveal]').forEach((element) => {
        if (element instanceof HTMLElement) element.dataset.v2RevealState = 'visible';
      });
      motionRoot.dispatchEvent(new CustomEvent('v2:entry-opening', {
        detail: { state: 'fail-open' }
      }));
    }
    if (entryRoot instanceof HTMLElement) entryRoot.dataset.v2EntryState = 'opening';
    if (header instanceof HTMLElement) header.classList.add('is-ready');

    window.__smu1EntryFailSafeCleanup = window.setTimeout(() => {
      delete root.dataset.v2ScrollLocked;
      delete root.dataset.v2EntryLock;
      root.classList.remove('v2-entry-js', 'v2-entry-scroll-locked');
      if (motionRoot instanceof HTMLElement) {
        motionRoot.dataset.v2EntrySettled = 'true';
        delete motionRoot.dataset.v2ScrollLocked;
        motionRoot.dispatchEvent(new CustomEvent('v2:entry-done', {
          detail: { state: 'fail-open' }
        }));
      }
      if (entryRoot instanceof HTMLElement) entryRoot.dataset.v2EntryState = 'fail-open';
      document.body?.classList.remove('v2-entry-scroll-locked');
      if (document.body) delete document.body.dataset.v2EntryLock;
    }, 800);
  }, 3900);
})();
