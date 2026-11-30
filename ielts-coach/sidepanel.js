const $ = s => document.querySelector(s);
const store = {
  get: keys => chrome.storage.local.get(keys),
  set: obj => chrome.storage.local.set(obj)
};
const NEED_FOR = { listening: { 6: 23, 6.5: 26, 7: 30, 7.5: 32, 8: 35, 8.5: 37 }, reading: { 6: 23, 6.5: 27, 7: 30, 7.5: 33, 8: 35, 8.5: 37 } };

// ---------- 标签切换 ----------
document.querySelectorAll(".tab").forEach(btn => {
  btn.addEventListener("click", () => showTab(btn.dataset.tab));
});
function showTab(name) {
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".pane").forEach(p => p.classList.toggle("active", p.id === name));
  if (name === "history") renderHistory();
}

// ---------- 设置 ----------
async function loadSettings() {
  const { apiKey = "", model = "claude-sonnet-5-5", target = "7.5" } = await store.get(["apiKey", "model", "target"]);
  $("#apiKey").value = apiKey;
  $("#model").value = model;
  $("#target").value = target;
  if (!apiKey) showTab("settings");
  return { apiKey, model, target };
}
$("#saveSettings").addEventListener("click", async () => {
  await store.set({ apiKey: $("#apiKey").value.trim(), model: $("#model").value, target: $("#target").value });
  $("#settingsMsg").textContent = "已保存。";
  setTimeout(() => showTab("analyze"), 600);
});

// ---------- 读取当前页面 ----------
async function readActivePage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url || !tab.url.includes("ielts.itongzhuo.com")) {
    throw new Error("当前标签页不是同桌英语雅思页面。请先打开某套题的结果页。");
  }
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => ({ title: document.title, url: location.href, text: document.body.innerText })
  });
  if (!/正确答案|我的答案|得分/.test(result.text)) {
    throw new Error("这个页面看起来不是结果页（没找到“正确答案 / 我的答案”）。请打开做完的报告页再试。");
  }
  return { ...result, text: result.text.slice(0, 40000) };
}

function reportKey(url) {
  try {
    const u = new URL(url);
    return (u.searchParams.get("sIds") || u.pathname) + "|" + (u.searchParams.get("type") || "");
  } catch { return url; }
}

// ---------- 调用 Claude ----------
async function callClaude({ apiKey, model, target }, page, history) {
  const historyText = history.length
    ? "历史记录（旧→新）：\n" + history.map(r =>
        `${r.date} ${r.test} ${r.correct}/${r.total} 错因：` +
        Object.entries(countCauses([r])).map(([k, v]) => `${k}×${v}`).join(" ")
      ).join("\n")
    : "没有历史记录，这是第一次分析。";
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({
      model,
      max_tokens: 6000,
      system: buildSystemPrompt(target),
      messages: [{
        role: "user",
        content: `${historyText}\n\n今天日期：${new Date().toISOString().slice(0, 10)}\n页面标题：${page.title}\n\n报告页文字：\n${page.text}`
      }]
    })
  });
  if (!res.ok) {
    let msg = `请求失败（${res.status}）`;
    try { const j = await res.json(); msg += "：" + (j.error?.message || ""); } catch {}
    if (res.status === 401) msg = "API Key 无效，请到“设置”里检查。";
    if (res.status === 429) msg = "请求太频繁或额度不足，请稍后再试。";
    throw new Error(msg);
  }
  const data = await res.json();
  const text = (data.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
  const dataMatch = text.match(/<data>([\s\S]*?)<\/data>/);
  const reportMatch = text.match(/<report>([\s\S]*?)<\/report>/);
  let parsed = {};
  if (dataMatch) {
    try { parsed = JSON.parse(dataMatch[1].trim().replace(/^```(json)?|```$/g, "")); } catch (e) { console.warn("JSON 解析失败", e); }
  }
  return { parsed, report: reportMatch ? reportMatch[1].trim() : text };
}

// ---------- 分析 ----------
$("#analyzeBtn").addEventListener("click", analyze);
async function analyze() {
  const settings = await loadSettings();
  if (!settings.apiKey) { showTab("settings"); return; }
  const btn = $("#analyzeBtn");
  btn.disabled = true;
  setStatus('<span class="spinner"></span>正在读取页面…');
  $("#report").innerHTML = "";
  $("#scoreCard").classList.add("hidden");
  try {
    const page = await readActivePage();
    setStatus('<span class="spinner"></span>Claude 正在分析，大约需要 20–60 秒…');
    const { records = [] } = await store.get("records");
    const key = reportKey(page.url);
    const history = records.filter(r => r.key !== key).slice(-5);
    const { parsed, report } = await callClaude(settings, page, history);
    const record = {
      id: Date.now(),
      key,
      url: page.url,
      date: new Date().toISOString().slice(0, 10),
      test: parsed.test || page.title,
      skill: parsed.skill || "listening",
      correct: parsed.correct ?? null,
      total: parsed.total ?? null,
      band: parsed.band || "",
      timeUsed: parsed.timeUsed || "",
      sections: parsed.sections || [],
      wrong: parsed.wrong || [],
      topCauses: parsed.topCauses || [],
      report
    };
    // 同一份报告重复分析时，用最新结果替换旧记录
    const next = records.filter(r => r.key !== key).concat(record);
    await store.set({ records: next });
    hideStatus();
    renderScore(record, settings.target);
    $("#report").innerHTML = renderMarkdown(report) +
      `<p class="hint">已记录到“错题本”：${record.wrong.length} 道错题。</p>`;
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    btn.disabled = false;
  }
}

