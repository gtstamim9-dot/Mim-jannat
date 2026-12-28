'use strict';
try { require.resolve('grammy'); } catch (e) {
  const Module = require('module'); const orig = Module._resolveFilename; const fake = require.resolve('./_grammy-stub.js');
  Module._resolveFilename = function (r, ...a) { return r === 'grammy' ? fake : orig.call(this, r, ...a); };
}
const test = require('node:test');
const assert = require('node:assert/strict');
const createPremium = require('../premium');
const createFeatures = require('../features');
const createPermissions = require('../permissions');
const { ensureShape } = require('../shape');

const GROUP = -100500, CHANNEL = -100900, CREATOR = 10, ADMIN = 11, MEMBER = 12;

test('v3.3 লিংক: সদস্যেরটা মোছে; Admin, চ্যানেল পোস্ট ও নিজের চ্যানেলের পোস্ট-লিংক থাকে', async () => {
  const bot = { command() {}, callbackQuery() {}, on() {}, use() {}, api: {} };
  const db = {}; ensureShape(db);
  const hooks = {};
  const premium = createPremium({ bot, db, saveDb: async () => {}, pending: new Map(), keyOf: () => 'k', isOwner: () => false, isPrivate: () => false, isGroup: () => true, extra: {}, permissions: createPermissions({ ownerId: '1' }), hooks, getBotInfo: () => ({ id: 1 }) });
  const c = premium.cfgFor(GROUP); c.moderation.links = true; c.adminExempt = false; c.notices = false;
  const deleted = [];
  const api = {
    getChatMember: async (_c, id) => ({ status: id === CREATOR ? 'creator' : id === ADMIN ? 'administrator' : 'member' }),
    getChat: async id => (id === GROUP ? { linked_chat_id: CHANNEL } : { username: 'mychannel' }),
    deleteMessage: async (_c, id) => { deleted.push(id); }, sendMessage: async () => ({ message_id: 9 })
  };
  let n = 0;
  const removed = async (from, message) => {
    const msg = { message_id: ++n, ...message }, before = deleted.length;
    await hooks.moderate({ chat: { id: GROUP, type: 'supergroup' }, from: { id: from, first_name: 'x', is_bot: false }, message: msg, msg, api, reply: async () => {} }, async () => {});
    return deleted.length > before;
  };
  assert.equal(await removed(MEMBER, { text: 'https://spam.com' }), true);
  assert.equal(await removed(MEMBER, { text: 'https://t.me/otherchannel/5' }), true);
  assert.equal(await removed(MEMBER, { text: 'দেখো https://t.me/mychannel/5' }), false);
  assert.equal(await removed(MEMBER, { text: 't.me/c/900/77' }), false);
  assert.equal(await removed(MEMBER, { text: 'https://t.me/mychannel/5 আর spam.com' }), true);
  assert.equal(await removed(MEMBER, { text: 'https://t.me/mychannel/5 https://t.me/otherchannel/1' }), true);
  assert.equal(await removed(ADMIN, { text: 'https://spam.com' }), false);
  assert.equal(await removed(CREATOR, { text: 'https://spam.com' }), false);
  assert.equal(await removed(777000, { text: 'https://spam.com', is_automatic_forward: true, sender_chat: { id: CHANNEL } }), false);
});

test('v3.3 Broadcast: ইউজার / গ্রুপ / দুটোই — যেটা বাছা হয় শুধু সেখানেই যায়', async () => {
  for (const [target, want] of [['users', ['101', '102']], ['groups', ['-1']], ['both', ['101', '102', '-1']]]) {
    const db = {}; ensureShape(db);
    db.users = { 101: {}, 102: {} }; db.groups = { '-1': { active: true }, '-2': { active: false } };
    const bot = { command() {}, callbackQuery() {}, on() {}, use() {}, api: {} };
    const extra = createFeatures({ bot, db, saveDb: async () => {}, pending: new Map(), keyOf: () => 'k', isOwner: () => true, isPrivate: () => true, isGroup: () => false, isCommand: () => false, getBotInfo: () => ({ id: 1 }), ownerId: '1', permissions: createPermissions({ ownerId: '1' }), hooks: {} });
    const got = [];
    let finished; const done = new Promise(r => { finished = r; });
    const api = { copyMessage: async chat => { got.push(chat); }, editMessageText: async () => {}, sendMessage: async (_c, t) => { if (String(t).startsWith('📊')) finished(); return { message_id: 1 }; } };
    extra.broadcast(api, { id: 'j', fromChatId: 1, messageId: 1, buttons: [], ownerChatId: 1, target });
    await done;
    assert.deepEqual(got, want, target);
  }
});
