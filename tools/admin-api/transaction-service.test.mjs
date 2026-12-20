import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createContentTransactionService } from './transaction-service.mjs';
import { readInBatches, revisionForBytes } from './transaction-engine.mjs';

const SOURCE_ROOT = process.cwd();

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'smu1-content-transactions-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'src', 'data'), { recursive: true });
  await fs.cp(path.join(SOURCE_ROOT, 'src', 'content'), path.join(root, 'src', 'content'), { recursive: true });
  await Promise.all(['navigation.json', 'yandex.json'].map((name) => (
    fs.copyFile(path.join(SOURCE_ROOT, 'src', 'data', name), path.join(root, 'src', 'data', name))
  )));
  const collection = (name, options = {}) => ({
    type: options.type || 'directory',
    path: path.join(root, 'src', 'content', name),
    ...(options.slug ? { slug: options.slug } : {})
  });
  const createService = (extra = {}) => createContentTransactionService({
    repoRoot: root,
    runtimeDir: path.join(root, '.runtime'),
    collections: {
      'product-sections': collection('product-sections'),
      'product-categories': collection('product-categories'),
      products: collection('products'),
      services: collection('services'),
      projects: collection('projects'),
      jobs: collection('jobs'),
      tools: collection('tools'),
      'tool-references': collection('tool-references'),
      'site-settings': {
        type: 'single-file',
        slug: 'global',
        path: path.join(root, 'src', 'content', 'site-settings', 'global.json')
      },
      'static-pages': collection('static-pages')
    },
    singletons: {
      navigation: { path: path.join(root, 'src', 'data', 'navigation.json') },
      yandex: { path: path.join(root, 'src', 'data', 'yandex.json') }
    },
    ...extra
  });
  const service = createService();
  await service.initialize();
  return { root, service, createService };
}

function context(suffix) {
  return {
    owner: 'editor',
    sessionFingerprint: 'session-a',
    recoveryClientId: 'browser-a',
    idempotencyKey: `test-${suffix}`
  };
}

test('a failed batch drains all outstanding reads before releasing the transaction lock', async () => {
  let pending = 0;
  const started = [];
  await assert.rejects(readInBatches(Array.from({ length: 20 }, (_, i) => i), async (i) => {
    started.push(i);
    if (i === 0) throw new Error('first read failed');
    pending++;
    await new Promise((resolve) => setImmediate(resolve));
    pending--;
  }), /first read failed/);
  assert.ok(started.length > 1 && started.length < 20);
  assert.equal(pending, 0);
});

test('two previews cannot overwrite one another and the unmodified corpus is rechecked under each lock', async (t) => {
  const { root, createService } = await fixture(t);
  let reads = 0;
  const watched = path.join(root, 'src', 'content', 'products', 'besedka-kub.json');
  const service = createService({ fileSystem: {
    ...fs,
    async readFile(file, ...args) {
      if (file === watched) reads++;
      return fs.readFile(file, ...args);
    }
  } });
  await service.initialize();
  const record = await service.readRecord({ collection: 'products', slug: 'besedka-kofe' });
  reads = 0;
  const updates = [];
  for (const suffix of ['first', 'second']) {
    const preview = await service.preview({
      ...context(suffix),
      operations: [{
        type: 'upsert-record', collection: 'products', slug: record.slug, baseRevision: record.revision,
        content: { ...record.content, title: suffix }
      }]
    });
    assert.equal(preview.state, 'prepared');
    updates.push({ ...context(suffix), transactionId: preview.transactionId, payloadHash: preview.payloadHash });
  }
  assert.equal(reads, 4, 'each service snapshot and engine preview independently read untouched records');
  const results = await Promise.allSettled(updates.map((update) => service.apply(update)));
  const winner = results.findIndex((r) => r.value?.state === 'committed');
  assert.notEqual(winner, -1);
  assert.equal(results[1 - winner].status, 'rejected');
  assert.ok(reads >= 6, 'apply independently reads the latest bytes for revision and semantic checks');
  const saved = await service.readRecord({ collection: 'products', slug: record.slug });
  assert.equal(saved.content.title, ['first', 'second'][winner]);
});

