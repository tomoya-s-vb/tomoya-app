/* 掲示板。メモの「📋掲示板」フォルダに入れたメモを並べて見るだけのページ（書き込みはしない。直すのはメモの側）。
   並びはメモの一覧と同じで、ピン留めが先、あとは題名の順。開いたメモは端末に覚えておき、次も開いた状態で出す。 */
const sb = createSb();
const CACHE_NAME = 'board1';   // 控えの形を変えたら番号を上げる
const OPEN_KEY = 'boardOpen';  // 開いてあるメモの id
const root = document.getElementById('board');
let uid = null, loadedAt = 0, drawn = '';
let opened = new Set();
try { opened = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) || '[]')); } catch (e) {}

function render(notes) {
  const key = JSON.stringify(notes);
  if (key === drawn) return;   // 変わっていなければ、読んでいる途中の画面をそのままにする
  drawn = key;
  root.innerHTML = notes.map(n => `<details data-id="${esc(n.id)}"${opened.has(n.id) ? ' open' : ''}>
    <summary><span>${esc(n.title || '無題のメモ')}</span></summary>
    <div class="body">${linkifyHtml((n.content || '').trim())}</div>
    <div class="updated">更新 ${new Date(n.updated_at).toLocaleDateString('ja-JP')}</div></details>`).join('')
    || `<div class="empty">まだメモがありません。<br>Tomoya Memo で、置いておきたいメモのフォルダを<br>「${esc(BOARD_FOLDER_NAME)}」にすると、ここに並びます。</div>`;
}
root.addEventListener('toggle', e => {
  const id = e.target.dataset.id;
  if (!id || !e.target.isConnected) return;
  if (e.target.open) opened.add(id); else opened.delete(id);
  try { localStorage.setItem(OPEN_KEY, JSON.stringify([...opened])); } catch (err) {}
}, true);

async function load() {
  loadedAt = Date.now();
  const { data: folders, error } = await sb.from('folders').select('id,name');
  if (error) throw error;
  const ids = folders.filter(f => (f.name || '').trim() === BOARD_FOLDER_NAME).map(f => f.id);
  let notes = [];
  if (ids.length) {
    const { data, error: e2 } = await sb.from('notes').select('id,title,content,updated_at,pinned').in('folder_id', ids);
    if (e2) throw e2;
    notes = data;
  }
  notes.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (a.title || '').localeCompare(b.title || '', 'ja', { numeric: true }));
  AppStale.end();
  render(notes);
  AppCache.put(uid, CACHE_NAME, notes);
}

async function enterApp(user) {
  uid = user.id;
  document.getElementById('login-screen').classList.add('hide');
  document.getElementById('app').classList.add('show');
  try { await load(); }
  catch (e) { if (!AppStale.fail()) root.innerHTML = `<div class="empty">読み込みに失敗しました：${esc(e.message || e)}</div>`; }
}
async function doLogin() { const d = await signIn(sb); if (d) enterApp(d.user); }
document.getElementById('login-btn').onclick = doLogin;
document.getElementById('login-pass').addEventListener('keydown', e => { if (e.key === 'Enter') doLogin(); });
// 開いたままのアプリに戻ってきたら、メモの変更を取り込む（失敗しても、出ている内容はそのまま）
document.addEventListener('visibilitychange', () => { if (!document.hidden && uid && Date.now() - loadedAt > 5000) load().catch(() => {}); });

startApp(sb, { name: CACHE_NAME, paint: render, enter: s => enterApp(s.user) });
