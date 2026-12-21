'use strict';
// v3.1.0 — স্টিকারের ভাব (mood) বুঝে সাড়া।
//
// আগের সমস্যা: ইউজার যে স্টিকার দিত, বট প্রায়ই সেই একই স্টিকার (বা একই এক-দুটি স্টিকার) ফেরত দিত; ভাব মিলত না;
// রাগের স্টিকারেও পাল্টা স্টিকার দিত।
//
// এখন:
//  • স্টিকারের ইমোজি থেকে ভাব চেনা হয়: রাগ, মন খারাপ, ভালোবাসা/রোমান্টিক, কিউট, আনন্দ, হাসি, লজ্জা, অবাক, ঘুম, দোয়া, সালাম...
//  • রাগ / মন খারাপ / বিরক্তির স্টিকারে স্টিকার নয় — AI মানুষের মতো কথায় সাড়া দেয় ("রাগ করেছো নাকি? 🥺")।
//  • ভালো ভাবের স্টিকারে (প্রেম → প্রেম/লজ্জা, কিউট → কিউট, হাসি → হাসি ...) Owner-এর পছন্দের প্যাক (/stickers) থেকে, না থাকলে
//    ইউজারের স্টিকারের নিজের প্যাক থেকে, একই ভাবের স্টিকার বাছা হয়।
//  • একই স্টিকার বারবার নয়: প্রতি চ্যাটে সাম্প্রতিক পাঠানো স্টিকার মনে রাখা হয়; ইউজারের স্টিকার কখনোই হুবহু ফেরত যায় না।
//  • মিল না পেলে (ভাবের স্টিকার নেই) স্টিকার না দিয়ে কথায় সাড়া দেয়।
const CACHE_MS = 6 * 3600 * 1000;
const CACHE_MAX = 200;
const RECENT_KEEP = 12;
const RECENT_CHATS_MAX = 500;
const TEXT_SHARE = 0.2; // ভালো ভাবের স্টিকারেও মাঝে মাঝে (২০%) কথায় সাড়া — আরও মানুষের মতো

const strip = e => String(e || '').replace(/\uFE0F/g, '').trim();
const MOOD_EMOJI = {
  angry: '😡 😠 🤬 👿 💢 😤 😾 🖕 👊 🔪',
  sad: '😢 😭 😞 😔 🥺 💔 😿 😥 😓 ☹ 🙁 😩 😫 😪 🥹 😰 😨 😟 🤕 🤒 😷',
  annoyed: '😒 😑 🙄 😐 😶 🤨 😕 🫤 😬 🤦 🤷',
  love: '😍 🥰 😘 😚 😙 💋 ❤ 💕 💖 💗 💞 💓 💘 💝 🫶 😻 🌹 ♥ 💑 😗 🧡 💛 💚 💙 💜 🤍 🤎 🖤 💟 🫰 😽 🥂 🌷 💐',
  cute: '😊 ☺ 🤗 😇 🐰 🧸 🌸 ✨ 🎀 🐱 🐶 🐻 🦋 🍭 🍓 🍰 🧁 🐣 🐥 🐼 🦄 🌼 🥳 😋',
  happy: '😁 😄 😃 😀 😆 🎉 😎 🤩 👍 👏 🙌 💪 ✌ 🤞 👌 🔥 💯 🏆 😌 🥳',
  laugh: '😂 🤣 😹 😝 😜 🤪 😛 😅 😆 🫠',
  shy: '🙈 😳 🫣 🥴 😏 🫢 🤭',
  surprise: '😮 😲 😱 🤯 😧 😯 😵 🤔 🧐 😦 😮‍💨',
  sleepy: '😴 😪 🥱 💤 🌙 🛌',
  pray: '🙏 🤲 🕌 📿 🕋 ☪',
  wave: '👋 🤝 ✋ 🖐 🫡 🤙'
};
const EMOJI_MOOD = new Map();
for (const [mood, list] of Object.entries(MOOD_EMOJI)) for (const e of list.split(/\s+/).filter(Boolean)) if (!EMOJI_MOOD.has(strip(e))) EMOJI_MOOD.set(strip(e), mood);

const NEGATIVE = new Set(['angry', 'sad', 'annoyed']); // এগুলোতে স্টিকার নয়, কথায় সাড়া
const LABEL = {
  angry: 'রাগের', sad: 'মন খারাপের', annoyed: 'বিরক্তি/অভিমানের', love: 'ভালোবাসা/রোমান্টিক', cute: 'কিউট/মিষ্টি', happy: 'আনন্দের',
  laugh: 'হাসির', shy: 'লজ্জার', surprise: 'অবাক হওয়ার', sleepy: 'ঘুম/রাতের', pray: 'দোয়া/ধন্যবাদের', wave: 'সালাম/হাই-হ্যালোর'
};
// ইউজারের ভাব → উত্তরের স্টিকারের ভাব (আগেরটি অগ্রাধিকার)
const REPLY_MOODS = {
  love: ['love', 'shy', 'cute'], cute: ['cute', 'love', 'happy'], happy: ['happy', 'cute', 'laugh'], laugh: ['laugh', 'happy'],
  shy: ['shy', 'cute', 'love'], surprise: ['surprise', 'laugh', 'cute'], sleepy: ['sleepy', 'cute', 'love'], pray: ['pray', 'love', 'cute'],
  wave: ['wave', 'happy', 'cute'], unknown: ['cute', 'love', 'happy']
};

