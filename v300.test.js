'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const createTranslator = require('../translator');
const { raw } = require('../rawctx');
const { als } = require('../rawctx');
const ailang = require('../ailang');
const i18n = require('../i18n');
const { systemPrompt } = require('../personality');

// নকল AI: "[[n]]" টোকেন ঠিক রেখে প্রতিটি বাংলা লাইনের আগে "EN:" বসায়
function fakeFetch(log) {
  return async (_url, opts) => {
    const lines = JSON.parse(JSON.parse(opts.body).messages[1].content);
    log.push(lines);
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(lines.map(l => 'EN:' + l)) } }] }) };
  };
}
const mk = (db, log, over = {}) => createTranslator({ db, dataDir: require('os').tmpdir() + '/mj-' + Math.random().toString(16).slice(2), apiKey: 'k', model: 'm', fetchImpl: fakeFetch(log),
  getUserLang: id => ({ 1: 'en', 2: 'bn' }[id] || 'bn'), getGroupLang: id => (id === -100 ? 'hi' : null), ...over });
require('fs');

test('i18n: every language has pay_ai_free (Bengali no longer shows Arabic)', () => {
  assert.match(i18n.t('bn', 'pay_ai_free'), /ফ্রি/);
  for (const l of i18n.LANG_CODES) assert.notEqual(i18n.t(l, 'pay_ai_free'), 'pay_ai_free');
});

test('translator: message + buttons go in the receiver language; numbers, commands and callback data stay', async () => {
  const log = [], tr = mk({}, log), sent = [];
  const prev = async (m, p) => { sent.push([m, p]); return {}; };
  await tr.transform(prev, 'sendMessage', { chat_id: 1, text: 'আপনার ৫টি গ্রুপ আছে। /help দিন', reply_markup: { inline_keyboard: [[{ text: '📚 সাহায্য', callback_data: 'help:home' }]] } });
  const p = sent[0][1];
  assert.ok(p.text.startsWith('EN:') && p.text.includes('5') && p.text.includes('/help'));
  assert.ok(p.reply_markup.inline_keyboard[0][0].text.startsWith('EN:'));
  assert.equal(p.reply_markup.inline_keyboard[0][0].callback_data, 'help:home');
  // দ্বিতীয়বার ক্যাশ থেকে: আর AI ডাকা হয় না (সংখ্যা আলাদা হলেও)
  const calls = log.length;
  await tr.transform(prev, 'sendMessage', { chat_id: 1, text: 'আপনার ৯টি গ্রুপ আছে। /help দিন' });
  assert.equal(log.length, calls);
  assert.ok(sent[1][1].text.includes('9'));
});

test('translator: Bengali users, raw() content, formatted user entities and failures are never touched', async () => {
  const log = [], tr = mk({}, log), sent = [];
  const prev = async (m, p) => { sent.push(p); return {}; };
  await tr.transform(prev, 'sendMessage', { chat_id: 2, text: 'বাংলা ইউজার' });
  assert.equal(sent[0].text, 'বাংলা ইউজার');
  await raw(() => tr.transform(prev, 'sendMessage', { chat_id: 1, text: 'ইউজারের নিজের লেখা' }));
  assert.equal(sent[1].text, 'ইউজারের নিজের লেখা');
  await tr.transform(prev, 'sendMessage', { chat_id: 1, text: 'বোল্ড করা লেখা', entities: [{ type: 'bold', offset: 0, length: 4 }] });
  assert.equal(sent[2].text, 'বোল্ড করা লেখা');
  assert.equal(log.length, 0);
  const bad = mk({}, [], { fetchImpl: async () => { throw new Error('offline'); } });
  await bad.transform(prev, 'sendMessage', { chat_id: 1, text: 'নেট নেই' });
  assert.equal(sent[3].text, 'নেট নেই'); // ব্যর্থ হলে মূল লেখাই যায়
});

test('translator: user-written strings stored in the database are protected inside bot messages', async () => {
  const log = [], tr = mk({ customReplies: { x: [{ trigger: 'জাদুর শব্দ', reply: 'আমার নিজের উত্তর' }] } }, log), sent = [];
  await tr.transform(async (m, p) => { sent.push(p); return {}; }, 'sendMessage', { chat_id: 1, text: 'Custom Replies:\n1. জাদুর শব্দ → আমার নিজের উত্তর\nসব মুছতে চাইলে /del লিখুন। বটের নিজের বাক্য' });
  assert.ok(sent[0].text.includes('জাদুর শব্দ → আমার নিজের উত্তর'));
  assert.ok(sent[0].text.includes('EN:'));
});

test('translator: group language comes from the group; callback alerts use the pressing user language', async () => {
  const log = [], tr = mk({}, log), sent = [];
  const prev = async (m, p) => { sent.push(p); return {}; };
  await tr.transform(prev, 'sendMessage', { chat_id: -100, text: 'গ্রুপের বার্তা' });
  assert.ok(sent[0].text.startsWith('EN:'));
  await tr.transform(prev, 'sendMessage', { chat_id: -200, text: 'ভাষা সেট নেই' });
  assert.equal(sent[1].text, 'ভাষা সেট নেই');
  await new Promise(res => als.run({ lang: 'en', protect: [] }, async () => { await tr.transform(prev, 'answerCallbackQuery', { callback_query_id: '1', text: '🚫 শুধু Owner।' }); res(); }));
  assert.ok(sent[2].text.startsWith('EN:'));
});

test('translator: {placeholders} keep monospace entities after translation', async () => {
  const tr = mk({}, []), sent = [];
  await tr.transform(async (m, p) => { sent.push(p); return {}; }, 'sendMessage', { chat_id: 1, text: 'ব্যবহার: {mention} {name}', entities: [{ type: 'code', offset: 10, length: 9 }, { type: 'code', offset: 20, length: 6 }] });
  const p = sent[0];
  assert.ok(p.entities.length === 2 && p.entities.every(e => p.text.substr(e.offset, e.length).startsWith('{')));
});

test('ailang: "talk to me in X" is detected; translation questions and normal chat are not', () => {
  assert.deepEqual(ailang.detect('এখন থেকে আমার সাথে ইংরেজিতে কথা বলো'), { lang: 'en' });
  assert.deepEqual(ailang.detect('talk to me in Hindi please'), { lang: 'hi' });
  assert.deepEqual(ailang.detect('আমার সাথে আরবিতে কথা বলবে?'), { lang: 'ar' });
  assert.deepEqual(ailang.detect('আবার বাংলায় কথা বলো'), { lang: 'bn' });
  assert.equal(ailang.detect('hello কে ইংরেজিতে কী বলে'), null);
  assert.equal(ailang.detect('আজ আমি বাংলা সিনেমা দেখলাম'), null);
  assert.equal(ailang.detect('/lang english'), null);
  assert.deepEqual(ailang.detect('ডিফল্ট ভাষায় ফিরে যাও'), { clear: true });
});

test('persona: sweet romantic friend, honest bot answer when asked seriously, safety rules present', () => {
  const p = systemPrompt('রিনা', false);
  for (const k of ['বান্ধবী', 'আই লাভ ইউ', 'GTS Tarek-এর তৈরি একটি AI', 'ইসলামিক', 'ধাপে ধাপে', 'ব্যবহারকারী খুব কষ্টে', 'বয়স ১৮-র কম']) assert.ok(p.includes(k), k);
  assert.equal(systemPrompt('রিনা', true).includes('আই লাভ ইউ'), false); // গ্রুপে প্রেমের কথা নয়
});
