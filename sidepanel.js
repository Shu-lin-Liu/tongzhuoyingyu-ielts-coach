import { getTests, getSettings, saveSettings, getWords } from "./lib/store.js";
import { CAUSES, NOT_REAL, chartData, wrongItems, isDue } from "./lib/logic.js";
import { buildSystemPrompt } from "./prompt.js";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let skill = "listening";
let pick = null; // { by: "cause" | "qtype", value }

// ---------- 标签 ----------
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
function showTab(name) {
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  document.querySelectorAll(".pane").forEach(p => p.classList.toggle("active", p.id === name));
  if (name === "charts") renderCharts();
}

// ---------- 图表 ----------
document.querySelectorAll("#skillSeg button").forEach(b => b.addEventListener("click", () => {
  skill = b.dataset.skill;
  pick = null;
  document.querySelectorAll("#skillSeg button").forEach(x => x.classList.toggle("on", x === b));
  renderCharts();
}));

function bars(rows, { by, label, value, max, sub }) {
  return `<div class="bars" role="list">${rows.map(r => {
    const v = value(r);
    const on = pick && pick.by === by && pick.value === r.key;
    return `<button class="barRow ${on ? "on" : ""}" role="listitem" data-by="${by}" data-key="${esc(r.key)}" data-tip="${esc(sub(r))}">
      <span class="bl">${esc(label(r))}</span>
      <span class="bt"><span class="bf" style="width:${max ? Math.max(2, (v / max) * 100) : 0}%"></span></span>
      <span class="bv">${esc(sub(r))}</span>
    </button>`;
  }).join("")}</div>`;
}

async function renderCharts() {
  const tests = Object.values(await getTests());
  const d = chartData(tests, skill);
  const kind = skill === "reading" ? "阅读" : "听力";
  if (!d.tests) {
    $("#chartBody").innerHTML = `<p class="hint">还没有已确认的${kind}记录。在同桌英语打开${kind}报告页，点卡片上的「确认写入错题本」。</p>`;
  } else {
    const typeRows = d.byType.filter(t => t.total).map(t => ({ ...t, key: t.name }));
    const causeRows = d.byCause.map(c => ({ ...c, key: c.code }));
    const maxRate = Math.max(...typeRows.map(t => t.rate), 1);
    const maxCause = Math.max(...causeRows.map(c => c.wrong), 1);
    const top = causeRows.slice(0, 2);
    const worstType = typeRows[0];
    $("#chartBody").innerHTML = `
      <div class="concl">${kind} ${d.tests} 套 · 真实错题 ${d.realAll} 题<br>
        ${top.length ? `错因最多：${top.map(c => `${esc(c.name)}（${c.wrong} 题，${c.share}%）`).join(" + ")}` : ""}
        ${worstType ? `<br>错误率最高的题型：${esc(worstType.name)}（${worstType.wrong}/${worstType.total}，${worstType.rate}%）` : ""}</div>
      <div class="step">
        <div class="stepTitle">2. 按题型：错误率</div>
        ${bars(typeRows, { by: "qtype", label: r => r.name, value: r => r.rate, max: maxRate, sub: r => `${r.wrong}/${r.total} · ${r.rate}%` })}
      </div>
      <div class="step">
        <div class="stepTitle">3. 按错因：错题数（点一个看具体错题）</div>
        ${bars(causeRows, { by: "cause", label: r => r.name, value: r => r.wrong, max: maxCause, sub: r => `${r.wrong} 题 · ${r.share}%` })}
        <select id="causePick">
          <option value="">选择错误类型…</option>
          ${causeRows.map(c => `<option value="${c.code}" ${pick?.by === "cause" && pick.value === c.code ? "selected" : ""}>${esc(c.name)}（${c.wrong}）</option>`).join("")}
        </select>
      </div>
      <div id="detail"></div>`;
    $("#chartBody").querySelectorAll(".barRow").forEach(b => b.addEventListener("click", () => {
      pick = { by: b.dataset.by, value: b.dataset.key };
      renderCharts();
    }));
    $("#causePick").addEventListener("change", e => {
      pick = e.target.value ? { by: "cause", value: e.target.value } : null;
      renderCharts();
    });
    renderDetail(tests);
  }
  renderRecords(tests);
  const words = Object.values(await getWords());
  $("#openWordbook").textContent = `打开单词本（${words.filter(w => isDue(w)).length} 个待复习）`;
}

