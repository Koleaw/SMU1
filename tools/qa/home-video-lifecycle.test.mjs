import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import ts from 'typescript';

const source = await fs.readFile(new URL('../../src/scripts/homeFinalVideo.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
const { initializeHomeFinalVideo } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

// Exercise the actual lifecycle without requiring a visible optional menu.
const fixture = ({
  reduced = false, saveData = false, effectiveType = '4g', hidden = false,
  reject = false, controls = 0, deferPlaying = false
} = {}) => {
  const saved = new Map(['window', 'document', 'navigator', 'matchMedia', 'innerHeight', 'IntersectionObserver']
    .map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const timers = new Set();
  const win = new EventTarget();
  Object.assign(win, {
    setTimeout(callback, milliseconds) {
      const id = setTimeout(callback, milliseconds); timers.add(id); return id;
    },
    clearTimeout(id) { clearTimeout(id); timers.delete(id); }
  });
  const doc = Object.assign(new EventTarget(), { hidden, documentElement: { dataset: {} } });
  const connection = Object.assign(new EventTarget(), { saveData, effectiveType });
  const hero = { dataset: {}, classList: { toggle() {} }, getBoundingClientRect: () => ({ top: 0, bottom: 768 }) };
  const toggles = Array.from({ length: controls }, () => Object.assign(new EventTarget(), {
    hidden: true, disabled: false, attributes: {}, label: { textContent: '' },
    querySelector() { return this.label; },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; }
  }));
  const video = Object.assign(new EventTarget(), {
    dataset: { hfDesktopSrc: '/hero.mp4', hfMobileSrc: '/hero-mobile.mp4' },
    paused: true, src: '', playCalls: 0, canPlayType: () => 'probably', load() {},
    removeAttribute(name) { if (name === 'src') this.src = ''; },
    pause() { this.paused = true; this.dispatchEvent(new Event('pause')); },
    play() {
      this.playCalls += 1;
      if (reject) return Promise.reject(new DOMException('Autoplay denied', 'NotAllowedError'));
      this.paused = false;
      if (deferPlaying) return new Promise((resolve) => {
        this.completePlay = () => { this.dispatchEvent(new Event('playing')); resolve(); };
      });
      this.dispatchEvent(new Event('playing')); return Promise.resolve();
    }
  });
  let visibility;
  class VisibilityObserver {
    constructor(callback) { visibility = callback; }
    observe() {}
  }
  win.IntersectionObserver = VisibilityObserver;
  const values = {
    window: win, document: doc, navigator: { connection }, innerHeight: 768,
    matchMedia: (query) => Object.assign(new EventTarget(), { matches: query.includes('prefers-reduced-motion') && reduced }),
    IntersectionObserver: VisibilityObserver
  };
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { configurable: true, value });
  const root = {
    querySelector: (selector) => selector === '[data-hf-hero]' ? hero : selector === '[data-hf-hero-video]' ? video : null,
    querySelectorAll: () => toggles, closest: () => null
  };
  initializeHomeFinalVideo(root);
  return {
    hero, video, toggles, document: doc, setVisible: (isIntersecting) => visibility([{ isIntersecting }]),
    setHidden(value) { doc.hidden = value; doc.dispatchEvent(new Event('visibilitychange')); },
    setNetwork(type) { connection.effectiveType = type; connection.dispatchEvent(new Event('change')); },
    cleanup() {
      timers.forEach(clearTimeout);
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  };
};

test('home video initializes without optional controls and pauses outside the first screen', () => {
  const page = fixture();
  try {
    assert.equal(page.video.paused, false);
    assert.equal(page.hero.dataset.hfVideoState, 'playing');
    page.setVisible(false);
    assert.equal(page.video.paused, true);
    page.setVisible(true);
    assert.equal(page.video.paused, false);
    page.document.hidden = true;
    page.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(page.video.paused, true);
    page.document.hidden = false;
    page.document.dispatchEvent(new Event('visibilitychange'));
    assert.equal(page.video.paused, false);
  } finally { page.cleanup(); }
});

test('a background tab starts once on first reveal without another intersection event', () => {
  const page = fixture({ hidden: true });
  try {
    page.setVisible(true);
    assert.equal(page.video.src, '');
    assert.equal(page.video.playCalls, 0);
    page.setHidden(false);
    assert.equal(page.hero.dataset.hfVideoState, 'playing');
    page.setVisible(true);
    assert.equal(page.video.playCalls, 1);
  } finally { page.cleanup(); }
});

for (const profile of [
  { reduced: true }, { saveData: true }, { effectiveType: 'slow-2g' }, { effectiveType: '2g' }, { effectiveType: '3g' }
]) {
  test(`home video preserves the poster and makes no playback request: ${JSON.stringify(profile)}`, () => {
    const page = fixture(profile);
    try {
      assert.equal(page.video.src, '');
      assert.equal(page.video.playCalls, 0);
      page.setVisible(false); page.setVisible(true);
      page.setHidden(true); page.setHidden(false);
      assert.equal(page.video.playCalls, 0);
    } finally { page.cleanup(); }
  });
}

test('3G stops automatic requests, while explicit playback and pause survive network changes', () => {
  const page = fixture({ effectiveType: '3g', controls: 1 });
  try {
    assert.equal(page.video.src, '');
    page.setNetwork('4g');
    assert.equal(page.hero.dataset.hfVideoState, 'playing');
    page.setNetwork('3g');
    assert.equal(page.video.src, '');
    assert.equal(page.video.paused, true);
    page.toggles[0].dispatchEvent(new Event('click'));
    assert.equal(page.hero.dataset.hfVideoState, 'playing');
    page.setNetwork('2g');
    assert.equal(page.video.paused, false);
    page.toggles[0].dispatchEvent(new Event('click'));
    page.setNetwork('4g');
    page.setHidden(true); page.setHidden(false);
    assert.equal(page.video.paused, true);
    assert.equal(page.video.playCalls, 2);
  } finally { page.cleanup(); }
});

test('autoplay denial returns to the poster without requiring a retry control', async () => {
  const page = fixture({ reject: true });
  try {
    await Promise.resolve();
    assert.equal(page.video.paused, true);
    assert.equal(page.hero.dataset.hfVideoState, 'idle');
    page.setHidden(true); page.setHidden(false);
    assert.equal(page.video.playCalls, 1);
  } finally { page.cleanup(); }
});

test('desktop and compact menu controls share user intent across viewport changes', () => {
  const page = fixture({ controls: 2 });
  try {
    assert.ok(page.toggles.every((toggle) => toggle.label.textContent === 'Пауза видео'));
    page.toggles[0].dispatchEvent(new Event('click'));
    assert.equal(page.video.paused, true);
    assert.ok(page.toggles.every((toggle) => toggle.label.textContent === 'Включить видео'));
    page.setVisible(false); page.setVisible(true);
    assert.equal(page.video.paused, true, 'leaving and returning must preserve a manual pause');
    page.toggles[1].dispatchEvent(new Event('click'));
    assert.equal(page.video.paused, false);
    assert.ok(page.toggles.every((toggle) => toggle.attributes['aria-pressed'] === 'true'));
  } finally { page.cleanup(); }
});

test('resume stays loading after paused becomes false until the playing event', () => {
  const page = fixture({ controls: 2, deferPlaying: true });
  try {
    page.video.completePlay();
    page.toggles[0].dispatchEvent(new Event('click'));
    assert.equal(page.video.paused, true);
    page.toggles[1].dispatchEvent(new Event('click'));
    assert.equal(page.video.paused, false);
    assert.equal(page.hero.dataset.hfVideoState, 'loading');
    assert.ok(page.toggles.every((toggle) => toggle.label.textContent === 'Отменить загрузку'));
    page.video.completePlay();
    assert.equal(page.hero.dataset.hfVideoState, 'playing');
    assert.ok(page.toggles.every((toggle) => toggle.label.textContent === 'Пауза видео'));
  } finally { page.cleanup(); }
});
