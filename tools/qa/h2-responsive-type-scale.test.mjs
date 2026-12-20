import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateResponsiveTypeScale, resolveCustomOrderHeadingSize, resolveCatalogHeadingSize, resolvePageTypeScale, resolveToolTypeScale } from '../migration/h2-responsive-type-scale.mjs';

test('catalog headings follow the product and category layout on both sides of the phone breakpoint', () => {
  for (const kind of ['section-hub', 'category', 'product-standard', 'product-premium']) {
    for (const [width, expected] of [
      [320, 32], [347, 32], [348, 32.016], [390, 35.88], [543, 49.956], [544, 50],
      [760, 50], [761, 38], [950, 38], [951, 38.04], [980, 39.2], [981, 39.24],
      [1181, 47.24], [1280, 51.2], [1440, 57.6], [1899, 75.96], [1900, 76], [1920, 76]
    ]) {
      assert.ok(Math.abs(resolveCatalogHeadingSize(kind, width, 96) - expected) < 1e-9, kind + ' at ' + width);
    }
  }
});

test('catalog scale cannot change service, project or company pages', () => {
  for (const kind of ['home', 'direction', 'company', 'custom-order', 'contacts', 'project-detail', 'career-detail', 'legal']) {
    for (const width of [320, 760, 981, 1440, 1920]) {
      assert.equal(resolveCatalogHeadingSize(kind, width, 88), 88);
    }
  }
});

test('home title respects both the first-screen height and the short landscape layout', () => {
  for (const [width, height, expected] of [
    [320, 700, 33.28], [390, 844, 40.56], [812, 375, 42.224], [1440, 900, 100.8], [1920, 800, 96], [1920, 1080, 120]
  ]) {
    assert.ok(Math.abs(resolvePageTypeScale('home', { width, height }).h1 - expected) < 1e-9);
  }
});

test('project title uses the measured column, never its computed font as an expected value', () => {
  const scale = width => resolvePageTypeScale('project-detail', { width: 1440, height: 900 }, width);
  assert.equal(scale(200).h1, 26);
  assert.equal(scale(500).h1, 50.75);
  assert.equal(scale(700).h1, 68);
  assert.equal(scale(undefined), null);
  assert.equal(evaluateResponsiveTypeScale(scale(500), { h1: { fontSize: 51.1 } }).ok, false);
  assert.ok(Math.abs(resolvePageTypeScale('project-detail', { width: 390, height: 844 }).h1 - 32.565) < 1e-9);
});

test('commercial templates retain independent heading and lead sizes and reject drift', () => {
  for (const [kind, h1, h2, lead] of [
    ['direction', 74.16, 47.52, 21.6], ['company', 75.6, 46.8, 21.6],
    ['contacts', 88, 44.64, 23.04], ['projects-archive', 66.24, 46.8, 19.44],
    ['career-detail', 66.24, 46.8, 23.04], ['custom-order', 72, 46.8, 23.04],
    ['product-premium', 57.6, 46.8, 21.6]
  ]) {
    const scale = resolvePageTypeScale(kind, { width: 1440, height: 900 });
    const sample = { h1: { fontSize: h1 }, h2: { fontSize: h2 }, lead: { fontSize: lead } };
    assert.equal(scale.tolerance, .25);
    assert.ok(evaluateResponsiveTypeScale(scale, sample).ok, kind);
    for (const key of Object.keys(sample)) {
      const wrong = { ...sample, [key]: { fontSize: sample[key].fontSize + .26 } };
      assert.equal(evaluateResponsiveTypeScale(scale, wrong).ok, false, kind + ' ' + key);
    }
  }
});


test('custom-order narrow desktop scale ends exactly at its composition boundaries', () => {
  for (const [width, expected] of [[1101, 67.161], [1181, 72.041], [1280, 78.08], [1311, 79.971], [1312, 80], [1320, 80]]) {
    assert.ok(Math.abs(resolveCustomOrderHeadingSize('custom-order', width, 88) - expected) < 1e-9, `width ${width}`);
  }
  for (const [width, existing] of [[320, 44], [700, 52], [1321, 88], [1920, 112]]) {
    assert.equal(resolveCustomOrderHeadingSize('custom-order', width, existing), existing);
  }
});

test('custom-order exception preserves hub and other families inside the narrow desktop range', () => {
  for (const routeKind of ['section-hub', 'home', 'category', 'direction', 'company', 'contacts', 'product-standard', 'product-premium', 'project-detail', 'career-detail', 'legal']) {
    for (const width of [700, 701, 760, 761, 1101, 1181, 1280, 1320]) {
      assert.equal(resolveCustomOrderHeadingSize(routeKind, width, 88), 88, `${routeKind} at ${width}`);
    }
  }
});

