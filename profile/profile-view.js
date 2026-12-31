/* 自己紹介ページの中身を HTML にする。見る人のページ（index.html）と、編集画面のプレビュー（edit.html）の両方で使う。
   app.js と board/linkify.js のあとに読み込む。
   中身の形：{ name, roman, headline, photo（data: の画像）, lead, links: [{ label, url }],
     sections: [{ title, type, hidden, text, limit, items: [{ when, tag, title, url, text, more }] }] }
   type は 'text'（文章）・'items'（一覧）・'tags'（短い言葉を並べる。text に1行1つ）。
   limit は一覧で最初に出す件数（空なら全部）。more は「続きを読む」で開く詳しい説明。 */
function safeUrl(u) {
  u = String(u || '').trim();
  return /^(https?:\/\/|mailto:|tel:)/i.test(u) ? u : '';
}
function profileLink(url, label, cls) {
  return `<a${cls ? ` class="${cls}"` : ''} href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
}
/* 本文。「## 」か「■」で始まる行は小見出しにする */
function profileText(text) {
  const out = [];
  let buf = [];
  const flush = () => {
    const t = buf.join('\n').replace(/^\s*\n|\s+$/g, '');
    if (t) out.push(`<p>${linkifyHtml(t)}</p>`);
    buf = [];
  };
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^(?:##\s+|■\s*)(.+)$/);
    if (m) { flush(); out.push(`<h3>${esc(m[1])}</h3>`); } else buf.push(line);
  }
  flush();
  return out.join('');
}
function profileItem(it, hide) {
  const url = safeUrl(it.url), title = it.title || url;
  return `<li${hide ? ' hidden' : ''}><div class="pf-when"><span>${esc(it.when)}</span>${it.tag ? `<span class="pf-tag">${esc(it.tag)}</span>` : ''}</div><div class="pf-item">
    ${title ? `<div class="pf-item-title">${url ? profileLink(url, title) : esc(title)}</div>` : ''}${profileText(it.text)}
    ${(it.more || '').trim() ? `<details class="pf-more"><summary>続きを読む</summary>${profileText(it.more)}</details>` : ''}</div></li>`;
}
function profileSection(s) {
  if (s.type === 'tags') return `<ul class="pf-tags">${s.text.split('\n').filter(t => t.trim()).map(t => `<li>${esc(t.trim())}</li>`).join('')}</ul>`;
  if (s.type !== 'items') return profileText(s.text);
  const max = parseInt(s.limit, 10) > 0 ? parseInt(s.limit, 10) : Infinity;
  return `<ul class="pf-list">${s.items.map((it, i) => profileItem(it, i >= max)).join('')}</ul>
    ${s.items.length > max ? `<button type="button" class="pf-all">すべて表示（${s.items.length}件）</button>` : ''}`;
}
function renderProfile(d) {
  const links = (d.links || []).filter(l => safeUrl(l.url));
  const sections = (d.sections || []).filter(s => !s.hidden && (s.type === 'items' ? (s.items || []).length : (s.text || '').trim()));
  const photo = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(d.photo || '') ? d.photo : '';
  // 目次は <a href="#…"> にしない（URL の # のうしろに鍵が入っていて、書き換えると読み直せなくなるため）
  return `<div class="pf">
    <aside class="pf-side">
      ${photo ? `<img class="pf-photo" src="${photo}" alt="">` : ''}
      <div class="pf-who"><h1>${esc(d.name)}</h1>
      ${d.roman ? `<div class="pf-roman">${esc(d.roman)}</div>` : ''}
      ${d.headline ? `<div class="pf-headline">${esc(d.headline)}</div>` : ''}</div>
      ${links.length ? `<div class="pf-links">${links.map(l => profileLink(safeUrl(l.url), l.label || l.url)).join('')}</div>` : ''}
      ${sections.length > 1 ? `<nav class="pf-toc" aria-label="目次">${sections.map((s, i) => `<button type="button" data-pf-go="${i}">${esc(s.title || '無題')}</button>`).join('')}</nav>` : ''}
    </aside>
    <main class="pf-main">
      ${(d.lead || '').trim() ? `<section class="pf-lead">${profileText(d.lead)}</section>` : ''}
      ${sections.map((s, i) => `<section data-pf-sec="${i}"><h2>${esc(s.title || '無題')}</h2>${profileSection(s)}</section>`).join('')}
    </main></div>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-pf-go]');
  if (b) b.closest('.pf').querySelector(`[data-pf-sec="${b.dataset.pfGo}"]`).scrollIntoView({ behavior: 'smooth' });
  const all = e.target.closest('.pf-all');
  if (all) { all.previousElementSibling.querySelectorAll('[hidden]').forEach(li => { li.hidden = false; }); all.remove(); }
});
