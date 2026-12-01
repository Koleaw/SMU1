import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { observeContactWidgetDocuments, validIsolatedContactWidget } from './contact-widget-isolation.mjs';
import yandex from '../../src/data/yandex.json' with { type: 'json' };

test('only two GET documents directly embedded in local Contacts qualify for widget isolation', () => {
  const local = 'http://127.0.0.1:4330/SMU1/kontakty/';
  const events = new EventEmitter();
  const isolate = observeContactWidgetDocuments(events, local);
  const sample = { request: { url: 'https://yandex.ru/map-widget/v1/?map=test', method: 'GET' }, resourceType: 'Document', frameId: 'child' };
  const nav = url => events.emit('Page.frameNavigated', { frame: { id: 'main', url } });
  const attach = (frameId, parentFrameId) => events.emit('Page.frameAttached', { frameId, parentFrameId });
  nav(local);
  attach('child', 'main');
  attach('grandchild', 'child');
  const observed = isolate(sample);
  assert.equal(validIsolatedContactWidget({ ...observed, blockConfirmed: true }), true);
  assert.equal(validIsolatedContactWidget(observed), false);
  assert.ok(isolate({ ...sample, request: { url: yandex.ratingBadge.src, method: 'GET' } }));
  for (const change of [{ frameId: 'main' }, { frameId: 'grandchild' }, { resourceType: 'Fetch' },
    { request: { url: sample.request.url, method: 'POST' } },
    { request: { url: 'https://yandex.ru/static-mon/event', method: 'GET' } },
    { request: { url: 'https://example.com/map-widget/v1/', method: 'GET' } }]) {
    assert.equal(isolate({ ...sample, ...change }), null);
  }
  events.emit('Page.frameDetached', { frameId: 'child' });
  assert.equal(isolate(sample), null);
  nav('http://127.0.0.1:4330/SMU1/');
  attach('child', 'main');
  assert.equal(isolate(sample), null);
});
