/* 自己紹介サイトの入力ツール。サイト本体（表示する側）は別のリポジトリにあり、ここは中身を書くだけ。
   「保存」を押すと、そのままサイトに出る。保存前の書きかけは端末に控え、次に開いたときに戻す。
   データの形は、サイト側の view.js の先頭に書いてある。形を変えるときは両方を直す。 */
const SITE_URL = 'https://tomoya-s-vb.github.io/profile/';   // サイト本体の場所。QR にも入る
const sb = createSb();
const DRAFT_KEY = 'profileDraft';
const $ = id => document.getElementById(id);
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), b => b.toString(16).padStart(2, '0')).join('');
const okUrl = u => /^(https?:\/\/|mailto:|tel:)/i.test(String(u || '').trim());
let uid = null, doc = null, savedAt = null, dirty = false, saving = false, edits = 0;
let keys = [], tab = 'base';   // tab：'base'（基本情報）か、ページの id
const opened = new Set();   // 開いている枠（並べ替えても保つため、番号ではなく中身そのもので覚える）

const newSection = (title, type, more) => ({ id: newId(), title, type, hidden: false, hero: false, wide: false, text: '', from: '', limit: '', items: [], ...more });
const newItem = () => ({ id: newId(), when: '', tag: '', title: '', org: '', url: '', image: '', text: '', more: '' });
const newPage = (title, sections) => ({ id: newId(), title, hidden: false, sections });
/* 最初の骨組み。中身のないタブとセクションはサイトに出ない */
function emptyDoc() {
  const news = newSection('お知らせ', 'cards'), career = newSection('経歴', 'timeline'), school = newSection('学歴', 'timeline');
  const themes = newSection('活動テーマ', 'cards', { wide: true }), now = newSection('進行中のプロジェクト', 'cards'), articles = newSection('主な記事', 'cards', { wide: true });
  const pick = (s, limit, more) => newSection(s.title, 'pick', { from: s.id, limit, ...more });
  return { name: '', kana: '', role: '', affiliation: '', photo: '', footer: '', links: [], orgs: [], pages: [
    newPage('ホーム', [newSection('プロフィール', 'text', { hero: true }), pick(school, '3', { hero: true }), newSection('興味・関心', 'tags', { hero: true }),
      newSection('活動について', 'text'), pick(news, '3'), pick(themes, '2'), pick(now, '3'), pick(articles, '4')]),
    newPage('お知らせ', [news]),
    newPage('経歴詳細', [career, school, newSection('受賞歴', 'table')]),
    newPage('活動テーマ', [themes]),
    newPage('プロジェクト', [now, newSection('終了したプロジェクト', 'cards')]),
    newPage('主な記事', [articles]),
    newPage('実績一覧', [newSection('実績', 'list')]),
  ] };
}

/* ---- 編集の画面。入力欄の data-f は doc の中の場所（例：pages.0.title） ---- */
const TYPES = { text: '文章', tags: '短い言葉', cards: 'カード', timeline: '年表', table: '表', list: '1行1件の一覧', pick: 'ほかのタブから抜粋' };
const HAS_ITEMS = ['cards', 'timeline', 'table'];
const at = path => path.split('.').reduce((o, k) => o[k], doc);
const field = (path, label, { area, cls = '', ph = '', type = 'text' } = {}) => `<label class="${cls}">${label}${area
  ? `<textarea data-f="${path}" placeholder="${ph}">${esc(at(path))}</textarea>`
  : `<input type="${type}" data-f="${path}" value="${esc(at(path))}" placeholder="${ph}"${type === 'url' ? ' autocapitalize="off"' : ''}>`}</label>`;