test('typed multi-record preview has exact diff and apply writes through one journal', async (t) => {
  const { service } = await fixture(t);
  const first = await service.readRecord({ collection: 'products', slug: 'besedka-kofe' });
  const second = await service.readRecord({ collection: 'products', slug: 'besedka-kub' });
  const preview = await service.preview({
    ...context('multi'),
    metadata: { userSummary: 'Два товара' },
    operations: [
      { type: 'upsert-record', collection: 'products', slug: first.slug, baseRevision: first.revision, content: { ...first.content, title: `${first.content.title} A` } },
      { type: 'upsert-record', collection: 'products', slug: second.slug, baseRevision: second.revision, content: { ...second.content, title: `${second.content.title} B` } }
    ]
  });
  assert.equal(preview.state, 'prepared');
  assert.equal(preview.diff.length, 2);
  assert.ok(preview.diff.every((item) => item.beforeBytesBase64 && item.afterBytesBase64));
  assert.deepEqual(preview.metadata.routeExpectations.map((item) => item.route), preview.metadata.affectedRoutes);
  assert.ok(preview.metadata.routeExpectations.every((item) => item.expected === 'html'));
  const applied = await service.apply({ ...context('multi'), transactionId: preview.transactionId, payloadHash: preview.payloadHash });
  assert.equal(applied.state, 'committed');
  assert.match((await service.readRecord({ collection: 'products', slug: first.slug })).content.title, / A$/);
  assert.equal((await service.listHistory(context('history'))).length, 1);
  const afterRelogin = await service.listHistory({ ...context('history-relogin'), sessionFingerprint: 'session-after-relogin' });
  assert.equal(afterRelogin.length, 1, 'the same authenticated owner retains recoverable history after re-login');
  const anotherOwner = await service.listHistory({ ...context('history-other-owner'), owner: 'another-editor', sessionFingerprint: 'session-other' });
  assert.equal(anotherOwner.length, 0, 'a different owner cannot enumerate history');
});

test('legal content requires a new explicit confirmation while ordinary global copy does not', async (t) => {
  const { service } = await fixture(t);
  const global = await service.readRecord({ collection: 'site-settings', slug: 'global' });
  const unconfirmed = await service.preview({
    ...context('legal-unconfirmed'),
    operations: [{
      type: 'upsert-record', collection: 'site-settings', slug: 'global', baseRevision: global.revision,
      content: { ...global.content, inn: `${global.content.inn}0` }
    }]
  });
  assert.equal(unconfirmed.state, 'blocked');
  assert.ok(unconfirmed.blockers.some((issue) => issue.code === 'LEGAL_CONFIRMATION_REQUIRED'));

  const confirmed = await service.preview({
    ...context('legal-confirmed'),
    operations: [{
      type: 'upsert-record', collection: 'site-settings', slug: 'global', baseRevision: global.revision,
      content: {
        ...global.content,
        inn: `${global.content.inn}0`,
        privacyPolicy: { ...global.content.privacyPolicy, confirmedAgainstGlobalAt: '2026-09-01T10:00:00.000Z' }
      }
    }]
  });
  assert.equal(confirmed.state, 'prepared');

  const ordinary = await service.preview({
    ...context('global-ordinary'),
    operations: [{
      type: 'upsert-record', collection: 'site-settings', slug: 'global', baseRevision: global.revision,
      content: { ...global.content, city: `${global.content.city} и область` }
    }]
  });
  assert.equal(ordinary.state, 'prepared');
});

test('overlapping category reads share one stable snapshot and the next read sees a committed edit', async (t) => {
  const { createService } = await fixture(t);
  let enteredApply;
  let finishApply;
  const applying = new Promise((resolve) => { enteredApply = resolve; });
  const gate = new Promise((resolve) => { finishApply = resolve; });
  const service = createService({ engineOptions: {
    async faultInjector(event) {
      if (event.phase === 'apply:after-journal-applying') {
        enteredApply();
        await gate;
      }
    }
  } });
  const key = { collection: 'products', slug: 'besedka-kofe' };
  const [first, second, sibling] = await Promise.all([
    service.readRecord(key), service.readRecord(key), service.readRecord({ ...key, slug: 'besedka-kub' })
  ]);
  assert.equal(first.revision, second.revision);
  assert.notEqual(first.slug, sibling.slug);
  first.content.title += ' updated';
  assert.notEqual(first.content.title, second.content.title);
  const change = context('read-snapshot');
  const preview = await service.preview({ ...change, operations: [
    { type: 'upsert-record', ...key, baseRevision: first.revision, content: first.content }
  ] });
  const writing = service.apply({ ...change, transactionId: preview.transactionId, payloadHash: preview.payloadHash });
  await applying;
  try {
    await assert.rejects(service.readRecord(key), { code: 'TRANSACTION_LOCKED' });
  } finally { finishApply(); }
  await writing;
  const after = await service.readRecord(key);
  assert.equal(after.content.title, first.content.title);
  assert.notEqual(after.revision, first.revision);
  const other = await fixture(t);
  const [local, separate] = await Promise.all([service.readRecord(key), other.service.readRecord(key)]);
  assert.equal(local.revision, after.revision);
  assert.equal(separate.revision, first.revision);
});

