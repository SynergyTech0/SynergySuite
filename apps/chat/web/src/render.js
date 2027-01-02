const esc = s => s.replace(/\u0000/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text, users) {
  const kept = [];
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
  const link = (url, label) => `${keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">`)}${label}${keep('</a>')}`;
  let h = text;
  h = h.replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`));
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)\u0000]+)\)/g, (_, label, url) => link(url, /https?:\/\//.test(label) ? keep(label) : label));
  h = h.replace(/https?:\/\/[^\s<\u0000]+/g, url => link(url, keep(url)));
  h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  h = h.replace(/(^|\s)_([^_]+)_(?=\s|$)/g, '$1<em>$2</em>');
  for (const u of users) {
    const tag = '@' + esc(u.name);
    if (h.includes(tag)) h = h.split(tag).join(keep(`<span class="mention">${tag}</span>`));
  }
  h = h.replace(/@(channel|here|everyone)\b/g, '<span class="mention">@$1</span>');
  for (let i = 0; i < 4 && h.includes('\u0000'); i++) h = h.replace(/\u0000(\d+)\u0000/g, (_, n) => kept[n] ?? '');
  return h;
}

export function renderBody(body, users, { page = false } = {}) {
  const escaped = esc(body);
  // Pull out fenced code blocks first so inline rules never touch them.
  const blocks = [];
  let work = escaped.replace(/```\n?([\s\S]*?)```/g, (_, code) => {
    blocks.push(code.replace(/\n$/, ''));
    return ` BLOCK${blocks.length - 1} `;
  });

  const lines = work.split('\n');
  const out = [];
  let listType = null; // 'ul' | 'ol'
  const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null; } };
  const cells = (line, tag) => `<tr>${line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => `<${tag}>${inline(c.trim().replace(/\\\|/g, '|'), users)}</${tag}>`).join('')}</tr>`;
  const isRow = line => /^\s*\|.*\|\s*$/.test(line);
  const isRule = line => /^\s*\|[\s:|-]+\|\s*$/.test(line);

  for (const [i, line] of lines.entries()) {
    const block = /^ BLOCK(\d+) $/.exec(line);
    if (block) {
      closeList();
      out.push(`<pre class="codeblock"><code>${blocks[Number(block[1])]}</code></pre>`);
      continue;
    }
    if (page) {
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      const task = /^\s*[-*]\s+\[([ xX])\]\s*(.*)$/.exec(line);
      if (heading || task || isRow(line) || /^\s*-{3,}\s*$/.test(line)) closeList();
      if (heading) { const h = `h${Math.min(heading[1].length + 1, 6)}`; out.push(`<${h}>${inline(heading[2], users)}</${h}>`); continue; }
      if (task) { out.push(`<p class="page-task">${task[1] === ' ' ? '☐' : '☑'} ${inline(task[2], users)}</p>`); continue; }
      if (/^\s*-{3,}\s*$/.test(line)) { out.push('<hr/>'); continue; }
      if (isRow(line)) {
        if (isRule(line)) continue;
        if (!isRow(lines[i - 1] ?? '')) out.push('<table>');
        out.push(cells(line, isRule(lines[i + 1] ?? '') ? 'th' : 'td'));
        if (!isRow(lines[i + 1] ?? '') || (isRule(lines[i + 1]) && !isRow(lines[i + 2] ?? ''))) out.push('</table>');
        continue;
      }
    }
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+\.\s+(.*)$/.exec(line);
    const quote = /^\s*&gt;\s?(.*)$/.exec(line);
    if (bullet) {
      if (listType !== 'ul') { closeList(); out.push('<ul>'); listType = 'ul'; }
      out.push(`<li>${inline(bullet[1], users)}</li>`);
    } else if (numbered) {
      if (listType !== 'ol') { closeList(); out.push('<ol>'); listType = 'ol'; }
      out.push(`<li>${inline(numbered[1], users)}</li>`);
    } else if (quote) {
      closeList();
      out.push(`<blockquote>${inline(quote[1], users)}</blockquote>`);
    } else if (line.trim() === '') {
      closeList();
      out.push('');
    } else {
      closeList();
      out.push(inline(line, users) + '<br/>');
    }
  }
  closeList();
  let html = out.join('\n');
  // trim a trailing <br/>
  html = html.replace(/(<br\/>)\n?$/, '');
  return html;
}
