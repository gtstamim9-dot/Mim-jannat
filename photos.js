'use strict';
// v3.1.0 — বটের ছবি: Owner /setphoto দিয়ে ছবি সেট করেন; কেউ "তোমার ছবি দাও" বললে সেই ছবি পাঠানো হয়।
const MAX_PHOTOS = 20;
const PHOTO = /(ছবি|ফটো|ফোটো|পিক|পিকচার|সেলফি|photo|pic|pics|picture|selfie|pik)/i;
const VERB = /(দাও|দেন|দিন|দিবা|দিবে|দেখাও|দেখান|দেখাবে|পাঠাও|পাঠান|পাঠাবে|চাই|চাইছি|dao|den|dibe|dekhao|dekhaw|send|show|share|give|pls|plz)/i;
const MINE = /(আমার\s*(ছবি|ফটো|পিক|সেলফি)|my\s*(photo|pic|picture|selfie)|আমি\s.*(পাঠাচ্ছি|পাঠালাম|দিলাম))/i;
const FACE = /(মুখ|চেহারা|face)/i;
const SEE_YOU = /(তোমাকে|তোমায়|আপনাকে|আপনায়)\s*(একটু\s*)?দেখ/i;
const WANT = /(চাই|ইচ্ছা|ইচ্ছে|দেখাও|দেখান)/i;

function wantsPhoto(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 140 || s.startsWith('/') || MINE.test(s)) return false;
  if (PHOTO.test(s) && VERB.test(s)) return true;
  if (FACE.test(s) && VERB.test(s)) return true;
  return SEE_YOU.test(s) && WANT.test(s);
}
function list(db) { if (!Array.isArray(db.botPhotos)) db.botPhotos = []; return db.botPhotos; }
function add(db, msg) {
  const sizes = msg && msg.photo;
  if (!Array.isArray(sizes) || !sizes.length) return { ok: false, reason: 'ছবি পাওয়া যায়নি' };
  const big = sizes[sizes.length - 1], l = list(db);
  if (l.some(p => p.uid === big.file_unique_id)) return { ok: false, reason: 'এই ছবি আগেই যোগ করা আছে', count: l.length };
  if (l.length >= MAX_PHOTOS) return { ok: false, reason: `সর্বোচ্চ ${MAX_PHOTOS}টি ছবি রাখা যায়`, count: l.length };
  l.push({ fileId: big.file_id, uid: big.file_unique_id, caption: String(msg.caption || '').slice(0, 300) });
  return { ok: true, count: l.length };
}
const clear = db => { const n = list(db).length; db.botPhotos = []; return n; };
const lastPick = new Map();
// একই ছবি পরপর নয়
function pick(db, chatKey, random = Math.random) {
  const l = list(db); if (!l.length) return null;
  const prev = lastPick.get(chatKey);
  const pool = l.length > 1 ? l.filter(p => p.uid !== prev) : l;
  const chosen = pool[Math.floor(random() * pool.length)];
  lastPick.delete(chatKey); lastPick.set(chatKey, chosen.uid);
  if (lastPick.size > 1000) lastPick.delete(lastPick.keys().next().value);
  return chosen;
}
module.exports = { wantsPhoto, add, clear, list, pick, MAX_PHOTOS };