const check = (path, label) => `<label class="check"><input type="checkbox" data-f="${path}"${at(path) ? ' checked' : ''}>${label}</label>`;
const select = (path, label, options) => `<label class="short">${label}<select data-f="${path}">${options.map(([v, t]) => `<option value="${esc(v)}"${at(path) === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const tools = (list, i, name) => `<div class="tools">
  <button type="button" data-act="up" data-list="${list}" data-i="${i}"${i ? '' : ' disabled'} aria-label="${name}を上へ">↑ 上へ</button>
  <button type="button" data-act="down" data-list="${list}" data-i="${i}"${i < at(list).length - 1 ? '' : ' disabled'} aria-label="${name}を下へ">↓ 下へ</button>
  <button type="button" class="del" data-act="del" data-list="${list}" data-i="${i}">${name}を削除</button></div>`;
const addBtn = (list, label) => `<button type="button" class="sub" data-act="add" data-list="${list}">＋ ${label}</button>`;
const imageField = (path, label) => `<div class="photo">${at(path) ? `<img src="${esc(at(path))}" alt="いまの画像"${path === 'photo' ? ' class="round"' : ''}>` : ''}
  <label class="file">${label}を${at(path) ? '変える' : '選ぶ'}<input type="file" data-image="${path}" accept="image/*"></label>
  ${at(path) ? `<button type="button" class="sub" data-act="image-del" data-list="${path}">外す</button>` : ''}</div>`;
/* 抜粋の元にできるセクション（項目を持つもの） */
const sources = () => doc.pages.flatMap(p => p.sections.filter(s => HAS_ITEMS.includes(s.type)).map(s => [s.id, `${p.title || '無題'}：${s.title || '無題'}`]));

/* 閉じた枠に出す見出し */
const secTitle = s => {
  const src = s.type === 'pick' && sources().find(x => x[0] === s.from);
  const note = [s.hidden && '非表示', TYPES[s.type] + (HAS_ITEMS.includes(s.type) ? ` ${s.items.length}件` : ''), s.type === 'pick' && (src ? src[1] : '元が未選択')].filter(Boolean).join('・');
  return `${esc(s.title || '無題')}<small>${esc(note)}</small>`;
};
const itemTitle = it => `${esc(it.title || '無題')}${it.when ? `<small>${esc(it.when)}</small>` : ''}`;
const fold = (path, obj, title, cls, body) => `<details class="${cls}" data-fold="${path}"${opened.has(obj) ? ' open' : ''}><summary>${title}</summary><div class="inner">${body}</div></details>`;

function itemHtml(s, p, j) {
  const q = `${p}.items.${j}`, it = s.items[j], card = s.type === 'cards', table = s.type === 'table';
  return fold(q, it, itemTitle(it), 'item', `${tools(p + '.items', j, '項目')}
    ${field(q + '.title', table ? '名前（賞・資格など）' : 'タイトル')}
    <div class="row">${field(q + '.when', '時期', { cls: 'short', ph: '2026年4月 – 現在' })}${field(q + '.org', table ? '団体など' : '所属・団体など')}
      ${card ? field(q + '.tag', '分類', { cls: 'short' }) : ''}</div>
    ${field(q + '.url', 'リンク（あれば）', { type: 'url', ph: 'https://' })}
    ${card ? imageField(q + '.image', '画像') : ''}
    ${field(q + '.text', card ? '要約（一覧に出る）' : '説明', { area: true })}
    ${table ? '' : field(q + '.more', 'くわしい説明（入れると「続きを読む」で専用のページが開く）', { area: true })}`);
}
/* まとめて貼り付ける欄。書きかけは、描き直しても消えないよう覚えておく */
const bulk = new WeakMap();
const bulkHtml = (s, p) => `<div class="bulk"><label>まとめて貼り付け（1行に1件）<textarea data-bulk="${p}" placeholder="${s.type === 'table'
  ? '2024年7月：〇〇賞（〇〇学会）'
  : '2018年4月：〇〇大学 △△課程 入学&#10;2020年3月：〇〇大学 △△課程 修了（修士(工学) 取得）'}">${esc(bulk.get(s) || '')}</textarea></label>
  <button type="button" class="primary" data-act="bulk" data-list="${p}">一覧にする</button>
  <p class="hint">${s.type === 'table' ? '最後のかっこ書きは「団体など」に入ります。' : '入学と修了、入社と退職のような行は、1つの項目にまとめます。終わりの行がないものは「現在」までになります。'}新しい順に並べ、できた項目は下で直せます。</p></div>`;
function sectionHtml(s, p, home) {
  const items = HAS_ITEMS.includes(s.type);
  return fold(p, s, secTitle(s), 'card', `${tools(p.replace(/\.\d+$/, ''), Number(p.split('.').pop()), 'セクション')}
    <div class="row">${field(p + '.title', '見出し')}${select(p + '.type', '形', Object.entries(TYPES))}</div>
    ${s.type === 'pick' ? `<div class="row">${select(p + '.from', '抜粋する元', [['', '選んでください'], ...sources()])}${field(p + '.limit', '出す件数', { cls: 'short', ph: '3' })}</div>
      <p class="hint">元のタブの上から順に出します。内容は元のタブで直します。</p>` : ''}
    ${home ? check(p + '.hero', '名前の横（ホームの上段）に出す') : ''}
    ${s.type === 'cards' ? check(p + '.wide', 'カードを大きめに出す（横に2枚）') : ''}
    ${check(p + '.hidden', 'サイトに出さない')}
    ${s.type === 'pick' ? '' : field(p + '.text', items ? '一覧の前に出す説明（なくてもよい）' : s.type === 'text' ? '文章（「■」で始まる行は小見出しになります）' : '1行に1つずつ', { area: true })}
    ${s.type === 'timeline' || s.type === 'table' ? bulkHtml(s, p) : ''}
    ${items ? s.items.map((_, j) => itemHtml(s, p, j)).join('') + addBtn(p + '.items', '項目を追加') : ''}`);
}
function baseHtml() {
  return `<h2>名前と肩書き</h2><div class="card">${imageField('photo', '写真')}
      <div class="row">${field('name', '名前')}${field('kana', '読みがな・ローマ字など')}</div>
      ${field('role', '肩書き・ひとこと')}${field('affiliation', '所属（1行に1つ）', { area: true })}</div>
    <h2>SNS・リンク</h2><div class="card"><p class="hint">アイコンを選ばなければ、行き先に合わせた簡易の印が出ます。公式のアイコンを使うときは、各サービスの公式ページから入手した画像を、色や形を変えずに選んでください。</p>
      ${doc.links.map((_, i) => `<div class="row">${field(`links.${i}.label`, '名前', { cls: 'short', ph: 'note' })}${field(`links.${i}.url`, 'リンク', { type: 'url', ph: 'https:// または mailto:' })}</div>${imageField(`links.${i}.icon`, 'アイコン')}${tools('links', i, 'リンク')}`).join('')}
      ${addBtn('links', 'リンクを追加')}</div>
    <h2>関わっている団体（SNS の下に出る枠）</h2><div class="card">
      ${doc.orgs.map((_, i) => `<div class="row">${field(`orgs.${i}.name`, '団体の名前')}${field(`orgs.${i}.sub`, '補足（役割など）')}</div>${field(`orgs.${i}.url`, 'リンク（あれば）', { type: 'url', ph: 'https://' })}${tools('orgs', i, '団体')}`).join('')}
      ${addBtn('orgs', '団体を追加')}</div>
    <h2>いちばん下の文</h2><div class="card">${field('footer', 'フッター（なくてもよい）')}</div>
    <h2>タブ</h2><div class="card"><p class="hint">いちばん上がホームになります。中身のないタブはサイトに出ません。</p>
      ${doc.pages.map((_, i) => `${field(`pages.${i}.title`, i ? 'タブの名前' : 'タブの名前（ホーム）')}${i || doc.pages[i].hidden ? check(`pages.${i}.hidden`, 'サイトに出さない') : ''}${tools('pages', i, 'タブ')}`).join('')}
      ${addBtn('pages', 'タブを追加')}</div>`;
}
function renderEdit() {
  const n = doc.pages.findIndex(p => p.id === tab);
  if (n < 0) tab = 'base';
  const list = `pages.${n}.sections`;
  $('edit').innerHTML = `<div class="tabs" role="group" aria-label="編集するタブ">
      ${[['base', '基本情報'], ...doc.pages.map(p => [p.id, p.title || '無題'])].map(([id, t]) => `<button type="button" data-tab="${esc(id)}"${id === tab ? ' class="on" aria-current="true"' : ''}>${esc(t)}</button>`).join('')}</div>
    ${n < 0 ? baseHtml() : `${doc.pages[n].hidden ? '<p class="hint">このタブは「サイトに出さない」になっています（基本情報で変えられます）。</p>' : ''}
      ${doc.pages[n].sections.map((s, i) => sectionHtml(s, `${list}.${i}`, n === 0)).join('')}${addBtn(list, 'セクションを追加')}`}`;
}

function changed() {
  dirty = true; edits++;
  $('save').disabled = saving;
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ uid, savedAt, doc })); } catch (e) {}
}
$('edit').addEventListener('input', e => {
  if (e.target.dataset.bulk) return void bulk.set(at(e.target.dataset.bulk), e.target.value);
  const f = e.target.dataset.f;
  if (!f) return;
  const parts = f.split('.'), last = parts.pop();
  (parts.length ? at(parts.join('.')) : doc)[last] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  changed();
  if (last === 'type' || last === 'from') return renderEdit();
  // 閉じた枠の見出しにも反映する（入力中の欄は描き直さない）
  for (let el = e.target.closest('[data-fold]'); el; el = el.parentElement.closest('[data-fold]')) {
    const o = at(el.dataset.fold);
    el.querySelector('summary').innerHTML = o.type ? secTitle(o) : itemTitle(o);
  }
});
$('edit').addEventListener('toggle', e => {
  if (e.target.isConnected && e.target.dataset.fold) opened[e.target.open ? 'add' : 'delete'](at(e.target.dataset.fold));
}, true);
$('edit').addEventListener('click', e => {
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; renderEdit(); scrollTo(0, 0); return; }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act, name = b.dataset.list, i = Number(b.dataset.i);
  if (act === 'bulk') {
    const s = at(name), { items, rest } = parseCareer(bulk.get(s), s.type === 'table');
    if (!items.length) return toast(rest.length ? '「2018年4月：」のように、日付で始まる行にしてください' : '職歴や学歴を貼り付けてください');
    const { added, updated } = mergeCareer(s.items, items, it => ({ ...newItem(), ...it }));
    bulk.set(s, rest.join('\n'));   // 読み取れなかった行は、欄に残す
    toast([added && `${added}件を追加`, updated && `${updated}件を更新`].filter(Boolean).join('、') || '新しい項目はありませんでした');
    if (rest.length) alert(`日付を読み取れなかった行が${rest.length}行あります。\n貼り付け欄に残したので、直してもう一度「一覧にする」を押してください。`);
    if (!added && !updated) return renderEdit();
  } else if (act === 'image-del') {
    const parts = name.split('.'), last = parts.pop();
    (parts.length ? at(parts.join('.')) : doc)[last] = '';
  } else {
    const list = at(name), kind = name.split('.').pop();
    if (act === 'add') {
      const x = kind === 'links' ? { label: '', url: '', icon: '' } : kind === 'orgs' ? { name: '', sub: '', url: '' } : kind === 'pages' ? newPage('', [])
        : kind === 'sections' ? newSection('', 'cards') : newItem();
      list.push(x); opened.add(x);
    } else if (act === 'del') {
      const x = list[i];
      if (kind === 'pages' && list.length === 1) return toast('タブは1つ以上必要です');
      const filled = Object.entries(x).some(([k, v]) => !['id', 'type', 'from', 'limit'].includes(k) && typeof v !== 'boolean' && v.length);
      if (filled && !confirm(`「${x.title || x.label || x.name || x.url || '無題'}」を${kind === 'pages' || kind === 'sections' ? '、中身ごと' : ''}削除しますか？`)) return;
      list.splice(i, 1);
    } else {
      const j = act === 'up' ? i - 1 : i + 1;
      [list[i], list[j]] = [list[j], list[i]];
    }
  }
  changed();
  renderEdit();
});
/* 画像は切り抜いて縮め、中身といっしょに保存する（顔写真は正方形、カードは横長）。
   SNS のアイコンは、公式の画像の形を変えないよう、切り抜かずに全体を収める */