test('editor bootstrap reads only requested collections under one lease and recovers after a failed list', async (t) => {
  const { service } = await fixture(t);
  const loaded = [];
  const read = async (collection) => {
    loaded.push(collection);
    if (collection === 'jobs') throw new SyntaxError('invalid jobs JSON');
    return [collection];
  };
  const key = { collection: 'products', slug: 'besedka-kofe' };
  const [detail, products, sameProducts, settings, broken] = await Promise.allSettled([
    service.readRecord(key),
    service.readCollectionList('products', read),
    service.readCollectionList('products', read),
    service.readCollectionList('site-settings', read),
    service.readCollectionList('jobs', read)
  ]);
  assert.equal(detail.value.slug, key.slug);
  assert.deepEqual(products.value, ['products']);
  assert.deepEqual(sameProducts.value, products.value);
  assert.deepEqual(settings.value, ['site-settings']);
  assert.match(broken.reason.message, /invalid jobs JSON/);
  assert.deepEqual(loaded.sort(), ['jobs', 'products', 'site-settings']);
  assert.deepEqual(await service.readCollectionList('jobs', async () => ['restored']), ['restored']);
});

test('record snapshot callback stays inside the shared repository lease', async (t) => {
  const { service } = await fixture(t);
  const result = await service.withRecordStableRead(
    { collection: 'products', slug: 'besedka-kofe' },
    async (record, context) => {
      assert.equal(record.slug, 'besedka-kofe');
      assert.equal(typeof context.refreshLease, 'function');
      await context.refreshLease();
      return { revision: record.revision, root: context.repoRoot };
    },
  );
  assert.match(result.revision, /^sha256:/u);
  assert.ok(result.root);
});

test('active record creation receives a required HTML smoke expectation', async (t) => {
  const { service } = await fixture(t);
  const template = await service.readRecord({ collection: 'products', slug: 'besedka-kofe' });
  const slug = 'smoke-created-product';
  const preview = await service.preview({
    ...context('create-active'),
    operations: [{
      type: 'upsert-record',
      collection: 'products',
      slug,
      baseRevision: 'missing',
      content: { ...template.content, slug, title: 'Smoke created product', isActive: true }
    }]
  });
  assert.equal(preview.state, 'prepared');
  assert.equal(preview.metadata.routeExpectations.length, 1);
  assert.equal(preview.metadata.routeExpectations[0].expected, 'html');
  assert.match(preview.metadata.routeExpectations[0].route, new RegExp(`/${slug}/$`, 'u'));
  assert.ok(preview.metadata.routeTransitions.some((item) => item.before === null
    && item.after?.collection === 'products'
    && item.after?.slug === slug
    && item.after?.expected === 'html'));
});

test('tool copy and reference transactions validate their public consumers', async (t) => {
  const { service } = await fixture(t);
  const tool = await service.readRecord({ collection: 'tools', slug: 'metal' });
  const toolPreview = await service.preview({
    ...context('tool-copy'), operations: [{ type: 'upsert-record', collection: 'tools', slug: 'metal', baseRevision: tool.revision,
      content: { ...tool.content, description: `${tool.content.description} Проверка текста.` } }]
  });
  assert.equal(toolPreview.state, 'prepared');
  assert.deepEqual(toolPreview.metadata.routeExpectations, [
    { route: '/instrumenty/', expected: 'html' }, { route: '/instrumenty/metal/', expected: 'html' }
  ]);
  const reference = await service.readRecord({ collection: 'tool-references', slug: 'steel-angles' });
  const referencePreview = await service.preview({
    ...context('tool-reference'), operations: [{ type: 'upsert-record', collection: 'tool-references', slug: 'steel-angles', baseRevision: reference.revision,
      content: { ...reference.content, version: '1.0.1' } }]
  });
  assert.equal(referencePreview.state, 'prepared');
  assert.deepEqual(referencePreview.metadata.routeExpectations, [{ route: '/instrumenty/metal/', expected: 'html' }]);
});

