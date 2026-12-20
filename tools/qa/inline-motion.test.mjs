import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script, runInNewContext } from 'node:vm';
import test from 'node:test';
import { inlineMotion } from '../../src/utils/inlineMotion.mjs';

test('early motion stays inline, parseable and compact across static and local builds', () => {
  for (const name of ['intro', 'entrance', 'transition', 'overlay']) {
    const source = readFileSync(new URL('../../src/scripts/early/' + name + 'Bootstrap.js', import.meta.url), 'utf8');
    const script = inlineMotion(source, { v2BasePath: '/SMU1', entrySessionKey: 'entry' });
    assert.ok(script.length < source.length, name);
    assert.doesNotMatch(script, /<\/script/i);
    assert.doesNotThrow(() => new Script(script));
    assert.equal(script, inlineMotion(source.replace(/\r?\n/g, '\n'), { v2BasePath: '/SMU1', entrySessionKey: 'entry' }));
  }
});

test('motion variables are scoped per render and cannot close the inline script tag', () => {
  const page = {};
  const fragment = 'globalThis.observed = v2BasePath';
  for (const value of ['/', '/SMU1/', '</script><script>unexpected</script>']) {
    const script = inlineMotion(fragment, { v2BasePath: value });
    assert.doesNotMatch(script, /<\/script/i);
    runInNewContext(script, page);
    assert.equal(page.observed, value);
    assert.equal(page.v2BasePath, undefined);
  }
  assert.throws(() => inlineMotion(fragment, { 'invalid()': 0 }));
});