$('edit').addEventListener('change', async e => {
  const path = e.target.dataset.image;
  if (!path || !e.target.files[0]) return;
  const parts = path.split('.'), last = parts.pop(), target = parts.length ? at(parts.join('.')) : doc;
  const icon = last === 'icon', [w, h] = icon ? [176, 176] : path === 'photo' ? [400, 400] : [640, 360];
  const src = URL.createObjectURL(e.target.files[0]);
  try {
    const img = new Image();   // createImageBitmap は SVG を読めない
    img.src = src;
    await img.decode();
    const k = Math[icon ? 'min' : 'max'](w / img.width, h / img.height), c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (!icon) { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
    g.drawImage(img, (w - img.width * k) / 2, (h - img.height * k) / 2, img.width * k, img.height * k);
    target[last] = icon ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', .8);
    changed(); renderEdit();
  } catch (err) { toast('この画像は読み込めませんでした'); }
  finally { URL.revokeObjectURL(src); }
});

/* ---- プレビュー。サイト本体を枠の中に開き、保存前の中身を渡して見せる ---- */
function showPreview() {
  const f = $('preview').querySelector('iframe');
  if (f) f.contentWindow.postMessage({ type: 'profile-preview', data: doc }, new URL(SITE_URL).origin);
  else $('preview').innerHTML = `<iframe src="${SITE_URL}#preview=1" title="サイトのプレビュー"></iframe>`;
}
window.addEventListener('message', e => {
  const f = $('preview').querySelector('iframe');
  if (f && e.source === f.contentWindow && e.origin === new URL(SITE_URL).origin && e.data && e.data.type === 'profile-ready') showPreview();
});

/* ---- 保存。ほかの端末で先に保存されていたら、上書きせずに知らせる ---- */
async function save() {
  if (saving || !dirty) return;
  const bad = [...doc.links, ...doc.orgs, ...doc.pages.flatMap(p => p.sections.flatMap(s => s.items))].find(x => (x.url || '').trim() && !okUrl(x.url));
  if (bad) return toast(`リンクは https:// から入れてください：${bad.url}`);
  saving = true; $('save').disabled = true;
  const n = edits, row = { data: doc, updated_at: new Date().toISOString() };
  try {
    const q = savedAt
      ? sb.from('profile_pages').update(row).eq('user_id', uid).eq('updated_at', savedAt)
      : sb.from('profile_pages').insert({ user_id: uid, ...row });
    const { data, error } = await q.select('updated_at');
    if (error && error.code !== '23505') throw error;
    if (error || !data.length) { alert('ほかの端末で先に保存されています。\nこの画面を読み直してから、もう一度直してください（書きかけは、この端末に残っています）。'); return; }
    savedAt = data[0].updated_at;
    if (n === edits) { dirty = false; localStorage.removeItem(DRAFT_KEY); } else changed();
    toast('保存しました');
  } catch (e) { toast('保存できませんでした：' + (e.message || e)); }
  finally { saving = false; $('save').disabled = !dirty; }
}
$('save').onclick = save;
window.addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });

