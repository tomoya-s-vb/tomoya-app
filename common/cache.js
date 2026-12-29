/* 前回の内容を端末に控えておき、開いた瞬間に出すための道具。家計簿・学習・掲示板・メモの本体で、app.js のあとに読み込む。
   流れ：控えを出す（操作は止めておく）→ ログインの確認と読み込みが終わったら、最新に差し替えて操作できるようにする。
   控えは IndexedDB に置く。localStorage は約5MBを全アプリで分け合っていて、あふれると書きかけのメモの下書きが保存できなくなるため。
   控えは速く見せるためだけのもの。読めない・書けないときも、控えなしでこれまでどおり動く。 */
const AppCache = (() => {
  let opening = null;
  const open = () => opening || (opening = new Promise((ok, ng) => {
    const r = indexedDB.open('tomoya-cache', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ng(r.error);
  }));
  // まれに返事が来ないことがあるので、2秒であきらめる
  const run = (mode, fn) => Promise.race([
    open().then(db => new Promise((ok, ng) => {
      const tx = db.transaction('kv', mode), req = fn(tx.objectStore('kv'));
      if (tx.commit) tx.commit();   // 画面を離れる直前の書き込みも間に合うように、すぐ確定する
      tx.oncomplete = () => ok(req.result);
      tx.onerror = tx.onabort = () => ng(tx.error);
    })),
    new Promise((_, ng) => setTimeout(() => ng(new Error('timeout')), 2000)),
  ]).catch(() => null);
  return {
    get: (uid, name) => run('readonly', s => s.get(uid + '/' + name)),
    put: (uid, name, value) => run('readwrite', s => s.put(value, uid + '/' + name)),
    clear: () => run('readwrite', s => s.clear()),   // ログアウトしたとき（全アプリ分）
    /* 端末に残っているログイン情報の持ち主。本当のログイン確認は getSession で行う */
    storedUserId() { try { return JSON.parse(localStorage.getItem(AUTH_TOKEN_KEY)).user.id || null; } catch (e) { return null; } },
  };
})();

/* 控えを出している間の状態。古い内容を編集・保存しないよう、lock の要素を操作できなくする
   （掲示板のように見るだけのページは lock を渡さない。止めずに見られる） */
const AppStale = {
  shown: false, done: false, failed: false, locked: [], timer: null,
  begin(lock) {
    this.shown = true;
    if (lock) {
      this.locked = [...document.querySelectorAll(lock)];
      this.locked.forEach(el => { el.inert = true; });
      window.addEventListener('keydown', this.stopKey, true);
    }
    this.timer = setTimeout(() => this.note('最新の内容を読み込んでいます…'), 1500);   // すぐ終わるときは出さない
  },
  stopKey(e) { if (!(e.target.closest && e.target.closest('#stale-note'))) e.stopImmediatePropagation(); },   // キー操作（ショートカット）も止める
  unlock() {
    this.locked.forEach(el => { el.inert = false; });
    this.locked = [];
    window.removeEventListener('keydown', this.stopKey, true);
  },
  /* 最新がそろった。これより後に控えが読めても、もう出さない */
  end() {
    this.done = true; this.shown = this.failed = false;
    this.unlock();
    clearTimeout(this.timer);
    const n = document.getElementById('stale-note'); if (n) n.remove();
  },
  /* 最新を読めなかった。控えを出していれば、そのことを知らせて true（出していなければ false） */
  fail(unlock) {
    if (!this.shown) return false;
    this.failed = true;
    clearTimeout(this.timer);
    if (unlock) this.unlock();
    this.note('最新を読み込めませんでした。前回の内容です', true);
    return true;
  },
  note(text, reload) {
    let n = document.getElementById('stale-note');
    if (!n) { n = document.createElement('div'); n.id = 'stale-note'; n.setAttribute('role', 'status'); document.body.append(n); }
    n.textContent = text;
    if (reload) { const b = document.createElement('button'); b.textContent = '再読み込み'; b.onclick = () => location.reload(); n.append(b); }
  },
};

/* 起動。name: 控えの名前、lock: 控えを出している間に止める場所、paint(控え): 控えで画面を描く、
   enter(session): ログインを確かめたあとの処理（最新を読み、そろったら AppStale.end() を呼ぶ） */
async function startApp(sb, { name, lock, paint, enter }) {
  const app = document.getElementById('app'), login = document.getElementById('login-screen');
  const uid0 = AppCache.storedUserId();
  const early = uid0 ? AppCache.get(uid0, name).then(c => {
    if (!c || AppStale.done) return;
    app.classList.add('show');
    try { AppStale.begin(lock); paint(c); }
    catch (e) { console.error('cache', e); AppStale.unlock(); clearTimeout(AppStale.timer); AppStale.shown = false; }
  }) : Promise.resolve();
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) {}
  if (session) return enter(session);
  await early;
  // 電波がなくて確かめられないだけなら、ログイン情報は端末に残っている。控えを見るだけの状態にする
  if (AppCache.storedUserId() && AppStale.fail()) return;
  AppStale.end();
  if (!AppCache.storedUserId()) AppCache.clear();
  app.classList.remove('show');
  login.classList.remove('hide');
}
