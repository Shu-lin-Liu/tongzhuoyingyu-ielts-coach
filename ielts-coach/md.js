// 极简 Markdown 渲染：标题、粗体、行内代码、列表、表格、段落
function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function inline(s) {
  return escapeHtml(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
}
function renderMarkdown(md) {
  const lines = md.replace(/\r/g, "").split("\n");
  let html = "";
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) { i++; continue; }
    let m;
    if ((m = t.match(/^(#{1,4})\s+(.*)$/))) {
      const lvl = Math.min(m[1].length + 1, 5);
      html += `<h${lvl}>${inline(m[2])}</h${lvl}>`;
      i++;
    } else if (t.startsWith("|")) {
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(lines[i].trim());
        i++;
      }
      const cells = r => r.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
      const body = rows.filter(r => !/^[\s|:-]+$/.test(r));
      const [head, ...rest] = body;
      html += "<table><thead><tr>" + cells(head).map(c => `<th>${inline(c)}</th>`).join("") + "</tr></thead><tbody>";
      rest.forEach(r => { html += "<tr>" + cells(r).map(c => `<td>${inline(c)}</td>`).join("") + "</tr>"; });
      html += "</tbody></table>";
    } else if (/^([-*]|\d+\.)\s+/.test(t)) {
      const ordered = /^\d+\./.test(t);
      html += ordered ? "<ol>" : "<ul>";
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        html += `<li>${inline(lines[i].trim().replace(/^([-*]|\d+\.)\s+/, ""))}</li>`;
        i++;
      }
      html += ordered ? "</ol>" : "</ul>";
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\||[-*]\s|\d+\.\s)/.test(lines[i].trim())) {
        para.push(lines[i].trim());
        i++;
      }
      html += `<p>${inline(para.join(" "))}</p>`;
    }
  }
  return html;
}