/* ---- QR ---- */
const keyUrl = k => SITE_URL + '#k=' + k.key;
function newKey() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
function qrOf(k) { const q = qrcode(0, 'M'); q.addData(keyUrl(k)); q.make(); return q; }
function qrSvg(k) {
  const q = qrOf(k), n = q.getModuleCount();
  let path = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n + 8} ${n + 8}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n + 8}v${n + 8}H0z"/><path fill="#000" d="${path}"/></svg>`;
}
function qrPng(k) {
  const q = qrOf(k), n = q.getModuleCount(), px = 24, c = document.createElement('canvas');
  c.width = c.height = (n + 8) * px;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * px, (y + 4) * px, px, px);
  return c.toDataURL('image/png');
}
function download(name, href) { const a = document.createElement('a'); a.href = href; a.download = name; a.click(); }
function renderKeys() {
  $('qr').innerHTML = `<h2>QRコード</h2>
    <p class="hint">このQRかリンクを持っている人だけが、ページを見られます。名刺を刷り直すたびに新しく作ると、古い名刺の分だけを止められます。</p>
    ${keys.map(k => `<div class="card key${k.active ? '' : ' off'}" data-id="${k.id}"><div class="code">${qrSvg(k)}</div><div>
      <b>${esc(k.label || '名前なし')}</b><p class="hint">${new Date(k.created_at).toLocaleDateString('ja-JP')} 作成${k.active ? '' : '・停止中（開いても見られません）'}</p>
      <div class="tools">${k.active ? '<button type="button" data-key="open">開く</button><button type="button" data-key="copy">リンクをコピー</button><button type="button" data-key="png">画像（PNG）</button><button type="button" data-key="svg">印刷用（SVG）</button>' : ''}
      <button type="button" data-key="toggle"${k.active ? ' class="del"' : ''}>${k.active ? 'このQRを止める' : 'もう一度使えるようにする'}</button></div></div></div>`).join('')}
    <div class="card"><label>新しいQRの名前（自分用の目印）<input id="key-label" placeholder="例：名刺 2027年1月"></label>
      <button type="button" class="primary" data-key="new">QRを作る</button></div>`;
}
$('qr').addEventListener('click', async e => {
  const b = e.target.closest('[data-key]');
  if (!b) return;
  const act = b.dataset.key, card = b.closest('[data-id]'), k = card && keys.find(x => x.id === card.dataset.id);
  if (act === 'open') window.open(keyUrl(k), '_blank', 'noopener');
  if (act === 'copy') navigator.clipboard.writeText(keyUrl(k)).then(() => toast('リンクをコピーしました'), () => prompt('このリンクをコピーしてください', keyUrl(k)));
  if (act === 'png') download('profile-qr.png', qrPng(k));
  if (act === 'svg') download('profile-qr.svg', 'data:image/svg+xml,' + encodeURIComponent(qrSvg(k)));
  if (act === 'toggle' && k.active && !confirm(`「${k.label || '名前なし'}」を止めますか？\nこのQRやリンクからは、ページを見られなくなります。`)) return;
  if (act !== 'toggle' && act !== 'new') return;
  b.disabled = true;
  const { data, error } = act === 'new'
    ? await sb.from('profile_keys').insert({ user_id: uid, key: newKey(), label: $('key-label').value.trim() }).select().single()
    : await sb.from('profile_keys').update({ active: !k.active }).eq('id', k.id).select().single();
  if (error) { b.disabled = false; return toast('できませんでした：' + error.message); }
  if (act === 'new') keys.unshift(data); else Object.assign(k, data);
  renderKeys();
});

