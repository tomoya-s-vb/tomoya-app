/* 自己紹介の編集画面。中身（doc）を直して「保存」すると、そのまま公開ページに出る。
   保存前の書きかけは端末に控え、次に開いたときに戻す。 */
const sb = createSb();
const DRAFT_KEY = 'profileDraft';
const $ = id => document.getElementById(id);
let uid = null, doc = null, savedAt = null, dirty = false, saving = false, edits = 0;
let keys = [];
const opened = new Set();   // 開いているセクション（並べ替えても保つため、番号ではなく中身そのもので覚える）

const emptyDoc = () => ({
  name: '', roman: '', headline: '', photo: '', lead: '', links: [],
  sections: [['自己紹介', 'text'], ['お知らせ', 'items'], ['いま取り組んでいること', 'items'], ['経歴', 'items'], ['書いたもの', 'items'], ['興味・関心', 'tags'], ['連絡先', 'text']]
    .map(([title, type]) => ({ title, type, hidden: false, text: '', items: [] })),
});

/* ---- 編集の画面。入力欄の data-f は doc の中の場所（例：sections.0.title） ---- */
const at = path => path.split('.').reduce((o, k) => o[k], doc);
const field = (path, label, { area, cls = '', ph = '', type = 'text' } = {}) => `<label class="${cls}">${label}${area
  ? `<textarea data-f="${path}" placeholder="${ph}">${esc(at(path))}</textarea>`
  : `<input type="${type}" data-f="${path}" value="${esc(at(path))}" placeholder="${ph}"${type === 'url' ? ' autocapitalize="off"' : ''}>`}</label>`;
const tools = (list, i, name) => `<div class="tools">
  <button type="button" data-act="up" data-list="${list}" data-i="${i}"${i ? '' : ' disabled'} aria-label="${name}を上へ">↑ 上へ</button>
  <button type="button" data-act="down" data-list="${list}" data-i="${i}"${i < at(list).length - 1 ? '' : ' disabled'} aria-label="${name}を下へ">↓ 下へ</button>
  <button type="button" class="del" data-act="del" data-list="${list}" data-i="${i}">${name}を削除</button></div>`;
const summaryHtml = s => `${esc(s.title || '無題')}<small>${s.hidden ? '非表示' : s.type === 'items' ? s.items.length + '件' : ''}</small>`;

function sectionHtml(s, i) {
  const p = `sections.${i}`;
  return `<details class="card" data-sec="${i}"${opened.has(s) ? ' open' : ''}><summary>${summaryHtml(s)}</summary><div class="inner">
    ${tools('sections', i, 'セクション')}
    <div class="row">${field(p + '.title', '見出し')}
      <label class="short">形<select data-f="${p}.type"><option value="text"${s.type === 'text' ? ' selected' : ''}>文章</option><option value="items"${s.type === 'items' ? ' selected' : ''}>一覧</option><option value="tags"${s.type === 'tags' ? ' selected' : ''}>短い言葉</option></select></label>
      ${s.type === 'items' ? field(p + '.limit', '最初に出す件数', { cls: 'short', ph: '空なら全部' }) : ''}</div>
    <label class="check"><input type="checkbox" data-f="${p}.hidden"${s.hidden ? ' checked' : ''}>公開ページに出さない</label>
    ${s.type === 'items'
      ? s.items.map((_, j) => { const q = `${p}.items.${j}`; return `<div class="item">
          <div class="row">${field(q + '.when', '時期', { cls: 'short', ph: '2026年4月〜' })}${field(q + '.tag', '分類', { cls: 'short', ph: '研究' })}</div>
          ${field(q + '.title', 'タイトル')}
          ${field(q + '.url', 'リンク（あれば）', { type: 'url', ph: 'https://' })}
          ${field(q + '.text', '説明', { area: true })}${field(q + '.more', 'くわしい説明（「続きを読む」で開く）', { area: true })}
          ${tools(p + '.items', j, '項目')}</div>`; }).join('')
        + `<button type="button" class="sub" data-act="add" data-list="${p}.items">＋ 項目を追加</button>`
      : field(p + '.text', s.type === 'tags' ? '1行に1つずつ' : '文章（「■」か「## 」で始まる行は小見出しになります）', { area: true })}
  </div></details>`;
}
function renderEdit() {
  $('edit').innerHTML = `<h2>基本</h2><div class="card">
    <div class="photo">${doc.photo ? `<img src="${esc(doc.photo)}" alt="いまの写真">` : ''}
      <label class="file">${doc.photo ? '写真を変える' : '写真を選ぶ'}<input type="file" id="photo" accept="image/*"></label>
      ${doc.photo ? '<button type="button" class="sub" data-act="photo-del">写真を外す</button>' : ''}</div>
    <div class="row">${field('name', '名前')}${field('roman', 'ローマ字など')}</div>
    ${field('headline', '肩書き・ひとこと')}
    ${field('lead', '最初に出す短い紹介文', { area: true })}</div>
  <h2>SNS・リンク</h2><div class="card">
    ${doc.links.map((_, i) => `<div class="row">${field(`links.${i}.label`, '名前', { cls: 'short', ph: 'note' })}${field(`links.${i}.url`, 'リンク', { type: 'url', ph: 'https:// または mailto:' })}</div>${tools('links', i, 'リンク')}`).join('')}
    <button type="button" class="sub" data-act="add" data-list="links">＋ リンクを追加</button></div>
  <h2>セクション</h2>${doc.sections.map(sectionHtml).join('')}
  <button type="button" class="sub" data-act="add" data-list="sections">＋ セクションを追加</button>`;
}

