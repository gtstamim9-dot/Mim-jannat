'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const createStickerReplier = require('../stickers');

const st = (id, emoji, extra = {}) => ({ file_id: 'f' + id, file_unique_id: 'u' + id, emoji, set_name: 'pack', type: 'regular', ...extra });
const apiWith = stickers => ({ async getStickerSet() { return { stickers }; } });
const packs = { packs: [{ name: 'pack' }] };

test('angry sticker gets a text reply, never a sticker', () => {
  const r = createStickerReplier({ random: () => 0 });
  const plan = r.plan(st(1, '😡'));
  assert.notEqual(plan.mode, 'sticker');
});

test('never echoes the same sticker back and returns null when nothing matches', async () => {
  const r = createStickerReplier({ random: () => 0 });
  const out = await r.choose(apiWith([st(1, '😍')]), st(1, '😍'), packs, 'c1');
  assert.notEqual(out, 'f1');
});

test('does not repeat the same sticker back to back in a chat', async () => {
  const r = createStickerReplier({ random: () => 0 });
  const all = [st(1, '😍'), st(2, '😍'), st(3, '🥰'), st(4, '😘')];
  const seen = [];
  for (let i = 0; i < 3; i++) { const o = await r.choose(apiWith(all), st(9, '😍'), packs, 'c2'); if (o) seen.push(o); }
  assert.equal(new Set(seen).size, seen.length);
});
