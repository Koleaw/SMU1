import assert from 'node:assert/strict';
import test from 'node:test';
import { createActionRegistry, describeActionTarget, prepareActionActivation } from './public-action-identity.mjs';

function control(name, href, owner, tagName = 'A') {
  const document = { activeElement: null };
  const element = {
    tagName, href, textContent: name, id: '', type: '', ownerDocument: document,
    closest: () => owner, getAttribute: () => null,
    scrollIntoView() {}, focus() { document.activeElement = element; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 40, height: 20 }),
    contains: hit => hit === element
  };
  document.elementFromPoint = () => element;
  return element;
}

test('reloading after a focusable iframe appears cannot relabel a footer link', () => {
  const previous = new Map();
  function inventory(elements) {
    const register = createActionRegistry(previous);
    return elements.map(element => {
      const row = register(element, describeActionTarget(element));
      previous.set(row.key, row.id);
      return row.id;
    });
  }
  const header = { tagName: 'NAV', id: 'header-menu' };
  const footer = { tagName: 'NAV', id: 'footer-menu' };
  const makeTools = owner => control('Tools', 'https://local.test/tools/', owner);
  const makeJobs = () => control('Jobs', 'https://local.test/jobs/', footer);
  const first = inventory([makeTools(header), makeTools(footer), makeJobs()]);
  const reload = inventory([control('Map', '', footer, 'IFRAME'), makeTools(header), makeJobs(), makeTools(footer)]);
  assert.deepEqual(reload, ['a4', first[0], first[2], first[1]]);
  assert.notEqual(first[0], first[1]);
});

test('both activation modes refuse a stale href or label before dispatch', () => {
  const expected = describeActionTarget(control('Tools', '/tools/', {}));
  for (const mode of ['click', 'keyboard-enter']) {
    for (const element of [control('Tools', '/jobs/', {}), control('Jobs', '/tools/', {})]) {
      const result = prepareActionActivation(element, expected, mode, describeActionTarget);
      assert.equal(result.status, 'action-identity-mismatch');
      assert.deepEqual(result.expected, expected);
      assert.equal(element.ownerDocument.activeElement, null);
    }
    const original = control('Tools', '/tools/', {});
    const result = prepareActionActivation(original, expected, mode, describeActionTarget);
    assert.equal(result.status, 'ready');
    assert.deepEqual(result.actual, expected);
    assert.equal(original.ownerDocument.activeElement, original);
  }
});

test('refuses a pointer hit on a sibling and an href changed by focus', () => {
  const intended = control('Tools', '/tools/', {});
  const expected = describeActionTarget(intended);
  const sibling = control('Jobs', '/jobs/', {});
  sibling.closest = () => sibling;
  intended.ownerDocument.elementFromPoint = () => sibling;
  assert.equal(prepareActionActivation(intended, expected, 'click', describeActionTarget).status, 'action-hit-mismatch');
  intended.focus = () => { intended.ownerDocument.activeElement = intended; intended.href = '/jobs/'; };
  assert.equal(prepareActionActivation(intended, expected, 'keyboard-enter', describeActionTarget).status, 'action-identity-mismatch');
});