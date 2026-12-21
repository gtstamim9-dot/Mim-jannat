'use strict';
try { require.resolve('grammy'); } catch (e) {
  const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
  Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const wc = require('../welcomecore');
const { ensureShape } = require('../shape');
const studioMod = require('../studio');

const fresh = () => { const db = {}; ensureShape(db); return db; };
const spec = t => wc.textSpec(t, []);

test('একই গ্রুপে যেখানেই সেট করুন, সব জায়গায় একই মেসেজ', () => {
  const db = fresh();
  wc.setSpec(db, '-100', 'welcome', spec('আমার ওয়েলকাম'));
  const a = wc.effective(db, '-100', 'welcome'), b = wc.specFor(db, '-100', 'welcome');
  assert.equal(a.spec.parts[0].text, 'আমার ওয়েলকাম');
  assert.deepEqual(b, a.spec); // Preview ও আসল পাঠানো একই স্পেক
  assert.equal(wc.describe(db, '-100', 'welcome').own, true);
});
test('এক গ্রুপের পরিবর্তন অন্য গ্রুপে যায় না', () => {
  const db = fresh();
  wc.setSpec(db, '-1', 'welcome', spec('এক'));
  wc.setSpec(db, '-2', 'welcome', spec('দুই'));
  wc.toggle(db, '-1', 'welcome');
  assert.equal(wc.effective(db, '-1', 'welcome').on, false);
  assert.equal(wc.effective(db, '-2', 'welcome').on, true);
  assert.equal(wc.effective(db, '-2', 'welcome').spec.parts[0].text, 'দুই');
  assert.notEqual(wc.effective(db, '-3', 'welcome').src, 'group');
});
test('ডিফল্ট: নিজের নেই → গ্লোবাল → বটের ডিফল্ট; ডিফল্টে মেনশন যোগ হয়', () => {
  const db = fresh();
  let e = wc.effective(db, '-5', 'welcome'); assert.equal(e.src, 'default'); assert.equal(e.on, true);
  const d = wc.specFor(db, '-5', 'welcome'); assert.ok(d.parts[0].text.startsWith('{mention} '));
  wc.setSpec(db, 'g', 'welcome', spec('সবার ডিফল্ট'));
  e = wc.effective(db, '-5', 'welcome'); assert.equal(e.src, 'global'); assert.equal(e.spec.parts[0].text, 'সবার ডিফল্ট');
  wc.setSpec(db, '-5', 'welcome', spec('নিজের')); assert.equal(wc.effective(db, '-5', 'welcome').spec.parts[0].text, 'নিজের');
  wc.reset(db, '-5', 'welcome'); assert.equal(wc.effective(db, '-5', 'welcome').src, 'global');
});
test('অন/অফ বদলালে মেসেজ হারায় না, অটো-ডিলিট শুধু ওই গ্রুপে', () => {
  const db = fresh();
  wc.setSpec(db, '-7', 'welcome', spec('x'));
  wc.toggle(db, '-7', 'welcome'); wc.toggle(db, '-7', 'welcome');
  assert.equal(wc.effective(db, '-7', 'welcome').spec.parts[0].text, 'x');
  assert.equal(wc.cycleDel(db, '-7', 'welcome'), 30);
  assert.equal(wc.effective(db, '-8', 'welcome').del, 0);
});
test('বিদায়: সেট না থাকলে চুপ; সেট করলে কাজ করে', () => {
  const db = fresh();
  assert.equal(wc.effective(db, '-9', 'bye').spec, null);
  wc.setSpec(db, '-9', 'bye', spec('আল্লাহ হাফেজ'));
  assert.equal(wc.effective(db, '-9', 'bye').on, true);
});

test('মাইগ্রেশন: শেষে যেখানে সেট করা হয়েছিল সেটিই নেওয়া হয় (Premium)', () => {
  const db = fresh();
  db.x.groups['-10'] = { welcome: { on: true, del: 0, spec: spec('স্টুডিওর পুরোনো') } };
  db.groupSettings['-10'] = { welcome: { text: '/settings-এর', enabled: true } };
  db.premium.groups['-10'] = { welcome: { enabled: true, text: 'প্রিমিয়ামের নতুন', mediaType: '', fileId: '', buttons: [{ label: 'A', url: 'https://a.bc' }], deleteAfter: 60 } };
  db.welcomeSrc['-10'] = { src: 'premium', at: 1 };
  assert.equal(wc.migrate(db), 1);
  const e = wc.effective(db, '-10', 'welcome');
  assert.equal(e.spec.parts[0].text, 'প্রিমিয়ামের নতুন'); assert.equal(e.del, 60);
  assert.equal(e.spec.buttons[0][0].label, 'A');
  assert.equal(db.x.groups['-10'].welcome.prevSpec.parts[0].text, 'স্টুডিওর পুরোনো'); // পুরোনোটাও হারায়নি
  assert.equal(wc.migrate(db), 0); // দ্বিতীয়বার কিছু বদলায় না
});
test('মাইগ্রেশন: /settings-এ সেট করা মেসেজ ও ফরম্যাটিং ঠিক থাকে, অফ থাকলে অফই', () => {
  const db = fresh();
  const ents = [{ type: 'bold', offset: 0, length: 3 }];
  db.groupSettings['-11'] = { welcome: { text: 'abc def', entities: ents, enabled: false } };
  db.welcomeSrc['-11'] = { src: 'extra', at: 1 };
  wc.migrate(db);
  const e = wc.effective(db, '-11', 'welcome');
  assert.equal(e.spec.parts[0].text, 'abc def'); assert.deepEqual(e.spec.parts[0].entities, ents); assert.equal(e.on, false);
});
test('মাইগ্রেশন: শুধু ON/OFF চাপলে/ডিফল্ট চাপলে আগের সেট করা Studio মেসেজ হারায় না', () => {
  const db = fresh();
  db.x.groups['-12'] = { welcome: { on: true, del: 300, spec: spec('স্টুডিও') } };
  db.groupSettings['-12'] = { welcome: { enabled: false } };
  db.welcomeSrc['-12'] = { src: 'extra', at: 1 };
  wc.migrate(db);
  const e = wc.effective(db, '-12', 'welcome');
  assert.equal(e.spec.parts[0].text, 'স্টুডিও'); assert.equal(e.on, false); assert.equal(e.del, 300);
});
test('মাইগ্রেশন: কিছুই সেট না থাকলে কিছু বদলায় না; পুরোনো Premium বিদায় আসে', () => {
  const db = fresh();
  db.premium.groups['-13'] = { welcome: { enabled: false, text: 'আসসালামু আলাইকুম {name}! 🌸 গ্রুপে স্বাগতম।', mediaType: '', fileId: '', buttons: [], deleteAfter: 0 }, goodbye: { enabled: true, text: 'বিদায়', deleteAfter: 0 } };
  wc.migrate(db);
  assert.equal(wc.effective(db, '-13', 'welcome').src, 'default');
  assert.equal(wc.effective(db, '-13', 'bye').spec.parts[0].text, 'বিদায়');
});

// ---- সম্পূর্ণ প্রবাহ: studio মডিউলের আসল কোড দিয়ে Preview = join = সেভ ----
function makeStudio(db) {
  const handlers = { cmds: {}, cbs: [], msgs: [] };
  const bot = { command: (n, fn) => { for (const x of [].concat(n)) handlers.cmds[x] = fn; }, callbackQuery: (re, fn) => handlers.cbs.push([re, fn]), on: (f, fn) => handlers.msgs.push([f, fn]), use() {} };
  const studio = studioMod({ bot, db, saveDb: async () => {}, pending: new Map(), keyOf: c => String(c.from.id), isOwner: () => true, isPrivate: c => c.chat.type === 'private', isGroup: c => c.chat.type !== 'private',
    permissions: { canManageChat: async () => ({ allowed: true, verified: true }) }, premium: { cfgFor: () => ({ moderation: {}, filters: [], notices: true }) }, extra: { globalEnabled: () => true, groupSettingRaw: () => true }, getBotInfo: () => ({ id: 1 }), translateFor: async (_c, t) => t });
  return { studio, handlers };
}
test('আসল কোড: সব মেনুর Preview ও নতুন সদস্যের মেসেজ হুবহু এক', async () => {
  const db = fresh();
  const { studio } = makeStudio(db);
  wc.setSpec(db, '-20', 'welcome', wc.textSpec('স্বাগতম {name}!', []));
  const sent = [];
  const api = { sendMessage: async (chat, text, o) => { sent.push({ chat, text, o }); return { message_id: sent.length }; } };
  const ctx = { api, chat: { id: -20, type: 'supergroup', title: 'আমার গ্রুপ' }, from: { id: 5, first_name: 'রহিম' }, reply: async t => sent.push({ reply: t }) };
  await studio.previewGreet({ ...ctx, chat: { id: 55, type: 'private' } }, -20, 'welcome'); // প্রাইভেট চ্যাট থেকে Preview
  await studio.greet(ctx, 'welcome', [{ id: 9, first_name: 'রহিম' }]); // নতুন সদস্য যোগ
  const texts = sent.filter(x => x.text).map(x => x.text);
  assert.equal(texts.length, 2); assert.equal(texts[0], 'স্বাগতম রহিম!'); assert.equal(texts[1], 'স্বাগতম রহিম!');
  // বন্ধ করলে নতুন সদস্যকে পাঠায় না
  wc.toggle(db, '-20', 'welcome'); sent.length = 0;
  await studio.greet(ctx, 'welcome', [{ id: 9, first_name: 'রহিম' }]);
  assert.equal(sent.length, 0);
});
test('আসল কোড: কিছু সেট না থাকলে ডিফল্ট যায় ও Preview-ও ডিফল্ট; গ্রুপ আলাদা', async () => {
  const db = fresh();
  const { studio } = makeStudio(db);
  const sent = [];
  const api = { sendMessage: async (chat, text) => { sent.push({ chat, text }); return { message_id: sent.length }; } };
  const mk = id => ({ api, chat: { id, type: 'supergroup', title: 'G' + id }, from: { id: 5, first_name: 'রহিম' }, reply: async () => {} });
  wc.setSpec(db, '-31', 'welcome', wc.textSpec('শুধু ৩১', []));
  await studio.greet(mk(-30), 'welcome', [{ id: 9, first_name: 'রহিম' }]);
  await studio.greet(mk(-31), 'welcome', [{ id: 9, first_name: 'রহিম' }]);
  assert.ok(sent[0].text.includes('স্বাগতম')); assert.equal(sent[1].text, 'শুধু ৩১');
});
test('welcomecore: পুরোনো ডেটায় রেকর্ড ভাঙা থাকলেও কখনো ক্র্যাশ করে না', () => {
  const db = { x: { groups: { '-40': { welcome: 5 } }, global: { welcome: null } }, premium: { groups: { '-40': { welcome: 'x' } } }, groupSettings: { '-40': 'bad' }, welcomeSrc: { '-40': 7 } };
  assert.doesNotThrow(() => { wc.migrate(db); wc.effective(db, '-40', 'welcome'); wc.describe(db, '-40', 'welcome'); });
});