test('rename cascades a category slug into products and removes the physical alias', async (t) => {
  const { root, service } = await fixture(t);
  const category = await service.readRecord({ collection: 'product-categories', slug: 'besedki-i-pergoly' });
  const preview = await service.preview({
    ...context('rename'),
    operations: [{
      type: 'rename-record',
      collection: 'product-categories',
      slug: category.slug,
      nextSlug: 'besedki-i-pergoly-new',
      baseRevision: category.revision
    }]
  });
  assert.equal(preview.state, 'prepared');
  assert.ok(preview.diff.some((item) => item.action === 'delete'));
  assert.ok(preview.diff.some((item) => item.action === 'create'));
  assert.ok(preview.metadata.routeExpectations.some((item) => item.expected === 'not-found'));
  assert.ok(preview.metadata.routeExpectations.some((item) => item.expected === 'html'));
  assert.deepEqual(preview.metadata.recordRenames, [{
    collection: 'product-categories', fromSlug: 'besedki-i-pergoly', toSlug: 'besedki-i-pergoly-new'
  }]);
  const cascadedProductRoute = preview.metadata.routeTransitions.find((item) => item.after?.collection === 'products' && item.after?.slug === 'besedka-kofe');
  assert.equal(cascadedProductRoute?.before?.expected, 'html');
  assert.equal(cascadedProductRoute?.after?.expected, 'html');
  assert.notEqual(cascadedProductRoute?.before?.route, cascadedProductRoute?.after?.route);
  await service.apply({ ...context('rename'), transactionId: preview.transactionId });
  await assert.rejects(fs.access(path.join(root, 'src', 'content', 'product-categories', 'besedki-i-pergoly.json')));
  const product = await service.readRecord({ collection: 'products', slug: 'besedka-kofe' });
  assert.equal(product.content.productCategorySlug, 'besedki-i-pergoly-new');
});

test('hard delete is blocked without a relation plan and archive is atomic', async (t) => {
  const { service } = await fixture(t);
  const product = await service.readRecord({ collection: 'products', slug: 'besedka-kofe' });
  const blocked = await service.preview({
    ...context('blocked-delete'),
    operations: [{ type: 'delete-record', collection: 'products', slug: product.slug, baseRevision: product.revision }]
  });
  assert.equal(blocked.state, 'blocked');
  assert.ok(blocked.blockers.some((item) => item.code === 'RELATION_PLAN_REQUIRED'));

  const archived = await service.preview({
    ...context('archive'),
    operations: [{ type: 'archive-record', collection: 'products', slug: product.slug, baseRevision: product.revision }]
  });
  assert.equal(archived.state, 'prepared');
  assert.ok(archived.metadata.routeExpectations.length > 0);
  assert.ok(archived.metadata.routeExpectations.every((item) => item.expected === 'not-found'));
  await service.apply({ ...context('archive'), transactionId: archived.transactionId });
  const inactive = await service.readRecord({ collection: 'products', slug: product.slug });
  assert.equal(inactive.content.isActive, false);

  const activated = await service.preview({
    ...context('activate'),
    operations: [{
      type: 'upsert-record',
      collection: 'products',
      slug: inactive.slug,
      baseRevision: inactive.revision,
      content: { ...inactive.content, isActive: true }
    }]
  });
  assert.equal(activated.state, 'prepared');
  assert.ok(activated.metadata.routeExpectations.length > 0);
  assert.ok(activated.metadata.routeExpectations.every((item) => item.expected === 'html'));
  assert.ok(activated.metadata.routeTransitions.some((item) => item.before?.expected === 'not-found'
    && item.after?.expected === 'html'
    && item.after?.slug === product.slug));
});

test('hard delete can be restored from exact backup through a normal preview/apply', async (t) => {
  const { root, service } = await fixture(t);
  const record = await service.readRecord({ collection: 'jobs', slug: 'svarshchik-metallokonstruktsiy' });
  const originalPath = path.join(root, 'src', 'content', 'jobs', 'svarshchik.json');
  const original = await fs.readFile(originalPath);
  const preview = await service.preview({
    ...context('delete'),
    operations: [{
      type: 'delete-record', collection: 'jobs', slug: record.slug, baseRevision: record.revision,
      relationPlan: { strategy: 'hard-delete' }
    }]
  });
  assert.equal(preview.state, 'prepared');
  assert.deepEqual(preview.metadata.routeExpectations, [{
    expected: 'not-found',
    route: '/vakansii/svarshchik-metallokonstruktsiy/'
  }]);
  await service.apply({ ...context('delete'), transactionId: preview.transactionId });
  const restore = await service.previewRestore({
    ...context('restore'),
    sourceTransactionId: preview.transactionId
  });
  assert.equal(restore.state, 'prepared');
  assert.deepEqual(restore.metadata.routeExpectations, [{
    expected: 'html',
    route: '/vakansii/svarshchik-metallokonstruktsiy/'
  }]);
  await service.apply({ ...context('restore'), transactionId: restore.transactionId });
  const restored = await fs.readFile(originalPath);
  assert.equal(revisionForBytes(restored), revisionForBytes(original));
  assert.deepEqual(restored, original);
});

