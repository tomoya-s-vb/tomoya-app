/* 中身のデータを HTML にする（書き込みや通信はしない）。
   データの形（作るのは tomoya-app の編集画面 profile/）：
   { name, kana, role, affiliation, photo（data: の画像）, footer,
     links: [{ label, url }], orgs: [{ name, sub, url }],
     pages: [{ id, title, hidden, sections: [{ id, title, type, hidden, hero, wide, text, from, limit,
       items: [{ id, when, tag, title, org, url, image, text, more }] }] }] }
   pages が上のタブになり、先頭がホーム。hero はホームの上段（名前の横）に出す印。
   type：text 文章／tags 短い言葉／cards カード／timeline 年表／table 表／list 1行1件の一覧／pick ほかのタブからの抜粋（from が元のセクションの id） */
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function safeUrl(u) { u = String(u || '').trim(); return /^(https?:\/\/|mailto:|tel:)/i.test(u) ? u : ''; }
function safeImage(s) { return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s || '') ? s : ''; }
const has = s => !!String(s || '').trim();
const linesOf = s => String(s || '').split(/\r?\n/).map(t => t.trim()).filter(Boolean);
const ext = (url, html, cls = '') => `<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${html}</a>`;
/* ページ内の移動は button にする。<a href="#…"> だと、URL の # のうしろにある鍵が消えて、読み直せなくなるため */
const go = (page, item, html, cls = '') => `<button type="button" class="${cls}" data-page="${esc(page)}"${item ? ` data-item="${esc(item)}"` : ''}>${html}</button>`;

/* 本文。「■」か「## 」で始まる行は小見出し */
function textHtml(text) {
  const out = [];
  let buf = [];
  const flush = () => { const t = buf.join('\n').replace(/^\s*\n|\s+$/g, ''); if (t) out.push(`<p>${linkifyHtml(t)}</p>`); buf = []; };
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^(?:##\s+|■\s*)(.+)$/);
    if (m) { flush(); out.push(`<h3>${esc(m[1])}</h3>`); } else buf.push(line);
  }
  flush();
  return out.join('');
}

/* 項目の題名。くわしい説明があれば個別ページへ、なければリンク先へ */
function itemTitle(it, page) {
  const url = safeUrl(it.url), t = esc(it.title || url || '無題');
  return has(it.more) ? go(page.id, it.id, t, 'title-link') : url ? ext(url, t, 'title-link') : t;
}
const moreLink = (it, page) => has(it.more) ? go(page.id, it.id, '続きを読む →', 'more') : '';

const ITEMS_HTML = {
  cards(items, page, s) {
    const anyImage = items.some(it => safeImage(it.image));
    return `<ul class="cards${s.wide ? ' wide' : ''}">${items.map(it => `<li>
      ${safeImage(it.image) ? `<img src="${it.image}" alt="">` : anyImage ? '<div class="noimage"></div>' : ''}
      <div class="card-body">${has(it.tag) ? `<span class="tag">${esc(it.tag)}</span>` : ''}<h3>${itemTitle(it, page)}</h3>
      ${has(it.org) ? `<div class="org">${esc(it.org)}</div>` : ''}<div class="summary">${textHtml(it.text)}</div>
      ${has(it.when) ? `<div class="when">${esc(it.when)}</div>` : ''}${moreLink(it, page)}</div></li>`).join('')}</ul>`;
  },
  timeline(items, page) {
    return `<ul class="timeline">${items.map(it => `<li><div class="line-head"><h3>${itemTitle(it, page)}</h3>${has(it.when) ? `<span class="when">${esc(it.when)}</span>` : ''}</div>
      ${has(it.org) ? `<div class="org">${esc(it.org)}</div>` : ''}${textHtml(it.text)}${moreLink(it, page)}</li>`).join('')}</ul>`;
  },
  table(items, page) {
    return `<table><tbody>${items.map(it => `<tr><td class="when">${esc(it.when)}</td><td>${itemTitle(it, page)}${has(it.text) ? textHtml(it.text) : ''}</td><td class="org">${esc(it.org)}</td></tr>`).join('')}</tbody></table>`;
  },
  mini(items, page) {
    return `<ul class="mini">${items.map(it => `<li><h3>${itemTitle(it, page)}</h3>${has(it.when) ? `<div class="when">${esc(it.when)}</div>` : ''}${has(it.org) ? `<div>${esc(it.org)}</div>` : ''}</li>`).join('')}</ul>`;
  },
};

/* 出せるもの（非表示でなく、中身があるもの）だけにする */
function visiblePages(d) {
  const pages = (d.pages || []).filter(p => !p.hidden);
  const find = id => { for (const p of pages) for (const s of p.sections || []) if (id && s.id === id && s.type !== 'pick' && !s.hidden) return { page: p, sec: s }; return null; };
  return pages.map((p, n) => ({
    ...p, home: n === 0,
    sections: (p.sections || []).filter(s => !s.hidden).map(s => s.type === 'pick' ? { ...s, src: find(s.from) } : s)
      .filter(s => s.type === 'pick' ? s.src && (s.src.sec.items || []).length : ITEMS_HTML[s.type] ? (s.items || []).length : has(s.text)),
  })).filter(p => p.home || p.sections.length);
}

