'use strict';
// সম্পূর্ণ প্রবাহ: আসল features + premium + studio কোড একসাথে, মক বট দিয়ে। এক মেনুতে সেট → সব মেনুতে একই।
try { require.resolve('grammy'); } catch (e) {
  const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
  Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const { Composer } = { Composer: class {} };
const createFeatures = require('../features');
const createPremium = require('../premium');
const createStudio = require('../studio');
const createPermissions = require('../permissions');
const wc = require('../welcomecore');
const { ensureShape } = require('../shape');

const OWNER = '777';
function rig() {
  const db = {}; ensureShape(db);
  const cbs = [], msgs = [], cmds = {};
  const bot = { command: (n, fn) => { for (const x of [].concat(n)) cmds[x] = fn; }, callbackQuery: (re, fn) => cbs.push([re, fn]), on: (f, fn) => { if (String(f).includes('message')) msgs.push([f, fn]); }, use() {}, api: {} };
  const pending = new Map();
  const permissions = createPermissions({ ownerId: OWNER });
  const keyOf = c => `${c.chat.id}:${c.from.id}`;
  const isPrivate = c => c.chat.type === 'private', isGroup = c => c.chat.type !== 'private';
  const isOwner = c => String(c.from && c.from.id) === OWNER;
  const hooks = {};
  const saveDb = async () => {};
  const extra = createFeatures({ bot, db, saveDb, pending, keyOf, isOwner, isPrivate, isGroup, isCommand: t => String(t || '').startsWith('/'), canManageGroup: async () => ({ allowed: true }), permissionFailure: () => {}, getBotInfo: () => ({ id: 1, username: 'b' }), ownerId: OWNER, permissions, hooks });
  extra.installEarly();
  const premium = createPremium({ bot, db, saveDb, pending, keyOf, isOwner, isPrivate, isGroup, extra, permissions, hooks, getBotInfo: () => ({ id: 1 }) });
  const studio = createStudio({ bot, db, saveDb, pending, keyOf, isOwner, isPrivate, isGroup, permissions, premium, extra, getBotInfo: () => ({ id: 1 }), translateFor: async (_c, t) => t });
  studio.install(); hooks.studio = studio; extra.installFlows();
  const out = [];
  const mkctx = (over = {}) => {
    const c = { chat: { id: 55, type: 'private' }, from: { id: Number(OWNER), first_name: 'মালিক' }, out,
      api: { sendPhoto: async (chat, id, o) => { out.push({ kind: 'photo', chat, id, o }); return { message_id: out.length }; }, sendMediaGroup: async (chat, media) => { out.push({ kind: 'group', chat, media }); return media.map((_, i) => ({ message_id: 900 + i })); }, sendMessage: async (chat, text, o) => { out.push({ kind: 'send', chat, text, o }); return { message_id: out.length }; }, getChatMember: async () => ({ status: 'creator' }), getChatAdministrators: async () => [{ status: 'creator', user: { id: Number(OWNER) } }], deleteMessage: async () => true },
      reply: async (text, o) => { out.push({ kind: 'reply', text, o }); return { message_id: out.length }; },
      editMessageText: async (text, o) => { out.push({ kind: 'edit', text, o }); }, editMessageReplyMarkup: async () => {}, answerCallbackQuery: async () => {}, deleteMessage: async () => {}, ...over };
    return c;
  };
  const press = async (data, over) => {
    const ctx = mkctx({ ...over, callbackQuery: { data, message: { message_id: 1 } }, msg: { message_id: 1 } });
    const list = cbs.filter(([re]) => (re instanceof RegExp ? re.test(data) : re === data));
    if (!list.length) throw new Error('no handler for ' + data);
    let i = 0; const next = async () => { const h = list[i++]; if (h) { ctx.match = h[0] instanceof RegExp ? h[0].exec(data) : [data]; await h[1](ctx, next); } };
    await next(); return ctx;
  };
  const say = async (text, over = {}) => {
    const message = { message_id: 100 + out.length, text, entities: [], chat: { id: 55 }, ...over.message };
    const ctx = mkctx({ ...over, message, msg: message });
    let i = 0; const next = async () => { const h = msgs[i++]; if (h) await h[1](ctx, next); };
    await next(); return ctx;
  };
  const lastText = kind => [...out].reverse().find(x => x.kind === kind);
  return { db, press, say, out, studio, pending, wc, cmds, mkctx };
}
const GID = '-1001';
test('প্রবাহ: কন্ট্রোল মেনুতে সেট → /settings, /premium, join সবখানে একই', async () => {
  const r = rig();
  await r.press(`x:ws:${GID}:welcome`);
  assert.ok(r.pending.size === 1, 'কম্পোজার চালু');
  await r.say('স্বাগতম {name}!');           // মেসেজ পাঠানো
  await r.press('x:next:0');                // পরের ধাপ → সেভ
  const rec = r.db.x.groups[GID].welcome;
  assert.equal(rec.spec.parts[0].text, 'স্বাগতম {name}!'); assert.equal(rec.on, true);
  r.out.length = 0;
  await r.press(`gs:wp:${GID}`);            // /settings থেকে Preview
  assert.equal(r.out.find(x => x.kind === 'send').text, 'স্বাগতম মালিক!');
  r.out.length = 0;
  await r.press(`pr:welcome:${GID}`);       // /premium → Welcome মেনু
  const e = r.out.find(x => x.kind === 'edit' || x.kind === 'reply');
  assert.ok(e.text.includes('স্বাগতম {name}!') && e.text.includes('এই গ্রুপের নিজস্ব'));
  r.out.length = 0;
  await r.press(`x:wp:${GID}:welcome`);     // কন্ট্রোল মেনু Preview
  assert.equal(r.out.find(x => x.kind === 'send').text, 'স্বাগতম মালিক!');
  r.out.length = 0;
  await r.studio.greet(r.mkctx({ chat: { id: Number(GID), type: 'supergroup', title: 'T' } }), 'welcome', [{ id: 9, first_name: 'করিম' }]);
  assert.equal(r.out.find(x => x.kind === 'send').text, 'স্বাগতম করিম!');
});
test('প্রবাহ: /settings থেকে সেট করলে /premium ও কন্ট্রোল মেনুও একই দেখায়; অফ করলে সবখানে অফ', async () => {
  const r = rig();
  await r.press(`gs:we:${GID}`); await r.say('হ্যালো সেটিংস'); await r.press('x:next:0');
  assert.equal(r.db.x.groups[GID].welcome.spec.parts[0].text, 'হ্যালো সেটিংস');
  await r.press(`gs:t:welcome:${GID}`);     // /settings থেকে OFF
  r.out.length = 0; await r.press(`pr:welcome:${GID}`);
  assert.ok(r.out.find(x => x.text).text.includes('বন্ধ ⛔'));
  r.out.length = 0;
  await r.studio.greet(r.mkctx({ chat: { id: Number(GID), type: 'supergroup' } }), 'welcome', [{ id: 9, first_name: 'ক' }]);
  assert.equal(r.out.filter(x => x.kind === 'send').length, 0);
  await r.press(`x:wt:${GID}:welcome`);     // কন্ট্রোল মেনু থেকে ON
  r.out.length = 0;
  await r.studio.greet(r.mkctx({ chat: { id: Number(GID), type: 'supergroup' } }), 'welcome', [{ id: 9, first_name: 'ক' }]);
  assert.equal(r.out.find(x => x.kind === 'send').text, 'হ্যালো সেটিংস'.replace('হ্যালো সেটিংস', 'হ্যালো সেটিংস'));
});
test('প্রবাহ: দুটি গ্রুপ আলাদা; /settings মেনুতে কন্ট্রোল ও Premium লিংক আছে', async () => {
  const r = rig();
  await r.press(`x:ws:-1:welcome`); await r.say('এক'); await r.press('x:next:0');
  await r.press(`x:ws:-2:welcome`); await r.say('দুই'); await r.press('x:next:0');
  assert.equal(r.db.x.groups['-1'].welcome.spec.parts[0].text, 'এক'); assert.equal(r.db.x.groups['-2'].welcome.spec.parts[0].text, 'দুই');
  r.out.length = 0; await r.press('gs:h:-1');
  const kbs = JSON.stringify(r.out.find(x => x.o && x.o.reply_markup).o.reply_markup);
  assert.ok(kbs.includes('x:m:-1') && kbs.includes('pr:home:-1'));
});

test('প্রবাহ: ছবি + ক্যাপশন + বাটন সহ ওয়েলকাম সেভ হয় এবং Preview/join-এ হুবহু যায়', async () => {
  const r = rig();
  await r.press(`x:ws:${GID}:welcome`);
  await r.say('', { message: { photo: [{ file_id: 'small' }, { file_id: 'BIG' }], text: undefined, caption: 'ক্যাপশন {name}', caption_entities: [{ type: 'bold', offset: 0, length: 3 }] } });
  await r.press('x:badd:0');
  await r.say('চ্যানেল');
  await r.say('https://t.me/abc_def');
  await r.press('x:bcol:0:success');
  await r.press('x:bdone:0');
  const rec = r.db.x.groups[GID].welcome;
  assert.equal(rec.spec.parts[0].type, 'photo'); assert.equal(rec.spec.parts[0].fileId, 'BIG');
  assert.equal(rec.spec.buttons[0][0].url, 'https://t.me/abc_def');
  r.out.length = 0;
  await r.studio.greet(r.mkctx({ chat: { id: Number(GID), type: 'supergroup', title: 'T' } }), 'welcome', [{ id: 9, first_name: 'করিম' }]);
  const p = r.out.find(x => x.kind === 'photo');
  assert.equal(p.id, 'BIG'); assert.equal(p.o.caption, 'ক্যাপশন করিম'); assert.equal(p.o.reply_markup.inline_keyboard[0][0].text, 'চ্যানেল');
});
test('প্রবাহ: ভুল ব্যক্তি অন্য গ্রুপের ওয়েলকাম বদলাতে পারে না', async () => {
  const r = rig();
  const ctx = await r.press(`x:ws:${GID}:welcome`, { from: { id: 12345, first_name: 'বাইরের' } }).catch(e => e);
  assert.equal(r.pending.size, 0);
});
