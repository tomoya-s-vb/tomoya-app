/* お店（食事処）。本体 index.html の「食事処」タブと、「追加」に食べログのリンクを貼ったときの登録画面。
   正本は Notion の「Eat Out & Space Log」。行きたい店の写しは shop_items（shop-sync が書く）。
   「食事処」の「＋ 記録する」では、行ったことのあるお店・リンク（食べログ以外も）・店名から選んで登録する。登録は shop-sync がその場で Eat Out にページを作る。
   Supabase のサーバーからは食べログが読めないので、食べログのお店の空の店名・ジャンル・最寄り駅は毎朝の取り込みが食べログを開いて埋める。
   食べログの行きたい店だけは、Notion につながらないとき shelf_inbox（kind = 'shop'）に入れ、毎朝の取り込みがページを作る。
   食事の写真は、端末で縮めてから1枚ずつ shop-sync に送り、Notion のページの本文に入れる。
   BooksShops.init(ctx) で使う。ctx = { sb, call(name, body), toast(msg) } */
(function (root) {
  const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const CACHE_KEY = 'shopsCache';
  let ctx = null, wishes = [], pending = [], loaded = false, loading = null;
  const filt = { q: '', station: '', genre: '', sort: 'last' };
  const PAGE = 50;
  let view = '行った', shown = PAGE, openName = null;   // 「食事処」の一覧：行きたい・行った、出している件数、開いているお店

  /* ── 食べログのリンク ── */
  const URL_RE = /https?:\/\/(?:s\.)?tabelog\.com\/[^\s"'<>）)]+/i;
  // 貼った文に食べログのリンクがあるか
  function isShopLink(text) { return URL_RE.test(String(text || '')); }
  // お店のページの URL に整える（https://tabelog.com/<県>/<A..>/<A..>/<番号>/）。お店のページでなければ null
  function canonical(url) {
    let u;
    try { u = new URL(String(url || '').trim()); } catch (e) { return null; }
    if (!/^(s\.)?tabelog\.com$/.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/(?:en\/|cn\/|tw\/|kr\/)?([a-z]+)\/(A\d{4})\/(A\d{6})\/(\d{6,9})(?:\/|$)/);
    return m ? `https://tabelog.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}/` : null;
  }
  const shopNo = url => ((canonical(url) || '').match(/\/(\d{6,9})\/$/) || [])[1] || null;
  // 共有メニューの文（「店名 (駅/ジャンル) - 食べログ」＋リンク）から、リンクと店名を取り出す
  function parseShare(text) {
    const t = String(text || '');
    const m = t.match(URL_RE);
    const url = m ? canonical(m[0]) : null;
    let name = m ? t.slice(0, m.index).replace(/\s+/g, ' ').trim() : '';
    name = name.replace(/\s*[-－–|｜]\s*食べログ.*$/, '').replace(/\s*[（(][^（()）]*[)）]\s*$/, '').replace(/[「」"]/g, '').trim();
    return { url, name };
  }

  /* ── 読み込み ── */
  function readCache() { try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); if (c && c.wishes) { wishes = c.wishes; pending = c.pending || []; } } catch (e) {} }
  function saveCache() { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ wishes, pending })); } catch (e) {} }
  async function load() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const [w, p] = await Promise.all([
          ctx.sb.from('shop_items').select('*').eq('removed', false).order('notion_created_at', { ascending: false }),
          ctx.sb.from('shelf_inbox').select('*').eq('kind', 'shop')
            .or(`status.in.(pending,failed),processed_at.gte.${new Date(Date.now() - 3 * 86400e3).toISOString()}`)
            .order('created_at', { ascending: false }),
        ]);
        if (w.error) throw w.error;
        if (p.error) throw p.error;
        wishes = w.data || []; pending = p.data || []; loaded = true; saveCache();
      } catch (e) {
        if (!loaded) ctx.toast('お店を読み込めませんでした：' + (e.message || e));
      } finally { loading = null; }
    })();
    return loading;
  }

  /* ── 追加：食べログのリンクを貼ったとき ── */
  // Eat Out の選択肢（最寄り駅・イベント種）。shop-sync の status から取って端末に覚えておく
  const OPT_KEY = 'shopsOptions';
  let shopOpts = (() => { try { return JSON.parse(localStorage.getItem(OPT_KEY) || 'null') || { station: [], event: [] }; } catch (e) { return { station: [], event: [] }; } })();
  function loadOptions() {
    return ctx.call('shop-sync', { mode: 'status' }).then(r => {
      if (r && r.options) { shopOpts = r.options; try { localStorage.setItem(OPT_KEY, JSON.stringify(shopOpts)); } catch (e) {} }
      return r;
    }).catch(() => null);
  }
  const nowLocal = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };

  /* ── 行ったことのあるお店（記録するときの検索・自動入力用） ── */
  // 控えは1ページ1行（rows）で持ち、お店ごとのまとめ（shops）は端末で作る。
  // 開くたびに前回から変わったページだけ取り込み、1日1回は全部取り直す（Notion で消したページを外すため）
  const PAST_KEY = 'shopsPast3', FULL_TTL = 24 * 3600e3, SYNC_GAP = 10e3, RECENT = 5 * 60e3;
  let past = { at: 0, since: null, rows: [], shops: [] };
  try { const c = JSON.parse(localStorage.getItem(PAST_KEY) || 'null'); if (c && c.rows) past = Object.assign(c, { shops: buildShops(c.rows) }); } catch (e) {}
  try { localStorage.removeItem('shopsPast'); localStorage.removeItem('shopsPast2'); } catch (e) {}   // 前の形の控え
  let pastLoading = null, lastSync = 0;
  function savePast() { try { localStorage.setItem(PAST_KEY, JSON.stringify({ at: past.at, since: past.since, rows: past.rows })); } catch (e) {} }
  // 新しい記録の値を優先し、空の項目だけ前の記録で補う。店名がまだない記録は、同じリンクのお店に入れる
  function buildShops(rows) {
    const went = rows.filter(r => r.status !== '行きたい').sort((a, b) => String(b.day || '').localeCompare(String(a.day || '')));
    const names = new Map();
    for (const r of went) { const k = r.name && linkKey(r.url); if (k && !names.has(k)) names.set(k, r.name); }
    const map = new Map();
    for (const r of went) {
      const name = r.name || names.get(linkKey(r.url));
      if (!name) continue;
      const s = map.get(norm(name));
      if (!s) { map.set(norm(name), { name, url: r.url, station: r.station, place: r.place, genres: r.genres || [], count: 1, last: r.day, visits: [r] }); continue; }
      s.count++; s.visits.push(r);
      s.url = s.url || r.url; s.station = s.station || r.station; s.place = s.place || r.place;
      if (!s.genres.length) s.genres = r.genres || [];
    }
    return [...map.values()];
  }
  // Notion から取り込む。読めたら true。force は全部取り直す。変わったページがあれば onChange を呼ぶ
  async function syncPast(force, onChange) {
    if (pastLoading) { const ok = await pastLoading; if (!force) return ok; }
    if (!force && past.since && Date.now() - lastSync < SYNC_GAP) return true;
    pastLoading = (async () => {
      const full = force || !past.since || Date.now() - past.at >= FULL_TTL;
      let r;
      try { r = await ctx.call('shop-sync', { mode: 'sync', since: full ? null : past.since }); } catch (e) { return false; }
      if (!r || !r.rows) return false;
      const old = new Map(past.rows.map(x => [x.id, x])), ids = new Set(r.rows.map(x => x.id));
      let changed = false;
      for (const x of r.rows) {
        const diff = JSON.stringify(old.get(x.id)) !== JSON.stringify(x), d = details.get(x.id);
        if (diff) changed = true;
        // 本文だけの編集もあるので、最終更新（分単位）より前に読んだ中身は捨てる
        if (d && (diff || d.at < Date.parse(x.edited) + 60e3)) { details.delete(x.id); changed = true; }
      }
      // 全部取り直したときは、返ってこなかったページを外す（登録した直後のものは Notion の検索に出るまで残す）
      const rest = past.rows.filter(x => !ids.has(x.id)), left = full ? rest.filter(x => Date.parse(x.edited) > Date.now() - RECENT) : rest;
      if (left.length !== rest.length) changed = true;
      const rows = [...r.rows, ...left];
      past = { at: full ? Date.now() : past.at, since: r.at, rows, shops: buildShops(rows) };
      lastSync = Date.now(); savePast();
      if (changed) { if (loading) await loading; await load(); onChange && onChange(); }   // 行きたい店の写しもそろっている
      return true;
    })().finally(() => { pastLoading = null; });
    return pastLoading;
  }
  // リンクを比べる形にする（食べログは店の番号、ほかは http(s)・www・末尾の / と # を除いたもの）
  function linkKey(url) {
    if (!url) return null;
    return shopNo(url) || String(url).trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/#.*$/, '').replace(/\/$/, '');
  }
  function findShop(list, url, name) {
    const k = linkKey(url), n = norm(name);
    return (k && list.find(s => linkKey(s.url) === k)) || (n && list.find(s => norm(s.name) === n)) || null;
  }
  // 登録したばかりの記録を、Notion の検索に出てくるのを待たずに控えへ入れる
  function rememberVisit(item, id) {
    const old = findShop(past.shops, item.url, item.name) || {}, name = item.name || old.name;
    if (!id || !name) return;
    const row = {
      id, day: (item.date || '').slice(0, 10) || null, event: item.event || null, event_name: item.event_name || '', people: item.people || '',
      price: item.price == null ? null : item.price, food: item.food || '', review: item.review || '', talk: item.talk || '', start: item.date || null, end: item.date_end || null,
      name, url: item.url || null, status: '行った', station: item.station || null, place: item.place || '', genres: item.genres || [], reason: '', edited: new Date().toISOString(),
    };
    past.rows = [row, ...past.rows.filter(x => x.id !== id)]; past.shops = buildShops(past.rows); savePast();
  }

  /* ── 食事の写真 ── */
  const PHOTO_SIDE = 1600;   // 長い辺。Notion で見るには十分で、送るのも速い
  // 端末で縮めて JPEG にする（撮影場所などの情報も、ここで消える）
  function shrink(file) {
    return new Promise((ok, ng) => {
      const u = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, PHOTO_SIDE / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.85));
      };
      im.onerror = () => { URL.revokeObjectURL(u); ng(new Error('この写真は読み込めませんでした')); };
      im.src = u;
    });
  }
  async function shrinkAll(files) {
    const out = [];
    for (const f of files) { try { out.push(await shrink(f)); } catch (e) { ctx.toast(e.message); } }
    return out;
  }
  // 1枚ずつ送る。送れなかった写真を返す
  async function sendPhotos(id, photos, progress) {
    const left = [];
    for (let i = 0; i < photos.length; i++) {
      progress && progress(i + 1, photos.length);
      try {
        const r = await ctx.call('shop-sync', { mode: 'photo', id, type: 'image/jpeg', data: photos[i].split(',')[1] });
        if (!r || !r.ok) throw new Error();
      } catch (e) { left.push(photos[i]); }
    }
    return left;
  }

  // 「追加」に食べログのリンクを貼ったとき
  function renderAdd(el, text, hooks) {
    const { url, name } = parseShare(text);
    if (!url) {
      el.innerHTML = '<div class="banner bad">食べログのお店のページのリンクではないようです。お店のページを開いて、共有かリンクのコピーからもう一度お試しください。</div>';
      return;
    }
    const wish = findShop(wishes, url, '');
    renderForm(el, { url, name, wish, text }, hooks);
    if (!loaded) load();
  }

  /* お店の登録画面（「追加」と「食事処」タブで同じものを使う）。
     init = { url, name, station, place, genres, wish（行きたい店の写し）, status, text（貼ったままの文） } */
  const NONE = '特になし';
  const TIMES = Array.from({ length: 48 }, (_, i) => `${String(i >> 1).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
  function renderForm(el, init, hooks) {
    const wish = init.wish || null;
    const known = findShop(past.shops, init.url, init.name) || {};
    const pick = k => init[k] || (wish && wish[k]) || known[k] || '';
    const list = k => [init[k], wish && wish[k], known[k]].find(a => a && a.length) || [];
    const now = nowLocal(), half = now.slice(11, 14) + (now.slice(14) < '30' ? '00' : '30');   // 時刻は30分刻み。今の時刻は切り下げる
    const v = {
      name: pick('name'), url: pick('url'), station: pick('station'), place: pick('place'), genres: list('genres').join('、'),
      date: now.slice(0, 10), start: half, end: '', event: '', event_name: '', people: '智也', price: '', food: '', review: '', talk: '', reason: '',
    };
    let status = init.status || '行った', force = false, visitInfo = null, photos = [];
    const $ = s => el.querySelector(s);
    const collect = () => el.querySelectorAll('[data-f]').forEach(i => { v[i.dataset.f] = i.value.trim(); });
    const text = (k, label, ph) => `<label class="f">${label}<input type="text" data-f="${k}" value="${esc(v[k])}" placeholder="${ph || ''}"></label>`;
    const area = (k, label, ph) => `<label class="f">${label}<textarea class="short" data-f="${k}" placeholder="${ph || ''}">${esc(v[k])}</textarea></label>`;
    const fillOptions = () => {
      const st = $('.shop-stations'), ev = $('[data-f="event"]');
      if (st) st.innerHTML = (shopOpts.station || []).map(o => `<option value="${esc(o)}">`).join('');
      if (ev) { const cur = ev.value || v.event; ev.innerHTML = '<option value="">（なし）</option>' + (shopOpts.event || []).map(o => `<option${cur === o ? ' selected' : ''}>${esc(o)}</option>`).join(''); }
    };
    // 終了は、開始の30分後から順に並べる（日をまたぐ分は「翌」を付ける）
    const fillTimes = () => {
      const st = $('[data-f="start"]'), en = $('[data-f="end"]');
      if (!st) return;
      const opt = (t, cur, label) => `<option value="${t}"${t === cur ? ' selected' : ''}>${label || t}</option>`;
      st.innerHTML = opt('', v.start, '（なし）') + TIMES.map(t => opt(t, v.start)).join('');
      const i = TIMES.indexOf(v.start), order = i < 0 ? TIMES : [...TIMES.slice(i + 1), ...TIMES.slice(0, i)];
      if (v.end === v.start) v.end = '';
      en.innerHTML = opt('', v.end, '（なし）') + order.map(t => opt(t, v.end, i >= 0 && t < v.start ? '翌 ' + t : t)).join('');
      st.onchange = () => { v.start = st.value; v.end = en.value; fillTimes(); };
    };
    const drawPhotos = () => {
      const b = $('.photo-list');
      if (b) b.innerHTML = photos.map((p, i) => `<span class="photo"><img src="${p}" alt="写真${i + 1}"><button data-del="${i}" aria-label="写真${i + 1}を外す">×</button></span>`).join('');
    };
    const draw = () => {
      const went = status === '行った', auto = shopNo(v.url) ? '空なら、毎朝の取り込みで埋まります' : '';
      el.innerHTML = `
        ${wish ? `<div class="banner">行きたい店に入っています：<b>${esc(wish.name)}</b>。「行った」で登録すると、そのページが訪問記録になります。</div>` : ''}
        <div class="banner shop-visits" hidden></div>
        <div class="card shop-history" hidden></div>
        <div class="card form">
          <div class="seg shop-status"><button data-s="行きたい" class="${went ? '' : 'on'}">行きたい</button><button data-s="行った" class="${went ? 'on' : ''}">行った</button></div>
          ${text('name', '店名', auto)}
          <label class="f">最寄り駅<input type="text" data-f="station" list="shop-stations" value="${esc(v.station)}" placeholder="${auto}"></label>
          <datalist id="shop-stations" class="shop-stations"></datalist>
          ${went ? `
          <label class="f">日付<input type="date" data-f="date" value="${esc(v.date)}"></label>
          <div class="two">
            <label class="f">開始<select data-f="start"></select></label>
            <label class="f">終了<select data-f="end"></select></label>
          </div>
          <div class="f">${text('event_name', 'イベント名')}
            <div class="chips shop-meals">${['朝食', '昼食', '夕食'].map(m => `<button class="chip" data-meal="${m}">${m}</button>`).join('')}</div></div>
          <div class="two">
            <label class="f">イベント種<select data-f="event"></select></label>
            <label class="f">価格<input type="number" data-f="price" inputmode="numeric" value="${esc(v.price)}"></label>
          </div>
          ${text('food', '食事内容')}
          <div class="f photo-pick"><label class="ghost">写真を選ぶ<input type="file" accept="image/*" multiple></label><div class="photo-list"></div></div>
          ${text('people', '参加者')}
          ${area('review', '店の評価', `空なら「${NONE}」`)}
          ${area('talk', 'トーク', `空なら「${NONE}」`)}`
          : area('reason', 'きっかけ', '誰に勧められたか、何で知ったか など')}
          ${text('place', '場所', '駅徒歩3分 など')}
          ${text('genres', 'ジャンル（「、」で区切る）', auto)}
          <label class="f">リンク<input type="url" data-f="url" value="${esc(v.url)}" placeholder="なくても登録できます"></label>
          <div class="form-actions">
            <button class="ghost shop-cancel">やめる</button>
            <button class="primary shop-save">${force ? 'それでも登録' : 'Notionに登録'}</button>
          </div>
        </div>`;
      fillOptions(); fillTimes();
      $('.shop-status').onclick = e => { const b = e.target.closest('[data-s]'); if (!b || b.dataset.s === status) return; collect(); status = b.dataset.s; force = false; draw(); };
      const meals = $('.shop-meals');
      if (meals) meals.onclick = e => { const b = e.target.closest('[data-meal]'); if (b) $('[data-f="event_name"]').value = b.dataset.meal; };
      if (went) {
        drawPhotos();
        $('.photo-pick input').onchange = async e => {
          const files = [...e.target.files], btn = $('.shop-save'); e.target.value = '';
          btn.disabled = true;
          photos.push(...await shrinkAll(files)); btn.disabled = false; drawPhotos();
        };
        $('.photo-list').onclick = e => { const b = e.target.closest('[data-del]'); if (b) { e.preventDefault(); photos.splice(b.dataset.del, 1); drawPhotos(); } };
      }
      $('.shop-cancel').onclick = () => hooks.onCancel && hooks.onCancel();
      $('.shop-save').onclick = save;
      showVisits();
    };
    function showVisits() {
      const b = $('.shop-visits');
      if (!b || !visitInfo) return;
      if (visitInfo.visits) b.innerHTML = `このお店には${esc(visitInfo.visits)}回行っています${visitInfo.last_visit ? `（最後は${esc(visitInfo.last_visit)}）` : ''}　<button class="linklike shop-hist">これまでの記録を見る</button>`;
      else if (visitInfo.wish && !wish) b.innerHTML = `行きたい店に入っています：<b>${esc(visitInfo.wish.name)}</b>`;
      else return;
      b.hidden = false;
      const h = b.querySelector('.shop-hist');
      if (h) h.onclick = async () => {
        const box = $('.shop-history');
        if (!box.hidden) { box.hidden = true; h.textContent = 'これまでの記録を見る'; return; }
        h.disabled = true; h.textContent = '読み込み中…';
        if (!past.rows.length) await syncPast();
        const s = findShop(past.shops, canonical(v.url) || v.url, v.name);
        if (!el.contains(box)) return;
        h.disabled = false;
        if (!s || !(s.visits || []).length) { h.textContent = 'これまでの記録を見る'; ctx.toast('記録を読み込めませんでした'); return; }
        h.textContent = '記録を閉じる'; box.innerHTML = visitsHtml(s.visits, true); box.hidden = false; loadDetails(s.visits);
      };
    }
    function buildItem() {
      const link = canonical(v.url) || v.url || null;
      const item = {
        url: link, status, name: v.name || null, station: v.station || null, place: v.place || null,
        genres: v.genres.split(/[、,，]/).map(s => s.trim()).filter(Boolean),
      };
      if (status !== '行った') return Object.assign(item, { reason: v.reason || null });
      if (wish) item.wish_id = wish.id;
      // 終了が開始より早いときは、日をまたいだものとして翌日にする
      let endDay = v.date;
      if (v.start && v.end && v.end < v.start) { const d = new Date(v.date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); endDay = d.toISOString().slice(0, 10); }
      const at = (d, t) => `${d}T${t}:00+09:00`;
      return Object.assign(item, {
        date: v.date ? (v.start ? at(v.date, v.start) : v.date) : null,
        date_end: v.date && v.start && v.end && v.end !== v.start ? at(endDay, v.end) : null,
        event: v.event || null, event_name: v.event_name || null, people: v.people || null,
        price: v.price ? Number(v.price) : null, food: v.food || null, review: v.review || NONE, talk: v.talk || NONE,
      });
    }
    async function save() {
      const btn = $('.shop-save');
      if (btn.disabled) return;
      collect();
      if (v.url && !/^https?:\/\//i.test(v.url)) { ctx.toast('リンクは https:// から入れてください'); return; }
      if (!v.name && !shopNo(v.url)) { ctx.toast('店名を入れてください'); return; }
      if (status === '行った' && !v.date) { ctx.toast('日付を入れてください'); return; }
      if (status === '行った' && v.end && !v.start) { ctx.toast('終了を入れるときは、開始も入れてください'); return; }
      const item = buildItem();
      const input = String(init.text || v.url || v.name).slice(0, 2000);
      btn.disabled = true; btn.textContent = '登録中…';
      try {
        const r = await ctx.call('shop-sync', { mode: 'create', item, force, input });
        if (r.duplicate) { force = true; draw(); const b = $('.shop-visits'); b.innerHTML = `すでに行きたい店に入っています：<b>${esc(r.duplicate.name)}</b>`; b.hidden = false; return; }
        if (r.error) throw new Error(r.message || r.error);
        if (r.item) { wishes = wishes.filter(w => w.id !== r.item.id); if (!r.item.removed) wishes = [r.item, ...wishes]; saveCache(); }
        if (status === '行った') {
          rememberVisit(item, r.item && r.item.id); showStatus(status);
          if (photos.length && r.item) { await savePhotos(r.item); return; }
        }
        showStatus(status);
        ctx.toast(status === '行った' ? 'Eat Outに訪問記録を作りました' : '行きたい店としてEat Outに登録しました');
        hooks.onCreated && hooks.onCreated(r.item);
      } catch (e) {
        // 受け箱に回せるのは、食べログの行きたい店（場所の記入なし）だけ。毎朝の取り込みは、食べログ以外のお店や、行きたい店の場所・イベント名・トークなどの欄を扱わないため。
        // それ以外は、入力を画面に残して、もう一度押せるようにする
        if (status === '行きたい' && shopNo(item.url) && !item.place) {
          try {
            const { data, error } = await ctx.sb.from('shelf_inbox').insert({ kind: 'shop', input, url: item.url, title_hint: item.name, preset: item }).select().single();
            if (error) throw error;
            pending = [data, ...pending]; saveCache(); showStatus(status);
            ctx.toast('今はNotionにつながらないので、取り込み待ちに入れました。毎朝の取り込みで登録されます');
            hooks.onQueued && hooks.onQueued(data);
            return;
          } catch (e2) {}
        }
        ctx.toast('登録できませんでした：' + (e.message || e));
        btn.disabled = false; btn.textContent = force ? 'それでも登録' : 'Notionに登録';
      }
    }
    // 記録ができたあとに写真を送る。送れなかった分だけやり直せる（記録は作り直さない）
    async function savePhotos(made) {
      const btn = $('.shop-save');
      photos = await sendPhotos(made.id, photos, (i, n) => { if (btn) btn.textContent = `写真を保存中 ${i}/${n}…`; });
      if (!photos.length) { ctx.toast('Eat Outに訪問記録と写真を保存しました'); hooks.onCreated && hooks.onCreated(made); return; }
      el.innerHTML = `<div class="card"><div class="banner bad">訪問記録はできましたが、写真${photos.length}枚を保存できませんでした。</div><div class="photo-list"></div>
        <div class="form-actions"><button class="ghost photo-skip">写真なしで終える</button><button class="primary shop-save">写真をもう一度送る</button></div></div>`;
      $('.photo-list').innerHTML = photos.map(p => `<span class="photo"><img src="${p}" alt=""></span>`).join('');
      window.scrollTo(0, 0);
      $('.photo-skip').onclick = () => hooks.onCreated && hooks.onCreated(made);
      $('.shop-save').onclick = e => { e.target.disabled = true; $('.photo-skip').disabled = true; savePhotos(made); };
    }
    if (known.count) visitInfo = { visits: known.count, last_visit: known.last };
    draw();
    loadOptions().then(fillOptions);
    if (shopNo(v.url)) ctx.call('shop-sync', { mode: 'visits', url: canonical(v.url) }).then(r => { if (r && !r.error && (r.visits || !visitInfo)) { visitInfo = r; showVisits(); } }).catch(() => {});
  }

  /* 「食事処」タブの「＋ 記録する」。お店を選ぶ（過去のお店・行きたい店・リンク・店名）→ 登録画面
     host = { el（画面を出す場所）, onOpen, onClose（やめた・登録したあと） } */
  function openForm(host, init) {
    host.onOpen && host.onOpen();
    renderForm(host.el, init, { onCancel: host.onClose, onCreated: host.onClose, onQueued: host.onClose });
    window.scrollTo(0, 0);
  }
  function openPicker(host) {
    const el = host.el;
    host.onOpen && host.onOpen();
    el.innerHTML = `
      <div class="card">
        <h3>お店を選ぶ</h3>
        <div class="toolbar"><input type="search" class="pick-q" placeholder="店名か駅でさがす・リンクを貼る" enterkeyhint="go" autocomplete="off"></div>
        <div class="pick-msg muted"></div>
        <div class="list pick-list"></div>
        <div class="form-actions"><button class="ghost pick-cancel">やめる</button><button class="primary pick-new" hidden></button></div>
      </div>`;
    const $ = s => el.querySelector(s), q = $('.pick-q');
    let hits = [], state = '';
    const draw = () => {
      const t = q.value.trim(), isLink = /https?:\/\//i.test(t), n = norm(t);
      const all = [...wishes.filter(w => w.name).map(w => ({ wish: w, name: w.name, station: w.station, genres: w.genres })), ...past.shops.filter(s => !findShop(wishes, s.url, s.name))];
      hits = isLink ? [] : all.filter(s => !n || norm([s.name, s.station, s.place, (s.genres || []).join(' ')].join(' ')).includes(n)).slice(0, n ? 20 : 8);
      $('.pick-list').innerHTML = hits.map((s, i) => `<button class="row" data-i="${i}"><div style="min-width:0;flex:1">
        <div class="t">${esc(s.name)}</div>
        <div class="a">${esc([s.wish ? '行きたい店' : `${s.count}回${s.last ? `・最後は${s.last}` : ''}`, s.station].filter(Boolean).join(' ・ '))}</div></div></button>`).join('');
      $('.pick-msg').textContent = state;
      const b = $('.pick-new');
      b.hidden = !t; b.textContent = isLink ? 'このリンクで入力' : `「${t.length > 14 ? t.slice(0, 14) + '…' : t}」を新しく入力`;
    };
    const go = () => {
      const t = q.value.trim();
      if (!t) return;
      const m = t.match(/https?:\/\/[^\s"'<>）)]+/i);
      if (!m) { const w = findShop(wishes, null, t); openForm(host, { name: w ? '' : t, wish: w, text: t }); return; }
      let { url, name } = parseShare(t);
      if (isShopLink(t) && !url) { ctx.toast('食べログのお店のページのリンクを貼ってください'); return; }
      if (!url) { url = m[0]; name = t.slice(0, m.index).replace(/\s+/g, ' ').trim(); }
      openForm(host, { url, name, wish: findShop(wishes, url, ''), text: t });
    };
    q.oninput = draw;
    // 変換を確定する Enter では進めない
    q.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } };
    $('.pick-new').onclick = go;
    $('.pick-cancel').onclick = host.onClose;
    $('.pick-list').onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const s = hits[b.dataset.i]; openForm(host, s.wish ? { wish: s.wish } : s); };
    if (!past.rows.length) state = '行ったお店を読み込み中…';
    draw(); q.focus();
    if (!loaded) load().then(() => { if (el.contains(q)) draw(); });
    syncPast().then(ok => { if (!el.contains(q)) return; state = ok || past.shops.length ? '' : '行ったお店を読み込めませんでした。リンクか店名からは入力できます。'; draw(); });
  }

  /* ── お店タブ ── */
  let tabEl = null, tabHost = null;
  // 一覧の「行った・行きたい」を切り替える。登録したあとも、登録したほうを出す
  function showStatus(s) {
    if (view === s) return;
    view = s; filt.q = filt.station = filt.genre = ''; shown = PAGE; openName = null;
    if (tabEl) tabEl.querySelector('.shop-q').value = '';
  }
  function mountTab(el) {
    tabEl = el;
    el.innerHTML = `
      <button class="primary shop-new">＋ 記録する</button>
      <div class="shop-entry"></div>
      <div class="kind-tabs shop-view"></div>
      <div class="toolbar">
        <input type="search" class="shop-q" placeholder="店名・駅・ジャンルなどで検索" enterkeyhint="search" autocomplete="off">
        <button class="icon-btn shop-reload" title="Notionから取り直す" aria-label="Notionから取り直す">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
        </button>
      </div>
      <div class="filters"><select class="shop-station"></select><select class="shop-genre"></select>
        <select class="shop-sort" hidden><option value="last">最近行った順</option><option value="count">回数が多い順</option></select></div>
      <div class="shop-pending"></div>
      <div class="count-line"><span class="shop-count"></span></div>
      <div class="list shop-list"></div>
      <input type="file" class="shop-photo" accept="image/*" multiple hidden>`;
    const $ = s => el.querySelector(s);
    const entry = $('.shop-entry');
    tabHost = {
      el: entry,
      onOpen: () => { $('.shop-new').hidden = true; },
      onClose: () => { entry.innerHTML = ''; $('.shop-new').hidden = false; render(); },
    };
    $('.shop-new').onclick = () => openPicker(tabHost);
    $('.shop-view').onclick = e => {
      const b = e.target.closest('[data-v]');
      if (!b || b.dataset.v === view) return;
      showStatus(b.dataset.v); render();
    };
    $('.shop-sort').onchange = e => { filt.sort = e.target.value; shown = PAGE; renderList(); };
    // 「写真を足す」：選んだ写真を、その訪問のページに送る
    let photoFor = null;
    $('.shop-photo').onchange = async e => {
      const files = [...e.target.files], id = photoFor; e.target.value = '';
      if (!files.length || !id) return;
      ctx.toast('写真を保存しています…');
      const ph = await shrinkAll(files);
      if (!ph.length) return;
      const left = await sendPhotos(id, ph);
      details.delete(id); loadDetails([{ id }]);
      ctx.toast(left.length ? `写真${left.length}枚を保存できませんでした。その写真だけ、もう一度お試しください` : `写真${ph.length}枚をNotionに保存しました`);
    };
    $('.shop-q').oninput = e => { filt.q = e.target.value; shown = PAGE; renderList(); };
    $('.shop-station').onchange = e => { filt.station = e.target.value; shown = PAGE; renderList(); };
    $('.shop-genre').onchange = e => { filt.genre = e.target.value; shown = PAGE; renderList(); };
    $('.shop-reload').onclick = async () => {
      const b = $('.shop-reload');
      if (b.classList.contains('spin')) return;
      b.classList.add('spin');
      details.clear();
      const ok = await syncPast(true);
      if (ok) await load();
      ctx.toast(ok ? `Notionから取り直しました（行ったお店${past.shops.length}軒・行きたい店${wishes.length}件）` : '取り直せませんでした');
      render(); openDetails(); b.classList.remove('spin');
    };
    el.onclick = async e => {
      const o = e.target.closest('[data-open]'), ag = e.target.closest('[data-again]'), ph = e.target.closest('[data-photo]');
      if (o) { openName = openName === o.dataset.open ? null : o.dataset.open; renderList();
        openDetails();
        return;
      }
      if (ag) { const s = past.shops.find(x => x.name === ag.dataset.again); if (s) openForm(tabHost, s); return; }
      if (ph) { photoFor = ph.dataset.photo; $('.shop-photo').click(); return; }
      if (e.target.closest('.shop-more')) { shown += PAGE; renderList(); return; }
      const v = e.target.closest('[data-visited]'), d = e.target.closest('[data-drop]'), t = e.target.closest('[data-retry]');
      if (v) {
        const w = wishes.find(x => x.id === v.dataset.visited);
        if (w) openForm(tabHost, { wish: w });
      } else if (d) {
        if (!confirm('この取り込み待ちを取り消しますか？')) return;
        const { error } = await ctx.sb.from('shelf_inbox').delete().eq('id', d.dataset.drop).neq('status', 'done');
        if (error) { ctx.toast('取り消せませんでした：' + error.message); return; }
        pending = pending.filter(r => r.id !== d.dataset.drop); saveCache(); render(); ctx.toast('取り消しました');
      } else if (t) {
        const { data, error } = await ctx.sb.from('shelf_inbox').update({ status: 'pending', error: null, processed_at: null }).eq('id', t.dataset.retry).select().single();
        if (error) { ctx.toast('やり直せませんでした：' + error.message); return; }
        pending = pending.map(r => r.id === data.id ? data : r); saveCache(); render(); ctx.toast('次の取り込みでもう一度登録します');
      }
    };
  }

  // 控えを出したまま、裏で Notion の変更を取り込む。変わった分があれば描き直す
  function refresh() {
    const b = tabEl.querySelector('.shop-reload');
    if (b.classList.contains('spin')) return;
    b.classList.add('spin');
    syncPast(false, () => { render(); openDetails(); }).then(ok => {
      b.classList.remove('spin');
      if (!ok) { ctx.toast('Notionの変更を確認できませんでした。前に読み込んだ内容を出しています'); if (!past.rows.length) renderList(); }
    });
  }
  // 開いているお店の、まだ読んでいない中身を読む
  function openDetails() {
    if (!openName) return;
    const s = view === '行った' && past.shops.find(x => x.name === openName);
    if (view === '行った' ? s : wishes.some(w => w.id === openName)) loadDetails(s ? s.visits : [{ id: openName }]);
  }
  async function show() {
    if (!tabEl) return;
    readCache();
    refresh();
    render();
    await load();
    // 取り込みでページができたのに写しにまだないものは、1件ずつ取り直す
    const miss = pending.filter(r => r.status === 'done' && r.notion_page_id && !wishes.some(w => w.id === r.notion_page_id));
    for (const r of miss.slice(0, 5)) {
      try { const x = await ctx.call('shop-sync', { mode: 'page', id: r.notion_page_id }); if (x && x.item && !x.item.removed) wishes = [x.item, ...wishes.filter(w => w.id !== x.item.id)]; } catch (e) {}
    }
    saveCache();
    render();
  }

  function render() { if (!tabEl) return; renderView(); renderFilters(); renderPending(); renderList(); }

  function renderView() {
    tabEl.querySelector('.shop-view').innerHTML = [['行った', past.shops.length], ['行きたい', wishes.length]]
      .map(([v, n]) => `<button data-v="${v}" class="${v === view ? 'on' : ''}">${v}${n ? ` ${n}` : ''}</button>`).join('');
    tabEl.querySelector('.shop-sort').hidden = view !== '行った';
  }

  function renderFilters() {
    const src = view === '行った' ? past.shops : wishes;
    const $ = s => tabEl.querySelector(s);
    const count = key => { const m = new Map(); for (const w of src) for (const v of key(w)) m.set(v, (m.get(v) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja')); };
    const st = count(w => w.station ? [w.station] : []), gn = count(w => w.genres || []);
    if (filt.station && !st.some(([n]) => n === filt.station)) filt.station = '';
    if (filt.genre && !gn.some(([n]) => n === filt.genre)) filt.genre = '';
    $('.shop-station').innerHTML = `<option value="">最寄り駅（すべて）</option>` + st.map(([n, c]) => `<option value="${esc(n)}"${n === filt.station ? ' selected' : ''}>${esc(n)}（${c}）</option>`).join('');
    $('.shop-genre').innerHTML = `<option value="">ジャンル（すべて）</option>` + gn.map(([n, c]) => `<option value="${esc(n)}"${n === filt.genre ? ' selected' : ''}>${esc(n)}（${c}）</option>`).join('');
  }

  function renderPending() {
    const rows = pending.filter(r => r.status !== 'done');
    const el = tabEl.querySelector('.shop-pending');
    if (!rows.length) { el.innerHTML = ''; return; }
    const label = r => r.status === 'pending' ? '取り込み待ち（毎朝の取り込みでNotionに登録します）'
      : r.status === 'failed' ? '登録できませんでした' + (r.error ? '：' + r.error : '')
      : 'Notionに登録済み。もうすぐ一覧に並びます';
    el.innerHTML = `<div class="inbox card"><span class="lbl-mono">取り込み待ち　${rows.length}</span>
      ${rows.map(r => `<div class="inbox-row ${esc(r.status)}">
        <div style="min-width:0;flex:1"><div class="t">${esc(r.title_hint || r.url || r.input)}</div>
          ${r.preset && r.preset.reason ? `<div class="a">${esc(r.preset.reason)}</div>` : ''}
          <div class="a ${r.status === 'failed' ? 'bad' : ''}">${esc(label(r))}</div></div>
        <div class="btn-col">${r.status === 'failed' ? `<button class="ghost sm" data-retry="${esc(r.id)}">もう一度</button>` : ''}
          ${r.status === 'done' ? '' : `<button class="ghost sm" data-drop="${esc(r.id)}">${r.status === 'pending' ? '取り消す' : '消す'}</button>`}</div></div>`).join('')}</div>`;
  }

  /* ── ページの中身（Notion の項目と、本文・写真） ── */
  const details = new Map();              // id → { at, page（まだなら null） }
  const DETAIL_TTL = 45 * 60e3, DETAIL_MAX = 5;   // 写真の URL は1時間ほどで切れるので、その前に取り直す。いちどに読むのは5ページまで
  const fresh = id => { const d = details.get(id); return d && Date.now() - d.at < DETAIL_TTL ? d : null; };
  // 新しいほうから5回分をまとめて読む。残りは「写真・本文を見る」を押したとき
  async function loadDetails(visits) {
    const ids = visits.slice(0, DETAIL_MAX).map(v => v.id).filter(id => { const d = id && fresh(id); return id && (!d || (d.page && d.page.error)); });   // 読めなかったページは、開き直すとやり直す
    if (!ids.length) return;
    ids.forEach(id => details.set(id, { at: Date.now(), page: null })); redrawVisits(ids);
    let pages = [];
    try { pages = (await ctx.call('shop-sync', { mode: 'detail', ids })).pages || []; } catch (e) {}
    for (const id of ids) details.set(id, { at: Date.now(), page: pages.find(p => p.id === id) || { id, error: 'Notionから読み込めませんでした' } });
    redrawVisits(ids);
  }
  // 画面に出ているその訪問だけを描き直す（登録画面の中と一覧の両方）
  function redrawVisits(ids) {
    document.querySelectorAll('.visit[data-visit]').forEach(n => { if (ids.includes(n.dataset.visit)) { const v = shownVisits.get(n.dataset.visit); if (v) n.outerHTML = visitHtml(v, n.dataset.plain === '1'); } });
  }
  const shownVisits = new Map();
  const visitsHtml = (visits, plain) => visits.map(v => { shownVisits.set(v.id, v); return visitHtml(v, plain); }).join('');
  const has = t => t && t !== NONE;
  const isWeb = u => /^https?:\/\//i.test(u || '');
  // Notion の日時を日本時間で「2026-12-28 17:00〜19:00」の形にする
  function when(v) {
    const jst = s => new Date(new Date(s).getTime() + 9 * 3600e3).toISOString();
    if (!v.start || v.start.length <= 10) return v.day || v.start || '';
    const a = jst(v.start), b = v.end && v.end.length > 10 ? jst(v.end) : '';
    return `${a.slice(0, 10)} ${a.slice(11, 16)}${b ? `〜${b.slice(0, 10) !== a.slice(0, 10) ? '翌 ' : ''}${b.slice(11, 16)}` : ''}`;
  }
  // 写真は重いので、「写真を見る」を押した回だけ出す
  const photosOpen = new Set();
  function bodyHtml(blocks, photos) {
    return (blocks || []).map(b => b.t === 'image' ? (photos && isWeb(b.url) ? `<a href="${esc(b.url)}" target="_blank" rel="noopener"><img src="${esc(b.url)}" alt="写真" loading="lazy" referrerpolicy="no-referrer"></a>` : '')
      : b.t === 'link' ? (isWeb(b.url) ? `<p><a href="${esc(b.url)}" target="_blank" rel="noopener">${esc(b.url)}</a></p>` : '')
      : `<p${b.t === 'head' ? ' class="head"' : ''}>${b.t === 'item' ? '・' : ''}${esc(b.text)}</p>`).join('');
  }
  // plain：登録画面の中で見せるとき（「写真を足す」を出さない）
  function visitHtml(v0, plain) {
    const d = fresh(v0.id), page = d && d.page, v = page && !page.error ? Object.assign({}, v0, page) : v0;
    const line = (k, t) => has(t) ? `<div class="a">${k}：${esc(t)}</div>` : '';
    const showing = photosOpen.has(v0.id), body = page ? bodyHtml(page.blocks, showing) : '';
    const n = page ? (page.blocks || []).filter(b => b.t === 'image' && isWeb(b.url)).length : 0;
    return `<div class="visit" data-visit="${esc(v.id)}" data-plain="${plain ? 1 : 0}">
      <div class="t">${esc(when(v))}${v.event_name ? `　${esc(v.event_name)}` : ''}${v.price != null ? `　<span class="num">${Number(v.price).toLocaleString()}円</span>` : ''}</div>
      ${line('イベント種', v.event)}${line('食事', v.food)}${line('評価', v.review)}${line('トーク', v.talk)}${line('参加者', v.people)}${line('きっかけ', v.reason)}${line('最寄り駅', v.station)}${line('場所', v.place)}${line('ジャンル', (v.genres || []).join('・'))}
      ${body ? `<div class="visit-body">${body}</div>` : ''}
      ${d && !page ? '<div class="a">Notionから読み込み中…</div>' : page && page.error ? `<div class="a bad">${esc(page.error)}</div>` : ''}
      <div class="btn-row">${d ? '' : `<button class="ghost sm" data-detail="${esc(v.id)}">写真・本文を見る</button>`}
        ${n ? `<button class="ghost sm" data-pics="${esc(v.id)}">${showing ? '写真を閉じる' : `写真を見る（${n}枚）`}</button>` : ''}
        ${plain ? '' : `<button class="ghost sm" data-photo="${esc(v.id)}">写真を足す</button>`}
        <a class="ghost sm" href="https://www.notion.so/${esc(String(v.id).replace(/-/g, ''))}" target="_blank" rel="noopener">Notion</a></div></div>`;
  }
  // 「追加」タブの登録画面でも効くように、画面全体で受ける
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-detail],[data-pics]');
    if (!b) return;
    e.preventDefault();
    const id = b.dataset.detail || b.dataset.pics;
    if (b.dataset.pics && photosOpen.has(id)) photosOpen.delete(id); else photosOpen.add(id);
    if (fresh(id)) redrawVisits([id]); else loadDetails([{ id }]);   // 時間がたって写真の URL が切れていたら取り直す
  });

  // 「行った」の一覧。お店を押すと、1回ごとの記録が開く
  function renderPast() {
    const q = norm(filt.q), el = tabEl.querySelector('.shop-list');
    const text = s => norm([s.name, s.station, s.place, (s.genres || []).join(' '), ...(s.visits || []).flatMap(v => [v.food, v.review, v.talk, v.event_name, v.people])].join(' '));
    const list = past.shops.filter(s => (!filt.station || s.station === filt.station) && (!filt.genre || (s.genres || []).includes(filt.genre)) && (!q || text(s).includes(q)));
    const byLast = (a, b) => String(b.last || '').localeCompare(String(a.last || ''));
    list.sort(filt.sort === 'count' ? (a, b) => b.count - a.count || byLast(a, b) : byLast);
    tabEl.querySelector('.shop-count').textContent = `行ったお店 ${list.length}${list.length !== past.shops.length ? ` / ${past.shops.length}` : ''}軒`;
    if (!list.length) { el.innerHTML = `<div class="empty">${pastLoading ? '読み込み中…（はじめは10秒ほどかかります）' : past.shops.length ? '条件に合うお店はありません' : 'まだ記録がありません'}</div>`; return; }
    el.innerHTML = list.slice(0, shown).map(s => {
      const open = s.name === openName;
      return `<div class="row shop-row past-row">
        <button class="past-head" data-open="${esc(s.name)}" aria-expanded="${open}">
          <div class="t">${esc(s.name)}</div>
          <div class="a">${esc([`${s.count}回`, s.last && `最後は${s.last}`, s.station, (s.genres || []).join('・')].filter(Boolean).join(' ・ '))}</div>
        </button>
        <div class="btn-col"><button class="ghost sm" data-again="${esc(s.name)}">また記録</button></div>
        ${open ? `<div class="visits">${s.url && /^https?:/i.test(s.url) ? `<a class="ghost sm" href="${esc(s.url)}" target="_blank" rel="noopener">お店のページ</a>` : ''}${visitsHtml(s.visits || [])}</div>` : ''}
      </div>`;
    }).join('') + (list.length > shown ? `<button class="ghost shop-more">もっと見る（あと${list.length - shown}軒）</button>` : '');
  }

  function renderList() {
    if (view === '行った') { renderPast(); return; }
    const q = norm(filt.q);
    const list = wishes.filter(w =>
      (!filt.station || w.station === filt.station) &&
      (!filt.genre || (w.genres || []).includes(filt.genre)) &&
      (!q || norm([w.name, w.station, w.place, w.reason, (w.genres || []).join(' ')].join(' ')).includes(q)));
    tabEl.querySelector('.shop-count').textContent = `行きたい店 ${list.length}${list.length !== wishes.length ? ` / ${wishes.length}` : ''}件`;
    const el = tabEl.querySelector('.shop-list');
    if (!wishes.length) {
      el.innerHTML = `<div class="empty">${loaded ? 'まだ行きたい店はありません。「＋ 記録する」か、「追加」に食べログのリンクを貼ると登録できます。' : '読み込み中…'}</div>`;
      return;
    }
    el.innerHTML = list.map(w => `<div class="row shop-row past-row">
      <button class="past-head" data-open="${esc(w.id)}" aria-expanded="${w.id === openName}">
        <div class="t">${esc(w.name || '（店名は取り込み待ち）')}</div>
        <div class="a">${esc([w.station, (w.genres || []).join('・'), w.place].filter(Boolean).join(' ・ '))}</div>
        ${w.reason ? `<div class="a">きっかけ：${esc(w.reason)}</div>` : ''}
      </button>
      <div class="btn-col">
        ${w.url ? `<a class="ghost sm" href="${esc(w.url)}" target="_blank" rel="noopener">食べログ</a>` : ''}
        ${w.notion_url ? `<a class="ghost sm" href="${esc(w.notion_url)}" target="_blank" rel="noopener">Notion</a>` : ''}
        <button class="ghost sm" data-visited="${esc(w.id)}">行った</button>
      </div>
      ${w.id === openName ? `<div class="visits">${visitsHtml([{ id: w.id }])}</div>` : ''}</div>`).join('') || '<div class="empty">条件に合うお店はありません</div>';
  }

  root.BooksShops = {
    init(c) { ctx = c; readCache(); },
    clear() { try { [CACHE_KEY, PAST_KEY].forEach(k => localStorage.removeItem(k)); } catch (e) {} },   // ログアウトするとき
    isShopLink, parseShare, canonical, renderAdd, mountTab, show, load,
  };
})(typeof self !== 'undefined' ? self : this);
