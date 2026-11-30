// 浏览器存储 + 词典查询
import { classify, misspelledWords, summarize, conclusion, today, isDue, detectQTypes, qtypeFallback } from "./logic.js";

const get = keys => chrome.storage.local.get(keys);
const set = obj => chrome.storage.local.set(obj);

export async function getSettings() {
  const { settings = {} } = await get("settings");
  return { target: "7.5", model: "claude-sonnet-5-5", apiKey: "", ...settings };
}
export async function saveSettings(s) {
  await set({ settings: { ...(await getSettings()), ...s } });
}

export async function getTests() {
  const { tests = {} } = await get("tests");
  return tests;
}
export async function getWords() {
  const { words = {} } = await get("words");
  return words;
}
export async function putWords(words) {
  await set({ words });
}

// 把页面读到的报告整理成一条记录（还没写入）
// opts.skill：用户确认的科目；opts.lenient：{题号: true=按原书算对不计入, false=算错}
export function buildTest(report, opts = {}, old) {
  const skill = opts.skill || report.skill;
  const qtypes = detectQTypes(report.pageText || "");
  const items = report.items.map(i => ({ ...i, qtype: qtypes[+i.q] || qtypeFallback(i.correct) }));
  const wrong = items.filter(i => !i.ok).map(i => {
    const r = classify(i.correct, i.mine);
    let cause = r.cause, note = r.note || "";
    const choice = opts.lenient?.[i.q];
    if (choice === true && cause !== "LN") { cause = "LN"; note = note || "已确认按原书算对"; }
    if (choice === false && cause === "LN") { cause = "IN"; note = `${note}（已确认算错）`; }
    if (choice === false && cause === "UK") { cause = "MS"; }
    return { q: i.q, qtype: i.qtype, correct: i.correct, mine: i.mine, cause, note, pairs: r.pairs || [] };
  });
  const kind = skill === "reading" ? "阅读" : "听力";
  return {
    key: report.key, url: report.url, skill,
    test: `${report.name} ${kind}`,
    timeUsed: report.timeUsed, band: report.band, correct: report.correct, total: report.total,
    items, wrong,
    date: old?.date || today(),
    confirmedAt: today(),
    aiReport: old?.aiReport || ""
  };
}

export async function previewReport(report) {
  const tests = await getTests();
  const saved = tests[report.key];
  const test = buildTest(report, {}, saved);
  return { test, saved: saved || null, target: (await getSettings()).target };
}

// 确认后写入：累计统计、拼写错词进单词本
export async function saveReport(report, opts = {}) {
  const tests = await getTests();
  const test = buildTest(report, opts, tests[report.key]);
  tests[report.key] = test;
  await set({ tests });
  return summaryFor(test, tests, await addSpellingWords(test));
}

export async function summaryFor(test, tests, added = 0) {
  tests = tests || await getTests();
  const settings = await getSettings();
  const same = Object.values(tests).filter(t => t.skill === test.skill);
  const sum = summarize(test, same, settings.target);
  const words = await getWords();
  const due = Object.values(words).filter(w => isDue(w)).length;
  return { test, sum, conclusion: conclusion(sum), added, due, wordCount: Object.keys(words).length, target: settings.target };
}

async function addSpellingWords(test) {
  const words = await getWords();
  let added = 0;
  // 重新确认时科目改了：同一套题来的拼写错词跟着改类型
  const type = test.skill === "listening" ? "listen" : "read";
  for (const w of Object.values(words)) {
    if (w.sources?.some(s => s.key === test.key) && w.sources.every(s => !s.key || s.key === test.key)) w.type = type;
  }
  for (const w of test.wrong) {
    if (w.cause !== "SP") continue;
    for (const [right, typed] of misspelledWords(w.pairs)) {
      const entry = words[right] || {
        word: right, type: test.skill === "listening" ? "listen" : "read",
        addedAt: today(), due: today(), box: 0, sources: []
      };
      if (!entry.sources.some(s => s.key === test.key && s.q === w.q)) {
        entry.sources.push({ key: test.key, test: test.test, q: w.q, typed });
        if (!words[right]) added++;
        words[right] = entry;
      }
    }
  }
  await putWords(words);
  enrichMissing(words).catch(() => {});
  return added;
}

// 手动加词（双击 / 右键）
export async function addWord({ word, sentence = "", source = "" }) {
  const w = String(word || "").toLowerCase().replace(/[^a-z'-]/g, "");
  if (!w || w.length < 2) return { ok: false, msg: "不是有效的英文单词" };
  const words = await getWords();
  const existed = !!words[w];
  const entry = words[w] || { word: w, type: "read", addedAt: today(), due: today(), box: 0, sources: [] };
  if (sentence && !entry.sentence) entry.sentence = sentence.trim().slice(0, 300);
  if (source) entry.sources.push({ source, date: today() });
  if (!entry.defs) {
    try { Object.assign(entry, await lookup(w)); } catch {}
  }
  words[w] = entry;
  await putWords(words);
  return { ok: true, existed, entry };
}

// 免费词典：dictionaryapi.dev（英英释义、例句、发音）
export async function lookup(word) {
  const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
  if (!res.ok) return { defs: [], audio: "" };
  const data = await res.json();
  const defs = [];
  let example = "", audio = "", phonetic = "";
  for (const entry of data) {
    phonetic = phonetic || entry.phonetic || "";
    for (const p of entry.phonetics || []) {
      if (p.audio && (!audio || /uk\.mp3$/.test(p.audio))) audio = p.audio;
    }
    for (const m of entry.meanings || []) {
      for (const d of (m.definitions || []).slice(0, 2)) {
        if (defs.length < 4) defs.push({ pos: m.partOfSpeech, en: d.definition });
        if (!example && d.example) example = d.example;
      }
    }
  }
  return { defs, example, audio, phonetic };
}

async function enrichMissing(words) {
  let changed = false;
  for (const w of Object.values(words)) {
    if (!w.defs) {
      try { Object.assign(w, await lookup(w.word)); changed = true; } catch {}
    }
  }
  if (changed) {
    const latest = await getWords();
    for (const [k, v] of Object.entries(words)) if (latest[k] && !latest[k].defs) latest[k] = { ...latest[k], ...v };
    await putWords(latest);
  }
}
