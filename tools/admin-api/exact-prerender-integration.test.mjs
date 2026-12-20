import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ExactPrerenderManifestError,
  normalizeExactRoute,
  normalizeExactRouteManifest,
  selectExactPrerenderResult,
  selectExactStaticPaths,
  validatedExactRouteManifestInput
} from './exact-prerender-integration.mjs';

const route = (pathname, routePattern = pathname) => ({
  pathname,
  route: { component: `${pathname || 'root'}.astro`, prerender: true, route: routePattern }
});
const manifest = (expectations) => ({
  version: 1,
  kind: 'smu1-exact-route-closure',
  runId: `exact-${'a'.repeat(32)}`,
  transactionId: 'tx-exact-test',
  expectations
});

test('exact route closure normalizes trailing slash only and rejects unsafe or ambiguous routes', () => {
  assert.equal(normalizeExactRoute('/'), '/');
  assert.equal(normalizeExactRoute('/catalog/item/'), '/catalog/item');
  assert.equal(normalizeExactRoute('/404.html'), '/404.html');
  for (const unsafe of ['//evil.example/x', '/a//b/', '/a/../b/', '/a?x=1', '/a#x', '/a\\b', '/%2e%2e/x', 'relative']) {
    assert.throws(() => normalizeExactRoute(unsafe), ExactPrerenderManifestError);
  }
  assert.throws(() => normalizeExactRouteManifest(manifest([
    { route: '/same/', expected: 'html' },
    { route: '/same', expected: 'html' }
  ])), (error) => error.code === 'EXACT_ROUTE_DUPLICATE');
});

test('targeted production SSG selection enumerates full topology but emits only requested HTML', () => {
  const paths = [route('/'), route('/catalog/'), route('/catalog/item/'), route('/project/'), route('/404', '/404')];
  const selected = selectExactStaticPaths(paths, manifest([
    { route: '/catalog/item/', expected: 'html' },
    { route: '/project/', expected: 'html' }
  ]));
  assert.deepEqual(selected.selected.map((entry) => entry.pathname), ['/catalog/item/', '/project/']);
  assert.equal(selected.evidence.mode, 'targeted-production-ssg');
  assert.equal(selected.evidence.authoritativePathCount, 5);
  assert.equal(selected.evidence.selectedPathCount, 2);
});

test('Astro image metadata survives path selection with the same strict topology checks', () => {
  const paths = [route('/'), route('/one/'), route('/two/')];
  const input = { paths, metadata: { images: new Map() } };
  const closure = manifest([{ route: '/two/', expected: 'html' }]);
  const wrapped = selectExactPrerenderResult(input, closure);
  const bare = selectExactPrerenderResult(paths, closure);
  assert.deepEqual(wrapped.output.paths, [paths[2]]);
  assert.equal(wrapped.output.metadata, input.metadata);
  assert.equal(input.paths.length, 3);
  assert.deepEqual(bare.output, wrapped.output.paths);
  assert.deepEqual(bare.evidence, wrapped.evidence);
  assert.throws(() => selectExactPrerenderResult({ paths: [{}] }, closure),
    (error) => error.code === 'EXACT_PRERENDER_PATHS_INVALID');
  assert.throws(() => selectExactPrerenderResult({ paths: paths.slice(0, 2) }, closure),
    (error) => error.code === 'EXACT_AFFECTED_ROUTE_MISSING');
});

test('validated manifest input remains strict when the Astro hook validates it again', () => {
  const input = manifest([{ route: '/catalog/item/', expected: 'html' }]);
  const validatedInput = validatedExactRouteManifestInput(input);
  assert.deepEqual(Object.keys(validatedInput.expectations[0]).sort(), ['expected', 'route']);
  const selected = selectExactStaticPaths([route('/catalog/item/')], validatedInput);
  assert.deepEqual(selected.selected.map((entry) => entry.pathname), ['/catalog/item/']);
});

test('not-found expectation proves absence from topology and selects the canonical 404 renderer', () => {
  const paths = [route('/'), route('/active/'), route('/404', '/404')];
  const selected = selectExactStaticPaths(paths, manifest([
    { route: '/removed/', expected: 'not-found' },
    { route: '/active/', expected: 'html' }
  ]));
  assert.deepEqual(selected.selected.map((entry) => entry.pathname), ['/active/', '/404']);
  assert.deepEqual(selected.evidence.selectedRoutes, ['/404.html', '/active']);
  assert.throws(
    () => selectExactStaticPaths(paths, manifest([{ route: '/active/', expected: 'not-found' }])),
    (error) => error.code === 'EXACT_NOT_FOUND_ROUTE_PRESENT'
  );
  assert.throws(
    () => selectExactStaticPaths(paths, manifest([{ route: '/missing-html/', expected: 'html' }])),
    (error) => error.code === 'EXACT_AFFECTED_ROUTE_MISSING'
  );
});