function changed() {
  dirty = true; edits++;
  $('save').disabled = saving;
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ uid, savedAt, doc })); } catch (e) {}
}
$('edit').addEventListener('input', e => {
  const f = e.target.dataset.f;
  if (!f) return;
  const parts = f.split('.'), last = parts.pop();
  (parts.length ? at(parts.join('.')) : doc)[last] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  changed();
  if (parts[0] !== 'sections') return;
  if (parts.length === 2 && last === 'type') return renderEdit();
  $('edit').querySelector(`[data-sec="${parts[1]}"] summary`).innerHTML = summaryHtml(doc.sections[parts[1]]);
});
$('edit').addEventListener('toggle', e => {
  const s = e.target.isConnected && doc.sections[e.target.dataset.sec];
  if (s) opened[e.target.open ? 'add' : 'delete'](s);
}, true);
$('edit').addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act, i = Number(b.dataset.i);
  if (act === 'photo-del') doc.photo = '';
  else {
    const name = b.dataset.list, list = at(name);
    if (act === 'add') {
      if (name === 'links') list.push({ label: '', url: '' });
      else if (name === 'sections') { const s = { title: '', type: 'items', hidden: false, text: '', items: [] }; list.push(s); opened.add(s); }
      else list.push({ when: '', tag: '', title: '', url: '', text: '', more: '' });
    } else if (act === 'del') {
      const x = list[i];
      const filled = (x.items && x.items.length) || ['label', 'url', 'title', 'text', 'when', 'tag', 'more'].some(k => x[k]);
      if (filled && !confirm(`「${x.title || x.label || x.url || '無題'}」を削除しますか？`)) return;
      list.splice(i, 1);
    } else {
      const j = act === 'up' ? i - 1 : i + 1;
      [list[i], list[j]] = [list[j], list[i]];
    }
  }
  changed();
  renderEdit();
});
/* 写真は、真ん中を正方形に切り抜いて 360px に縮め、中身といっしょに保存する */
$('edit').addEventListener('change', async e => {
  if (e.target.id !== 'photo' || !e.target.files[0]) return;
  try {
    const img = await createImageBitmap(e.target.files[0]);
    const n = Math.min(img.width, img.height), c = document.createElement('canvas');
    c.width = c.height = 360;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 360, 360);
    g.drawImage(img, (img.width - n) / 2, (img.height - n) / 2, n, n, 0, 0, 360, 360);
    doc.photo = c.toDataURL('image/jpeg', .85);
    changed(); renderEdit();
  } catch (err) { toast('この写真は読み込めませんでした'); }
});

/* ---- 保存。ほかの端末で先に保存されていたら、上書きせずに知らせる ---- */
async function save() {
  if (saving || !dirty) return;
  const bad = [...doc.links, ...doc.sections.flatMap(s => s.items)].find(x => (x.url || '').trim() && !safeUrl(x.url));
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
const keyUrl = k => new URL('./', location.href).href + '#k=' + k.key;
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
  if (v === 'preview') $('preview').innerHTML = renderProfile(doc);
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
