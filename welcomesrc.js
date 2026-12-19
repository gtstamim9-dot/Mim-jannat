'use strict';
// v3.1.0 — ওয়েলকাম: "শেষে যেটা সেট/চালু করেছেন, সেটাই চলবে"।
//
// আগের সমস্যা: ওয়েলকাম সেট করার ৩টি আলাদা জায়গা আছে (/welcome কন্ট্রোল মেনু, /premium → Welcome, /settings → Welcome)
// এবং সবার ওপরে সব-গ্রুপের ডিফল্ট। নতুন সদস্য যোগ হলে কোনটি যাবে তা ঠিক করা ছিল একটি স্থির ক্রমে।
// তাই আপনি শেষে যেটা সেট করতেন, সেটা না গিয়ে আগের কোনো সেটিং চলে যেত — "ভুলে যাওয়ার" মতো দেখাত।
//
// এখন: যেকোনো জায়গায় ওয়েলকাম সেভ/চালু/বন্ধ করলে সেই গ্রুপের জন্য সেই জায়গাটিই "সক্রিয়" হিসেবে চিহ্নিত হয়।
// নতুন সদস্য যোগ হলে ও Preview-তে ঠিক সেটিই ব্যবহার হয়। প্রতিটি গ্রুপের চিহ্ন আলাদা — গ্রুপের সঙ্গে গ্রুপ মেশে না।
const SOURCES = ['studio', 'premium', 'extra'];
const LABEL = {
  studio: '/welcome (কন্ট্রোল মেনু → 🌸 ওয়েলকাম)',
  premium: '/premium → 🌸 Welcome',
  extra: '/settings → 🌸 Welcome'
};

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

function mark(db, chatId, src) {
  if (!SOURCES.includes(src) || chatId === 'g' || chatId == null) return false;
  if (!isObj(db.welcomeSrc)) db.welcomeSrc = {};
  db.welcomeSrc[String(chatId)] = { src, at: Date.now() };
  return true;
}
function clear(db, chatId) {
  if (isObj(db.welcomeSrc)) delete db.welcomeSrc[String(chatId)];
}
function marked(db, chatId) {
  const r = isObj(db.welcomeSrc) ? db.welcomeSrc[String(chatId)] : null;
  return r && SOURCES.includes(r.src) ? r.src : null;
}
const studioHas = (db, id) => Boolean(
  (isObj(db.x) && isObj(db.x.groups) && db.x.groups[id] && db.x.groups[id].welcome && db.x.groups[id].welcome.spec) ||
  (isObj(db.x) && isObj(db.x.global) && db.x.global.welcome && db.x.global.welcome.spec)
);
const premiumOn = (db, id) => Boolean(isObj(db.premium) && isObj(db.premium.groups) && db.premium.groups[id] && db.premium.groups[id].welcome && db.premium.groups[id].welcome.enabled);

// কোন সিস্টেমের ওয়েলকাম এই গ্রুপে সক্রিয়: 'studio' | 'premium' | 'extra'
function resolve(db, chatId) {
  const id = String(chatId);
  const m = marked(db, id);
  if (m === 'studio' && studioHas(db, id)) return 'studio';
  if (m === 'premium' || m === 'extra') return m;
  // কোনো চিহ্ন নেই (পুরোনো ডেটা): আগের ক্রমই বজায় — কিছুই বদলায় না
  if (studioHas(db, id)) return 'studio';
  if (premiumOn(db, id)) return 'premium';
  return 'extra';
}

// মেনুর নিচে দেখানোর লাইন: এই ভিউটি সক্রিয় কি না, নইলে কোনটি সক্রিয়
function statusLine(db, chatId, me) {
  const act = resolve(db, chatId);
  if (act === me) return '\n\n✅ এই গ্রুপে নতুন সদস্য এলে এই ওয়েলকামটিই যাবে।';
  return `\n\n⚠️ এই গ্রুপে এখন ${LABEL[act]}-এর ওয়েলকাম সক্রিয় আছে (সেটিই নতুন সদস্যদের কাছে যাবে)। এটিকে ব্যবহার করতে নিচের "✅ এটাকে সক্রিয় করুন" চাপুন।`;
}
const needsActivate = (db, chatId, me) => resolve(db, chatId) !== me;

module.exports = { SOURCES, LABEL, mark, clear, marked, resolve, statusLine, needsActivate };
