'use strict';
// Salam replies: answers an Islamic greeting with the complete, correct reply
// v3.3: always in Arabic, whatever language or spelling the greeting used.
const REPLY = 'وعليكم السلام ورحمة الله وبركاته 🌸';
// Arabic-script greeting: with or without "ال", any diacritics.
const ARABIC_SCRIPT = /(?:ال)?[سص]لا?م\s*علي?[يی]?[كک]م|^(?:ال)?سلام(?![\p{L}])/u;
const HINDI = /(?:अस्?सलाम|असलाम|अस्सलामु)|^सलाम/;
// বাংলা: ভুল বানানসহ (আসসালামু, আচ্ছালামু, আসছালামু, আসলামুআলাইকুম, ছালাম, স্লামালাইকুম ...)। "সালামি", "সালামত", "আসলাম" সালাম নয়।
const BANGLA = /(?:সালাম(?![িীত])|সালামু|ছালাম(?![িীত])|ছালামু|শালামু|সালামা(?=লাইকুম)|সালাইকুম|স্লামা?\s*লাইকুম|(?:আস|আচ)\s*লামু\s*(?:আ|ওয়া)?\s*লাই)/;
// Latin: assalamu alaikum, asalamualikum, aslamualaikum, salam, slm alkm ...
const LATIN = /(?:^|[^a-z])(?:(?:a?s+|a)?s*a*l+a+m+(?:u|o|un)?(?![a-z])|(?:a?s+)?s*a*l+a+m+(?:u|o|un)?\s*(?:wa|w)?\s*a?l+[aei]*[iy]?[aoi]?k+[uoa]?m(?![a-z])|a?sl+m+\s*(?:wa)?a?l?a*i?k+u?m(?![a-z]))/;
// Messages that are already a reply to a salam (never answer those again).
const ANSWERED = /(ওয়ালাইকুম|ওয়া আলাইকুম|আলাইকুম[ুো]?স?\s*সালাম|walaikum|wa ?alaikum|wa ?alaykum|waalaikum|ala?[iy]?kum\s*(?:us|as|al)?\s*sala+m|وعليكم|وعلیکم|عليكم\s*السلام|علیکم\s*السلام|वालेकुम|(?:व|वा)\s*अलैकुम)/i;

function clean(text) {
  return String(text || '').normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // Arabic diacritics and tatweel
    .replace(/\u0671/g, '\u0627')                // alef wasla -> alef
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
}
function isSalam(t) {
  if (ARABIC_SCRIPT.test(t) || BANGLA.test(t) || HINDI.test(t)) return true;
  return LATIN.test(t.toLowerCase().replace(/[’'`ʿʻ-]/g, '').replace(/\s+/g, ' '));
}
// যে ভাষা বা বানানেই সালাম দিক, উত্তর আরবিতে (ইমোজিসহ)।
function salamReply(text) {
  const t = clean(text).normalize('NFC');
  if (!t || t.split(/\s+/).length > 12 || ANSWERED.test(t)) return null;
  return isSalam(t) ? REPLY : null;
}
module.exports = { salamReply, REPLY };
