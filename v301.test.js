'use strict';
try { require.resolve('grammy'); } catch (e) {
  const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
  Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const fmt = require('../fmt');
const createPremium = require('../premium');

// ব্যবহারকারীর স্ক্রিনশটের মতো মেসেজ: বোল্ড হেডলাইন + দুটি কোট-ব্লক + ইমোজি
const TEXT = 'আসসালামু আলাইকুম,{name} ! 🌸\n💚 আমার জান GTS-এর গ্রুপে স্বাগতম।👋\n💬 কিছু বলার থাকলে জানাও।';
const ENTS = [
  { type: 'bold', offset: 0, length: 26 },
  { type: 'blockquote', offset: 27, length: 38 },
  { type: 'blockquote', offset: 66, length: 22 }
];

test('trimFmt: লেখা ট্রিম করলেও entities ঠিক জায়গায় থাকে', () => {
  const r = fmt.trimFmt('  \n' + TEXT + '  ', ENTS.map(e => ({ ...e, offset: e.offset + 3 })));
  assert.equal(r.text, TEXT);
  assert.deepEqual(r.entities, ENTS);
});

test('wrapFmt: Preview-এর হেডার বসালে ফরম্যাটিং একই অক্ষরে থাকে', () => {
  const head = '🌸 Welcome Message Preview\n\n';
  const w = fmt.wrapFmt(head, TEXT, ENTS, '\n\nএটাই কি?');
  for (let i = 0; i < ENTS.length; i++) {
    assert.equal(w.text.substr(w.entities[i].offset, w.entities[i].length), TEXT.substr(ENTS[i].offset, ENTS[i].length));
    assert.equal(w.entities[i].type, ENTS[i].type);
  }
});

test('joinFmt: সব placeholder বসে এবং ফরম্যাটিং অক্ষত থাকে', () => {
  const users = [{ id: 7, first_name: 'রাফি', last_name: 'আহমেদ', username: 'rafi' }];
  const chat = { title: 'GTS Family' };
  const t = '{name}|{mention}|{fullname}|{username}|{group}';
  const r = fmt.joinFmt(t, [{ type: 'bold', offset: 0, length: t.length }], users, chat, true);
  assert.equal(r.text, 'রাফি|রাফি আহমেদ|রাফি আহমেদ|@rafi|GTS Family');
  assert.ok(r.entities.some(e => e.type === 'text_link' && e.url === 'tg://user?id=7'));
  assert.ok(r.entities.some(e => e.type === 'bold'));
  // কোনো placeholder না থাকলে আগের মতোই শুরুতে মেনশন, ফরম্যাটিং সরে যায় না
  const p = fmt.joinFmt('স্বাগতম', [{ type: 'bold', offset: 0, length: 7 }], users, chat, false);
  const b = p.entities.find(e => e.type === 'bold');
  assert.equal(p.text.substr(b.offset, b.length), 'স্বাগতম');
});

test('whyFail: ঠিক কারণ বলে', () => {
  assert.match(fmt.whyFail({ description: 'Bad Request: message is too long' }).text, /৪০৯৬/);
  assert.match(fmt.whyFail(Object.assign(new Error('no space'), { message: 'ENOSPC: no space left' })).text, /ডিস্কে জায়গা নেই/);
  assert.match(fmt.whyFail({ description: 'Bad Request: can\'t parse entities' }).text, /সঠিক কারণ: Bad Request/);
});

test('premium sendConfigured: সংরক্ষিত entities দিয়ে হুবহু যায় (HTML রূপান্তর ছাড়া)', async () => {
  const premium = createPremium({ bot: { on() {}, command() {}, callbackQuery() {}, use() {} }, db: { groups: {}, groupSettings: {} }, saveDb: async () => {}, pending: new Map(), keyOf: () => 'k', isOwner: () => true, isPrivate: () => true, isGroup: () => false, permissions: {}, getBotInfo: () => null, extra: {} });
  const sent = [];
  const api = { sendMessage: async (id, text, o) => { sent.push([id, text, o]); return { message_id: 1 }; } };
  await premium.sendConfigured(api, -100, { text: TEXT, entities: ENTS, buttons: [] }, [{ id: 9, first_name: 'নাদিয়া' }], { title: 'G' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][2].parse_mode, undefined);
  assert.ok(sent[0][1].startsWith('আসসালামু আলাইকুম,নাদিয়া ! 🌸'));
  assert.equal(sent[0][2].entities.filter(e => e.type === 'blockquote').length, 2);
});
