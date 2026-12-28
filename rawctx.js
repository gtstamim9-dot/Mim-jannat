'use strict';
// v3.0 — অনুবাদ-স্তরের জন্য ছোট কনটেক্সট: raw(fn) ভেতরে পাঠানো কোনো লেখা অনুবাদ হয় না
// (ইউজারের নিজের লেখা: Custom Reply, ওয়েলকাম, ব্রডকাস্ট, AI-র উত্তর ইত্যাদি হুবহু যায়)।
const { AsyncLocalStorage } = require('async_hooks');
const als = new AsyncLocalStorage();
const raw = fn => als.run({ ...(als.getStore() || {}), raw: true }, fn);
module.exports = { als, raw };
