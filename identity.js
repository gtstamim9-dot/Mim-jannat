'use strict';
// v2.9.2 — Anonymous Admin পরিচয় যাচাই (একটি কেন্দ্রীয় জায়গায়)।
// সমস্যা: গ্রুপে Creator/Admin "Remain Anonymous" চালু রাখলে Telegram বটকে আসল ID দেয় না (দেয় GroupAnonymousBot 1087968824),
// তাই বট Bot Creator ও গ্রুপ Creator — কাউকেই চিনতে পারত না।
// সমাধান: Telegram-এর নিজের Admin তালিকা (getChatAdministrators) থেকে নিশ্চিত হলে তবেই আসল ব্যক্তিকে বসানো হয়:
//   • গ্রুপে মাত্র একজন anonymous Admin থাকলে সেই ব্যক্তি, অথবা
//   • একাধিক থাকলে মেসেজের author_signature (কাস্টম টাইটেল) যার সঙ্গে হুবহু মেলে।
// নিশ্চিত না হলে কিছুই আন্দাজ করা হয় না (fail-closed)।
const ANON_ADMIN_ID = '1087968824';
const TTL = 30 * 1000;
module.exports = function createIdentity() {
  const cache = new Map(); // chatId -> { at, list }
  async function anonymousAdmins(api, chatId) {
    const key = String(chatId), hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.list;
    let list = [];
    try {
      list = (await api.getChatAdministrators(chatId))
        .filter(a => a && a.is_anonymous && a.user && a.user.id != null && !a.user.is_bot)
        .map(a => ({ user: a.user, status: a.status, title: a.custom_title || '' }));
      cache.set(key, { at: Date.now(), list });
      if (cache.size > 500) cache.delete(cache.keys().next().value);
    } catch (e) { return []; }
    return list;
  }
  const isAnonymousMessage = (m, chat) => Boolean(m && chat && ['group', 'supergroup'].includes(chat.type) &&
    ((m.from && String(m.from.id) === ANON_ADMIN_ID) || (m.sender_chat && m.sender_chat.id === chat.id)));
  async function resolve(ctx) {
    const m = ctx.update && ctx.update.message;
    if (!isAnonymousMessage(m, ctx.chat)) return null;
    const list = await anonymousAdmins(ctx.api, ctx.chat.id);
    let who = null;
    if (list.length === 1) who = list[0];
    else if (list.length > 1 && m.author_signature) {
      const same = list.filter(a => a.title && a.title === m.author_signature);
      if (same.length === 1) who = same[0];
    }
    return who;
  }
  // Middleware: যাচাই হলে ctx.from হয়ে যায় আসল ব্যক্তি, তাই নিচের সব মডিউল (Bot Creator / Group Creator / Admin পরীক্ষা) সঠিকভাবে চিনে ফেলে।
  async function middleware(ctx, next) {
    try {
      const who = await resolve(ctx);
      if (who) {
        const m = ctx.update.message;
        m.from = { ...who.user, is_bot: false };
        delete m.sender_chat; // এখন এটি আসল ব্যক্তির মেসেজ হিসেবেই চলবে (Join/পেমেন্ট ও Role যাচাইসহ)
        ctx.viaAnonymous = true;
      }
    } catch (e) { console.error('[identity] anonymous resolve failed:', e.message); }
    return next();
  }
  return { middleware, resolve, isAnonymousMessage, ANON_ADMIN_ID };
};