function renderDetail(tests) {
  if (!pick) { $("#detail").innerHTML = ""; return; }
  const filter = pick.by === "cause" ? { cause: pick.value } : { qtype: pick.value };
  const list = wrongItems(tests, skill, filter);
  const title = pick.by === "cause" ? CAUSES[pick.value] : pick.value;
  $("#detail").innerHTML = `<div class="card">
    <h3>${esc(title)} · ${list.length} 题 <button class="link" id="clearPick">清除</button></h3>
    <table><thead><tr><th>套题</th><th>题</th><th>正确</th><th>我的</th><th>${pick.by === "cause" ? "题型" : "错因"}</th></tr></thead>
    <tbody>${list.map(w => `<tr><td>${esc(w.test.replace(/ (听力|阅读)$/, ""))}</td><td>${esc(w.q)}</td><td>${esc(w.correct)}</td><td>${esc(w.mine)}</td>
      <td>${esc(pick.by === "cause" ? w.qtype : CAUSES[w.cause])}${w.note ? `<div class="hint">${esc(w.note)}</div>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  $("#clearPick").onclick = () => { pick = null; renderCharts(); };
}

function renderRecords(tests) {
  const list = tests.filter(t => t.skill === skill).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  $("#records").innerHTML = list.map(t => {
    const real = t.wrong.filter(w => !NOT_REAL.has(w.cause));
    const lenient = t.wrong.filter(w => NOT_REAL.has(w.cause));
    return `<details class="record"><summary><b>${esc(t.test)}</b> <span class="hint">${esc(t.date)} · ${t.correct}/${t.total}${t.band ? ` ≈ ${esc(t.band)}` : ""} · 真实错题 ${real.length}</span></summary>
      <table><thead><tr><th>题</th><th>题型</th><th>正确</th><th>我的</th><th>错因</th></tr></thead>
      <tbody>${real.map(w => `<tr><td>${esc(w.q)}</td><td>${esc(w.qtype)}</td><td>${esc(w.correct)}</td><td>${esc(w.mine)}</td><td>${esc(CAUSES[w.cause])}</td></tr>`).join("")}</tbody></table>
      ${lenient.length ? `<p class="hint">按原书算对、未计入：${lenient.map(w => `Q${esc(w.q)} ${esc(w.mine)}（${esc(w.note)}）`).join("；")}</p>` : ""}
      ${t.aiReport ? `<div class="report">${renderMarkdown(t.aiReport)}</div>` : ""}
      <p><a href="${esc(t.url)}" target="_blank">打开原报告</a> · <button class="link del" data-key="${esc(t.key)}">删除这条</button></p></details>`;
  }).join("") || `<p class="hint">暂无。</p>`;
  $("#records").querySelectorAll(".del").forEach(b => b.addEventListener("click", async () => {
    if (!confirm("删除这条套题记录？（单词本里的词不受影响）")) return;
    const all = await getTests();
    delete all[b.dataset.key];
    await chrome.storage.local.set({ tests: all });
    renderCharts();
  }));
}

// 悬停提示
document.addEventListener("mouseover", e => {
  const b = e.target.closest(".barRow");
  const tip = $("#tip");
  if (!b) { tip.classList.add("hidden"); return; }
  tip.textContent = `${b.querySelector(".bl").textContent}：${b.dataset.tip}`;
  const r = b.getBoundingClientRect();
  tip.style.left = `${Math.min(r.left + 10, innerWidth - 220)}px`;
  tip.style.top = `${r.top - 30 + scrollY}px`;
  tip.classList.remove("hidden");
});

$("#openWordbook").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("wordbook.html") }));

// ---------- 导出 / 导入 ----------
function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$("#exportCsv").addEventListener("click", async () => {
  const tests = Object.values(await getTests());
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [["日期", "科目", "套题", "得分", "题号", "题型", "正确答案", "我的答案", "错因", "说明"]];
  tests.forEach(t => t.wrong.forEach(w => rows.push([t.date, t.skill === "reading" ? "阅读" : "听力", t.test, `${t.correct}/${t.total}`, w.q, w.qtype, w.correct, w.mine, CAUSES[w.cause], w.note || ""])));
  download("雅思错题.csv", "﻿" + rows.map(r => r.map(q).join(",")).join("\n"), "text/csv");
});
$("#exportJson").addEventListener("click", async () => {
  const data = await chrome.storage.local.get(["tests", "words"]);
  download("雅思错题备份.json", JSON.stringify(data, null, 2), "application/json");
});
$("#importJson").addEventListener("change", async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const inc = JSON.parse(await file.text());
    const cur = await chrome.storage.local.get(["tests", "words"]);
    await chrome.storage.local.set({
      tests: { ...(inc.tests || {}), ...(cur.tests || {}) },
      words: { ...(inc.words || {}), ...(cur.words || {}) }
    });
    renderCharts();
  } catch { alert("备份文件格式不对。"); }
  e.target.value = "";
});

// ---------- 设置 ----------
async function loadSettings() {
  const s = await getSettings();
  $("#apiKey").value = s.apiKey;
  $("#model").value = s.model;
  $("#target").value = s.target;
  return s;
}
$("#saveSettings").addEventListener("click", async () => {
  await saveSettings({ apiKey: $("#apiKey").value.trim(), model: $("#model").value, target: $("#target").value });
  $("#settingsMsg").textContent = "已保存。";
});

// ---------- AI 分析（可选）----------
$("#analyzeBtn").addEventListener("click", async () => {
  const s = await loadSettings();
  if (!s.apiKey) { showTab("settings"); $("#settingsMsg").textContent = "先填 API Key，或改用 Claude 侧边栏的 /ielts-weakness-coach。"; return; }
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let key = "";
  try { const u = new URL(tab.url); key = (u.searchParams.get("sIds") || u.pathname) + "|" + (u.searchParams.get("type") || ""); } catch {}
  const tests = await getTests();
  const test = tests[key];
  if (!test) return setStatus("当前标签页不是已确认写入的报告页。先在报告页点「确认写入错题本」。", true);
  setStatus('<span class="spinner"></span>分析中…');
  try {
    const cum = chartData(Object.values(tests), test.skill);
    const payload = {
      本套: { 套题: test.test, 得分: `${test.correct}/${test.total}`, band: test.band, 用时: test.timeUsed,
        错题: test.wrong.filter(w => !NOT_REAL.has(w.cause)).map(w => ({ 题: w.q, 题型: w.qtype, 正确: w.correct, 我的: w.mine, 错因: CAUSES[w.cause] })) },
      累计: { 套数: cum.tests, 按错因: cum.byCause.map(c => `${c.name} ${c.wrong}题 ${c.share}%`), 按题型: cum.byType.map(t => `${t.name} ${t.wrong}/${t.total}`) }
    };
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": s.apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model: s.model, max_tokens: 2000, system: buildSystemPrompt(s.target), messages: [{ role: "user", content: JSON.stringify(payload) }] })
    });
    if (!res.ok) throw new Error(res.status === 401 ? "API Key 无效。" : `请求失败（${res.status}）`);
    const data = await res.json();
    const text = data.content.filter(c => c.type === "text").map(c => c.text).join("\n");
    test.aiReport = text;
    tests[key] = test;
    await chrome.storage.local.set({ tests });
    $("#status").classList.add("hidden");
    $("#report").innerHTML = renderMarkdown(text);
  } catch (e) { setStatus(e.message, true); }
});
function setStatus(html, err) {
  $("#status").innerHTML = html;
  $("#status").classList.remove("hidden");
  $("#status").classList.toggle("error", !!err);
}

loadSettings();
renderCharts();