function setStatus(html, isError = false) {
  const s = $("#status");
  s.innerHTML = html;
  s.classList.remove("hidden");
  s.classList.toggle("error", isError);
}
function hideStatus() { $("#status").classList.add("hidden"); }

function renderScore(r, target) {
  if (r.correct == null) return;
  const need = (NEED_FOR[r.skill] || {})[parseFloat(target)];
  const gap = need ? Math.max(0, need - r.correct) : null;
  const bars = r.sections.map(s => {
    const pct = s.total ? Math.round((s.correct / s.total) * 100) : 0;
    return `<div class="bar"><span>${escapeHtml(s.name)}</span><div class="track"><div class="fill ${pct < 60 ? "low" : ""}" style="width:${pct}%"></div></div><span>${s.correct}/${s.total}</span></div>`;
  }).join("");
  $("#scoreCard").innerHTML = `
    <div class="hint">${escapeHtml(r.test)}${r.timeUsed ? " · 用时 " + escapeHtml(r.timeUsed) : ""}</div>
    <div class="score"><span class="big">${r.correct}/${r.total}</span><span>≈ ${escapeHtml(String(r.band))}</span>
    ${gap != null ? `<span class="gap">${gap === 0 ? "已达 " + target : "距 " + target + " 差 " + gap + " 题"}</span>` : ""}</div>
    <div class="bars">${bars}</div>`;
  $("#scoreCard").classList.remove("hidden");
}

// ---------- 错题本 ----------
function countCauses(records) {
  const counts = {};
  records.forEach(r => (r.wrong || []).forEach(w => {
    if (w.lenient) return;
    counts[w.cause] = (counts[w.cause] || 0) + 1;
  }));
  return counts;
}

async function renderHistory() {
  const { records = [] } = await store.get("records");
  const counts = countCauses(records);
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  $("#causeStats").innerHTML = sorted.length
    ? sorted.map(([k, v]) => `<div class="stat"><span>${k} ${escapeHtml(CAUSES[k] || "")}</span><b>${v}</b></div>`).join("")
    : '<p class="hint">还没有记录。</p>';
  const box = $("#records");
  box.innerHTML = "";
  [...records].reverse().forEach(r => {
    const el = document.createElement("div");
    el.className = "record";
    const wrongRows = (r.wrong || []).map(w =>
      `<tr><td>${escapeHtml(String(w.q))}</td><td>${escapeHtml(String(w.correct))}</td><td>${escapeHtml(String(w.mine))}</td><td>${escapeHtml(w.cause || "")}${w.lenient ? "（可能判分过严）" : ""}</td></tr>`
    ).join("");
    el.innerHTML = `
      <div class="recordHead">
        <div><div>${escapeHtml(r.test)}</div><div class="meta">${r.date} · ${r.correct ?? "?"}/${r.total ?? "?"} ≈ ${escapeHtml(String(r.band))}</div></div>
        <button class="del" title="删除这条记录">删除</button>
      </div>
      <div class="recordBody">
        <table><thead><tr><th>题</th><th>正确</th><th>我的</th><th>错因</th></tr></thead><tbody>${wrongRows}</tbody></table>
        <p><a href="${encodeURI(r.url)}" target="_blank">打开原报告</a></p>
        <details><summary>当时的分析</summary><div class="report">${renderMarkdown(r.report || "")}</div></details>
      </div>`;
    el.querySelector(".recordHead").addEventListener("click", e => {
      if (e.target.classList.contains("del")) return;
      el.classList.toggle("open");
    });
    el.querySelector(".del").addEventListener("click", async () => {
      if (!confirm(`删除“${r.test}”这条记录？`)) return;
      const { records: all = [] } = await store.get("records");
      await store.set({ records: all.filter(x => x.id !== r.id) });
      renderHistory();
    });
    box.appendChild(el);
  });
}

function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("#exportCsv").addEventListener("click", async () => {
  const { records = [] } = await store.get("records");
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["日期", "套题", "得分", "题号", "正确答案", "我的答案", "错因代码", "错因", "可能判分过严", "说明"]];
  records.forEach(r => (r.wrong || []).forEach(w => rows.push([
    r.date, r.test, `${r.correct}/${r.total}`, w.q, w.correct, w.mine, w.cause, CAUSES[w.cause] || "", w.lenient ? "是" : "", w.note || ""
  ])));
  download("雅思错题.csv", "﻿" + rows.map(r => r.map(q).join(",")).join("\n"), "text/csv");
});
$("#exportJson").addEventListener("click", async () => {
  const { records = [] } = await store.get("records");
  download("雅思错题备份.json", JSON.stringify(records, null, 2), "application/json");
});
$("#importJson").addEventListener("change", async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const incoming = JSON.parse(await file.text());
    if (!Array.isArray(incoming)) throw new Error();
    const { records = [] } = await store.get("records");
    const ids = new Set(records.map(r => r.id));
    await store.set({ records: records.concat(incoming.filter(r => !ids.has(r.id))) });
    renderHistory();
  } catch { alert("备份文件格式不对。"); }
  e.target.value = "";
});

loadSettings();