function sectionHtml(s, page) {
  const hero = page.home && s.hero;
  let body, title = s.title, all = '';
  if (s.type === 'pick') {
    const { page: from, sec } = s.src, max = parseInt(s.limit, 10) || 3;
    title = title || sec.title;
    body = (hero && sec.type === 'timeline' ? ITEMS_HTML.mini : ITEMS_HTML[sec.type])(sec.items.slice(0, max), from, sec);
    if (from.id !== page.id && !hero) all = go(from.id, '', 'すべて表示', 'all');
  } else if (ITEMS_HTML[s.type]) body = (hero && s.type === 'timeline' ? ITEMS_HTML.mini : ITEMS_HTML[s.type])(s.items, page, s);
  else if (s.type === 'tags') body = `<ul class="tags">${linesOf(s.text).map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
  else if (s.type === 'list') body = `<ol class="works">${linesOf(s.text).map(t => `<li>${linkifyHtml(t)}</li>`).join('')}</ol>`;
  else body = `<div class="text">${textHtml(s.text)}</div>`;
  const lead = s.type !== 'pick' && ITEMS_HTML[s.type] && has(s.text) ? `<div class="lead">${textHtml(s.text)}</div>` : '';
  return `<section class="sec-${s.type}">${has(title) ? `<h2>${esc(title)}</h2>` : ''}${lead}${body}${all}</section>`;
}

function whoHtml(d) {
  const links = (d.links || []).filter(l => safeUrl(l.url)), orgs = (d.orgs || []).filter(o => has(o.name));
  return `<div class="who">
    ${safeImage(d.photo) ? `<img class="photo" src="${d.photo}" alt="">` : ''}
    ${has(d.kana) ? `<div class="kana">${esc(d.kana)}</div>` : ''}<h1>${esc(d.name)}</h1>
    ${has(d.role) ? `<div class="role">${esc(d.role)}</div>` : ''}
    ${linesOf(d.affiliation).map(t => `<div class="aff">${esc(t)}</div>`).join('')}
    ${links.length ? `<ul class="sns">${links.map(l => { const n = esc(l.label || l.url); return `<li>${ext(safeUrl(l.url), `${snsIcon(safeUrl(l.url))}<span>${n}</span>`)}</li>`; }).join('')}</ul>` : ''}
    ${orgs.length ? `<ul class="orgs">${orgs.map(o => { const b = `<b>${esc(o.name)}</b>${has(o.sub) ? `<small>${esc(o.sub)}</small>` : ''}`; return `<li>${safeUrl(o.url) ? ext(safeUrl(o.url), b) : `<div>${b}</div>`}</li>`; }).join('')}</ul>` : ''}</div>`;
}

function itemPageHtml(it, page) {
  const url = safeUrl(it.url);
  return `<article>${go(page.id, '', `← ${esc(page.title)}`, 'back')}
    ${has(it.tag) ? `<div><span class="tag">${esc(it.tag)}</span></div>` : ''}<h1>${esc(it.title || '無題')}</h1>
    ${has(it.org) ? `<div class="org">${esc(it.org)}</div>` : ''}${has(it.when) ? `<div class="when">${esc(it.when)}</div>` : ''}
    ${safeImage(it.image) ? `<img src="${it.image}" alt="">` : ''}
    <div class="text">${textHtml(it.text)}${textHtml(it.more)}</div>${url ? ext(url, 'リンクを開く ↗', 'all') : ''}</article>`;
}

/* 1画面分。{ html, title } を返す */
function renderSite(d, pageId, itemId) {
  const pages = visiblePages(d);
  const page = pages.find(p => p.id === pageId) || pages[0];
  const item = page && itemId && page.sections.flatMap(s => s.src ? [] : s.items || []).find(it => it.id === itemId);
  const home = !page || page.home, secs = page ? page.sections : [];
  const main = item ? itemPageHtml(item, page)
    : home ? `<div class="hero"><div class="hero-in">${whoHtml(d)}<div class="hero-main">${secs.filter(s => s.hero).map(s => sectionHtml(s, page)).join('')}</div></div></div>${secs.filter(s => !s.hero).map(s => sectionHtml(s, page)).join('')}`
    : secs.map(s => sectionHtml(s, page)).join('');
  return {
    title: [item ? item.title : home ? '' : page.title, d.name].filter(has).join('｜') || 'Profile',
    html: `<header><div class="head-in">${go(pages[0] ? pages[0].id : '', '', esc(d.name || 'Profile'), 'brand')}
      ${pages.length > 1 ? `<button type="button" class="menu" aria-expanded="false">メニュー</button>
      <nav aria-label="ページの切り替え">${pages.map(p => `<button type="button" data-page="${esc(p.id)}"${p === page ? ' aria-current="page"' : ''}>${esc(p.title || '無題')}</button>`).join('')}</nav>` : ''}</div></header>
      <main${home || item ? '' : ' class="sub"'}>${main}</main>${has(d.footer) ? `<footer>${textHtml(d.footer)}</footer>` : ''}`,
  };
}
