'use strict';
// Salam replies: answers an Islamic greeting with the complete, correct reply
// (“Wa alaikumus salam wa rahmatullahi wa barakatuh”) in the SAME language/script it was written in.
// allowedLangs: array of language codes enabled in the group (empty/undefined = every language).
const REPLY = {
  ar: 'وعليكم السلام ورحمة الله وبركاته 🌸',
  ur: 'وعلیکم السلام ورحمۃ اللہ وبرکاتہ 🌸',
  bn: 'ওয়া আলাইকুমুস সালাম ওয়া রাহমাতুল্লাহি ওয়া বারাকাতুহ 🌸',
  hi: 'व अलैकुमुस्सलाम व रहमतुल्लाहि व बरकातुहू 🌸',
  en: 'Wa alaikumus salam wa rahmatullahi wa barakatuh 🌸'
};
// Arabic-script greeting: with or without "ال", any diacritics. Persian/Urdu letters (ی ک) => Urdu, Arabic letters (ي ك) => Arabic.
const ARABIC_SCRIPT = /(?:ال)?سلام\s*علي?[يی][كک]م/;
const HINDI_FULL = /(?:अस्?सलाम|असलाम|सलाम)\s*(?:ु|ो|ए|ओ)?\s*(?:अलैकुम|अलेकुम|आलैकुम|अलयकुम|अलइकुम)/;
const HINDI_BARE = /^(?:अस्?सलाम[ुा]?|सलाम)$/;
// Latin script: assalamu alaikum, as-salamu alaykum, assalamualaikum, assalam o alaikum, salamualaikum, salam, salaam ...
const LATIN_FULL = /(?:^|[^a-z])(?:a?s+a?|a)?s?a*l+a+m+(?:u|o|un)?\s*(?:wa|w)?\s*a?l+[aei]*[iy]?[ao]?k+[uoa]?m(?![a-z])/;
const LATIN_BARE = /(?:^|[^a-z])(?:a?s+a?)?sa+la+m+(?![a-z])/;
// Messages that are already a reply to a salam (never answer those again).
const ANSWERED = /(ওয়ালাইকুম|ওয়া আলাইকুম|আলাইকুম[ুো]?স?\s*সালাম|walaikum|wa ?alaikum|wa ?alaykum|waalaikum|ala?[iy]?kum\s*(?:us|as|al)?\s*sala+m|وعليكم|وعلیکم|عليكم\s*السلام|علیکم\s*السلام|वालेकुम|(?:व|वा)\s*अलैकुम)/i;

function clean(text) {
  return String(text || '').normalize('NFKC')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // Arabic diacritics and tatweel
    .replace(/\u0671/g, '\u0627')                // alef wasla -> alef
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
}
function detect(t) {
  if (ARABIC_SCRIPT.test(t)) return /[یک]/.test(t) ? 'ur' : 'ar';
  if (/সালাম/.test(t)) return 'bn';
  if (HINDI_FULL.test(t) || HINDI_BARE.test(t)) return 'hi';
  const low = t.toLowerCase().replace(/[’'`ʿʻ-]/g, '').replace(/\s+/g, ' ');
  if (LATIN_FULL.test(low) || LATIN_BARE.test(low)) return 'en';
  return null;
}
function salamReply(text, allowedLangs) {
  const t = clean(text);
  if (!t || t.split(/\s+/).length > 6 || ANSWERED.test(t)) return null;
  const lang = detect(t);
  if (!lang) return null;
  const allow = Array.isArray(allowedLangs) && allowedLangs.length ? allowedLangs : null;
  if (allow && !allow.includes(lang)) return null;
  return REPLY[lang];
}
module.exports = { salamReply };