test('full read set rejects unrelated drift and semantic blockers never write', async (t) => {
  const { root, service } = await fixture(t);
  const record = await service.readRecord({ collection: 'products', slug: 'besedka-kofe' });
  const preview = await service.preview({
    ...context('drift'),
    operations: [{ type: 'upsert-record', collection: 'products', slug: record.slug, baseRevision: record.revision, content: { ...record.content, title: 'Новый заголовок' } }]
  });
  const unrelatedPath = path.join(root, 'src', 'content', 'products', 'besedka-kub.json');
  await fs.appendFile(unrelatedPath, ' ');
  await assert.rejects(
    service.apply({ ...context('drift'), transactionId: preview.transactionId }),
    (error) => error.code === 'TRANSACTION_REVISION_CONFLICT'
  );
  assert.notEqual((await service.readRecord({ collection: 'products', slug: record.slug })).content.title, 'Новый заголовок');

  const invalid = await service.preview({
    ...context('invalid'),
    operations: [{ type: 'upsert-record', collection: 'products', slug: record.slug, baseRevision: record.revision, content: { ...record.content, image: 'data:text/plain,bad' } }]
  });
  assert.equal(invalid.state, 'blocked');
  assert.equal(invalid.transactionId, null);
});

test('staged media promotion derives a canonical destination and is exactly restorable', async (t) => {
  const { root, service: disabledService, createService } = await fixture(t);
  const stagedDir = path.join(root, '.staging-adapter', 'blobs');
  const bytes = Buffer.from('staged-webp-test-bytes');
  const stagedId = crypto.createHash('sha256').update(bytes).digest('hex');
  const stagedPath = path.join(stagedDir, `${stagedId}.webp`);
  await fs.mkdir(stagedDir, { recursive: true });
  await fs.writeFile(stagedPath, bytes);
  const operation = {
    type: 'promote-staged-media',
    stagedId,
    batchId: 'batch-promotion-test',
    leaseId: 'lease-promotion-test',
    stagingOwner: 'owner-promotion-test',
    baseRevision: revisionForBytes(bytes),
    destinationBaseRevision: 'missing'
  };
  await assert.rejects(
    disabledService.preview({ ...context('disabled-promote'), operations: [operation] }),
    (error) => error.code === 'STAGED_MEDIA_ADAPTER_REQUIRED'
  );

  let finalized = null;
  const service = createService({
    runtimeDir: path.join(root, '.runtime-adapter'),
    stagingAdapter: {
      async resolveForPromotion({ stagedId: requestedId }) {
        assert.equal(requestedId, stagedId);
        return {
          bytes,
          sourcePath: path.relative(root, stagedPath),
          publicPath: `/uploads/${stagedId}.webp`
        };
      },
      async markPromoted(promotion) {
        finalized = promotion;
      }
    }
  });
  await service.initialize();
  const preview = await service.preview({
    ...context('promote'),
    operations: [operation]
  });
  assert.equal(preview.state, 'prepared');
  assert.deepEqual(preview.metadata.routeExpectations, [{ expected: 'html', route: '/' }]);
  assert.deepEqual(preview.metadata.stagingpaths, [path.relative(root, stagedPath).split(path.sep).join('/')]);
  assert.ok(preview.readSet.some((item) => item.path === preview.metadata.stagingpaths[0]));
  assert.deepEqual(
    (await service.getTransaction({ ...context('promote'), transactionId: preview.transactionId })).metadata.stagingpaths,
    preview.metadata.stagingpaths
  );
  const publicPath = preview.metadata.mediaPromotions[0].publicPath;
  assert.match(publicPath, /^\/uploads\/[a-f0-9]{64}\.webp$/);
  await service.apply({ ...context('promote'), transactionId: preview.transactionId });
  assert.deepEqual(finalized, preview.metadata.mediaPromotions[0]);
  assert.deepEqual(await fs.readFile(stagedPath), bytes, 'Shared staged bytes remain available to other draft leases.');
  const destination = path.join(root, 'public', ...publicPath.split('/').filter(Boolean));
  assert.deepEqual(await fs.readFile(destination), bytes);

  const restore = await service.previewRestore({
    ...context('promote-restore'),
    sourceTransactionId: preview.transactionId
  });
  await service.apply({ ...context('promote-restore'), transactionId: restore.transactionId });
  assert.deepEqual(await fs.readFile(stagedPath), bytes);
  await assert.rejects(fs.access(destination));
});
