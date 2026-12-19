'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ws = require('../welcomesrc');
const photos = require('../photos');
const reactions = require('../reactions');
const mem = require('../memory');
const { ensureShape } = require('../shape');

test('welcome: last saved system wins, per group', () => {
  const db = {}; ensureShape(db);
  ws.mark(db, '1', 'premium'); ws.mark(db, '2', 'extra');
  assert.equal(ws.resolve(db, '1'), 'premium');
  assert.equal(ws.resolve(db, '2'), 'extra');
  ws.mark(db, '1', 'extra'); assert.equal(ws.resolve(db, '1'), 'extra');
});
test('photos: request detection', () => {
  assert.equal(photos.wantsPhoto('তোমার ছবি দাও'), true);
  assert.equal(photos.wantsPhoto('send your pic'), true);
  assert.equal(photos.wantsPhoto('আমার ছবি দেখো'), false);
  assert.equal(photos.wantsPhoto('আজকে আবহাওয়া কেমন'), false);
});
test('reactions: groups and channels always get a valid emoji', () => {
  for (const scope of ['group', 'channel']) for (let i = 0; i < 30; i++) {
    const e = reactions.choose({ text: 'hello' }, { scope, chatId: scope + 1 });
    assert.ok(e && typeof e === 'string');
  }
});
test('memory helpers', () => {
  assert.ok(mem.similarity('আমি ভালো আছি', 'আমি ভালো আছি') >= 0.99);
  assert.ok(mem.similarity('আমি ভালো আছি', 'পুরো আলাদা কথা এখানে') < 0.5);
});
test('shape: ensureShape fills missing sections and is idempotent', () => {
  const db = {}; ensureShape(db); const j = JSON.stringify(db); ensureShape(db);
  assert.equal(JSON.stringify(db), j);
  assert.ok(db.groupSettings && db.mem && db.botPhotos && db.welcomeSrc);
});