/* ---- 表示の切り替えと起動 ---- */
$('views').addEventListener('click', e => {
  const v = e.target.dataset.view;
  if (!v || !doc) return;
  for (const b of $('views').children) b.classList.toggle('on', b === e.target);
  for (const id of ['edit', 'preview', 'qr']) $(id).hidden = id !== v;
  if (v === 'preview') showPreview();
  if (v === 'qr') renderKeys();
  scrollTo(0, 0);
});
async function enterApp(user) {
  uid = user.id;
  $('login-screen').classList.add('hide');
  $('app').classList.add('show');
  const [p, k] = await Promise.all([
    sb.from('profile_pages').select('data,updated_at').eq('user_id', uid).maybeSingle(),
    sb.from('profile_keys').select('*').order('created_at', { ascending: false }),
  ]);
  if (p.error || k.error) { $('edit').innerHTML = `<div class="empty">読み込みに失敗しました：${esc((p.error || k.error).message)}</div>`; return; }
  keys = k.data;
  savedAt = p.data ? p.data.updated_at : null;
  doc = { ...emptyDoc(), ...(p.data ? p.data.data : {}) };
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch (e) {}
  if (d && d.uid === uid) {
    if (d.savedAt === savedAt || confirm('この端末に、保存していない書きかけがあります。\nただし、そのあとほかの端末で保存されています。\n\nOK：書きかけを開く（保存すると、ほかの端末の内容を上書きします）\nキャンセル：書きかけを捨てて、最新を開く')) {
      doc = d.doc; changed(); toast('保存していない書きかけを開きました');
    } else localStorage.removeItem(DRAFT_KEY);
  }
  renderEdit();
}
async function doLogin() { const d = await signIn(sb); if (d) enterApp(d.user); }
$('login-btn').onclick = doLogin;
$('login-pass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
(async () => {
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) {}
  if (session) enterApp(session.user); else $('login-screen').classList.remove('hide');
})();
