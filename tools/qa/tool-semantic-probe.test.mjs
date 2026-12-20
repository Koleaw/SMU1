import test from 'node:test';
import assert from 'node:assert/strict';
import { keyboardResultInView } from './tool-semantic-probe.mjs';

test('calculator submit must focus the revealed result and keep its first metric clear of sticky navigation', () => {
  const element = top => ({
    getBoundingClientRect: () => ({ top, bottom: top + 32, left: 16, right: 316, width: 300, height: 32 }),
    contains(hit) { return hit === this; }
  });
  const heading = element(120);
  let metric = element(175);
  let activeTab = 'result';
  let stickyBottom = 108;
  const panel = { querySelector: selector => selector === 'h2[tabindex="-1"]' ? heading : metric };
  const doc = {
    activeElement: heading,
    documentElement: { clientWidth: 390, clientHeight: 844 },
    querySelector: selector => selector.includes('[data-active-tab="' + activeTab + '"]') ? panel : null,
    elementFromPoint: (x, y) => y < stickyBottom ? null : y < 160 ? heading : metric
  };
  assert.equal(keyboardResultInView(doc), true);
  doc.activeElement = null;
  assert.equal(keyboardResultInView(doc), false, 'auto-calculation without focus');
  doc.activeElement = heading;
  activeTab = 'data';
  assert.equal(keyboardResultInView(doc), false, 'wrong mobile panel');
  activeTab = 'result';
  stickyBottom = 148;
  assert.equal(keyboardResultInView(doc), false, 'sticky tabs overlap heading');
  stickyBottom = 108;
  metric = element(828);
  assert.equal(keyboardResultInView(doc), false, 'first metric clipped after scrolling');
});