// স্টিকারের ভাব: ইমোজি ধরে (একাধিক ইমোজি থাকলে প্রথম চেনা ভাব; নেতিবাচক ভাব অগ্রাধিকার পায় — ভুল করে হাসা এড়াতে)
function moodOf(sticker) {
  const raw = sticker && sticker.emoji ? String(sticker.emoji) : '';
  const parts = [...raw.replace(/\uFE0F/g, '')].filter(c => /\p{Extended_Pictographic}/u.test(c));
  const found = [];
  for (const ch of parts) { const m = EMOJI_MOOD.get(strip(ch)); if (m) found.push(m); }
  const neg = found.find(m => NEGATIVE.has(m));
  return neg || found[0] || 'unknown';
}
const moodLabel = mood => LABEL[mood] || '';
const isNegative = mood => NEGATIVE.has(mood);

module.exports = function createStickerReplier({ random = Math.random, now = Date.now } = {}) {
  const cache = new Map();   // set_name -> { t, stickers }
  const recent = new Map();  // চ্যাটের চাবি -> সাম্প্রতিক পাঠানো স্টিকারের file_unique_id
  const pick = arr => arr[Math.floor(random() * arr.length)];
  const kind = s => `${Boolean(s.is_animated)}:${Boolean(s.is_video)}`;

  async function packOf(api, name) {
    let c = cache.get(name);
    if (!c || now() - c.t > CACHE_MS) {
      const set = await api.getStickerSet(name);
      c = { t: now(), stickers: Array.isArray(set && set.stickers) ? set.stickers : [] };
      cache.delete(name);
      cache.set(name, c);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    return c.stickers;
  }
  const seen = key => recent.get(key) || [];
  function remember(key, uid) {
    if (!key || !uid) return;
    const list = seen(key).filter(x => x !== uid); list.push(uid);
    recent.delete(key); recent.set(key, list.slice(-RECENT_KEEP));
    if (recent.size > RECENT_CHATS_MAX) recent.delete(recent.keys().next().value);
  }

  // কথায় সাড়া দেবে নাকি স্টিকারে: { mood, mode: 'text'|'sticker' }
  function plan(sticker) {
    const mood = moodOf(sticker);
    if (isNegative(mood)) return { mood, mode: 'text' };
    return { mood, mode: random() < TEXT_SHARE ? 'text' : 'sticker' };
  }

  // উত্তরের স্টিকারের file_id (কখনো throw করে না; মিল না পেলে null — তখন কথায় সাড়া)
  async function choose(api, sticker, packs = [], chatKey = '') {
    if (!sticker) return null;
    const mood = moodOf(sticker);
    if (isNegative(mood)) return null;
    const wanted = REPLY_MOODS[mood] || REPLY_MOODS.unknown;
    const used = new Set(seen(chatKey));
    used.add(sticker.file_unique_id);
    const sources = [];
    for (const name of [...(Array.isArray(packs) ? packs : [])]) sources.push({ name, own: false });
    if (sticker.set_name && (!sticker.type || sticker.type === 'regular') && !sources.some(x => x.name === sticker.set_name)) sources.push({ name: sticker.set_name, own: true });

    // একাধিক প্যাক একসাথে ধরা হয়, যাতে একটি প্যাকের এক-দুটি স্টিকারই বারবার না আসে
    const pool = [];
    for (const src of sources) {
      try {
        for (const x of await packOf(api, src.name)) {
          if (!x || !x.file_id || !x.file_unique_id) continue;
          if (src.own && kind(x) !== kind(sticker)) continue; // নিজের প্যাকে অ্যানিমেটেড/ভিডিও/সাধারণ মেশানো নয়
          pool.push({ ...x, _mood: moodOf(x) });
        }
      } catch (e) { console.error('Sticker pack unavailable:', e.message); }
    }
    for (const strict of [true, false]) { // প্রথমে সাম্প্রতিক ১২টি বাদ দিয়ে; না পেলে শুধু সর্বশেষটি বাদ দিয়ে
      const banned = strict ? used : new Set([sticker.file_unique_id, ...seen(chatKey).slice(-1)]);
      for (const m of wanted) {
        const list = pool.filter(x => x._mood === m && !banned.has(x.file_unique_id));
        if (list.length) { const chosen = pick(list); remember(chatKey, chosen.file_unique_id); return chosen.file_id; }
      }
    }
    return null;
  }
  return { choose, plan };
};
Object.assign(module.exports, { moodOf, moodLabel, isNegative, MOOD_EMOJI });