test('custom-order 701–1100px heading measure spans the full stacked layout', () => {
  assert.equal(resolveCustomOrderHeadingSize('custom-order', 700, 52), 52);
  for (const [width, expected] of [[701, 46], [754, 46], [755, 46.055], [760, 46.36], [761, 46.421], [1100, 64]]) {
    assert.ok(Math.abs(resolveCustomOrderHeadingSize('custom-order', width, 52) - expected) < 1e-9, `width ${width}`);
  }
  assert.equal(resolveCustomOrderHeadingSize('custom-order', 1101, 88), 67.161);
});

test('tool and archive contracts cover all six audited widths and exact compact-scale boundaries', () => {
  for (const [width, h1, cardHeading, lead] of [
    [320, 30, 21, 15], [390, 30, 21, 15], [800, 30, 21, 15], [801, 30, 24, 17],
    [909, 30, 24, 17], [910, 30.03, 24, 17], [1181, 38.973, 24, 17],
    [1280, 42.24, 24, 17], [1440, 47.52, 24, 17], [1484, 48.972, 24, 17],
    [1485, 49, 24, 17], [1920, 49, 24, 17]
  ]) {
    for (const kind of ['tool', 'tools-archive']) {
      const scale = resolveToolTypeScale(kind, width);
      assert.ok(Math.abs(scale.h1 - h1) < 1e-9, `${kind} H1 at ${width}`);
      assert.equal(scale.h2, kind === 'tool' ? 18 : cardHeading, `${kind} H2 at ${width}`);
      assert.equal(scale.lead, lead, `${kind} lead at ${width}`);
      assert.equal(scale.tolerance, .25);
      assert.deepEqual(scale.requiredRoles, ['h1', 'h2', 'lead']);
    }
  }
});

test('tool selectors measure the heading, data panel or archive card, and introduction', () => {
  assert.deepEqual(resolveToolTypeScale('tool', 390).selectors, {
    h1: '.tools-page .tool-heading h1',
    h2: '.tools-page .tool-input-panel > .tool-panel-title',
    lead: '.tools-page .tool-heading > p:last-child'
  });
  assert.equal(resolveToolTypeScale('tools-archive', 1440).selectors.h2, '.tools-page .tool-card > h2');
});

test('tools require all three text roles and reject incorrect measurements without relaxing tolerance', () => {
  for (const kind of ['tool', 'tools-archive']) {
    const scale = resolveToolTypeScale(kind, 390);
    const metrics = { h1: { fontSize: 30 }, h2: { fontSize: kind === 'tool' ? 18 : 21 }, lead: { fontSize: 15 } };
    assert.equal(evaluateResponsiveTypeScale(scale, metrics).ok, true);
    for (const role of ['h1', 'h2', 'lead']) {
      assert.equal(evaluateResponsiveTypeScale(scale, { ...metrics, [role]: null }).ok, false, `${kind} missing ${role}`);
      assert.equal(evaluateResponsiveTypeScale(scale, { ...metrics, [role]: { fontSize: metrics[role].fontSize + .25 } }).ok, true);
      assert.equal(evaluateResponsiveTypeScale(scale, { ...metrics, [role]: { fontSize: metrics[role].fontSize + .26 } }).ok, false);
      assert.equal(evaluateResponsiveTypeScale(scale, { ...metrics, [role]: { fontSize: NaN } }).ok, false);
    }
  }
});

test('tool scale cannot replace existing route contracts and existing optional roles retain their behavior', () => {
  for (const kind of ['home', 'section-hub', 'category', 'direction', 'company', 'custom-order', 'contacts',
    'projects-archive', 'careers-archive', 'not-found', 'product-standard', 'product-premium', 'project-detail', 'career-detail', 'legal']) {
    for (const width of [320, 390, 1181, 1280, 1440, 1920]) assert.equal(resolveToolTypeScale(kind, width), null);
  }
  const originalScale = { h1: 88, h2: 44, lead: 22, tolerance: .25 };
  assert.equal(evaluateResponsiveTypeScale(originalScale, { h1: { fontSize: 88 }, h2: null, lead: null }).ok, true);
  assert.equal(evaluateResponsiveTypeScale(originalScale, { h1: { fontSize: 88 }, h2: { fontSize: 43.74 } }).ok, false);
  assert.equal(evaluateResponsiveTypeScale(null, { h1: { fontSize: 88 } }).ok, false);
  assert.equal(evaluateResponsiveTypeScale(originalScale, { h1: null }).ok, false);
});
