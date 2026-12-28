/* お店（食事処）。本体 index.html の「食事処」タブと、「追加」に食べログのリンクを貼ったときの登録画面。
   正本は Notion の「Eat Out & Space Log」。行きたい店の写しは shop_items（shop-sync が書く）。
   「食事処」の「＋ 記録する」では、行ったことのあるお店・リンク（食べログ以外も）・店名から選んで登録する。登録は shop-sync がその場で Eat Out にページを作る。
   Supabase のサーバーからは食べログが読めないので、食べログのお店の空の店名・ジャンル・最寄り駅は毎朝の取り込みが食べログを開いて埋める。
   食べログの行きたい店だけは、Notion につながらないとき shelf_inbox（kind = 'shop'）に入れ、毎朝の取り込みがページを作る。
   BooksShops.init(ctx) で使う。ctx = { sb, call(name, body), toast(msg) } */
(function (root) {
  const norm = s => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const CACHE_KEY = 'shopsCache';
  let ctx = null, wishes = [], pending = [], loaded = false, loading = null;
  const filt = { q: '', station: '', genre: '' };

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
  const PAST_KEY = 'shopsPast', PAST_TTL = 12 * 3600e3;
  let past = (() => { try { return JSON.parse(localStorage.getItem(PAST_KEY) || 'null') || { at: 0, shops: [] }; } catch (e) { return { at: 0, shops: [] }; } })();
  let pastLoading = null;
  function savePast() { try { localStorage.setItem(PAST_KEY, JSON.stringify(past)); } catch (e) {} }
  // 端末の控えが古いときだけ取り直す。読めなくても、リンクや店名からの入力はできる
  function loadPast() {
    if (Date.now() - past.at < PAST_TTL) return Promise.resolve(true);
    if (!pastLoading) pastLoading = ctx.call('shop-sync', { mode: 'past' })
      .then(r => { if (!r || !r.shops) return false; past = { at: Date.now(), shops: r.shops }; savePast(); return true; })
      .catch(() => false).finally(() => { pastLoading = null; });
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
  function rememberVisit(item) {
    const day = (item.date || '').slice(0, 10) || null, old = findShop(past.shops, item.url, item.name);
    if (!old && !item.name) return;
    const s = Object.assign({ count: 0, genres: [], place: '', station: null, url: null, last: null }, old);
    s.name = item.name || s.name; s.count++;
    for (const k of ['url', 'station', 'place']) if (item[k]) s[k] = item[k];
    if (item.genres && item.genres.length) s.genres = item.genres;
    if (day && (!s.last || day > s.last)) s.last = day;
    past.shops = [s, ...past.shops.filter(x => x !== old)]; savePast();
  }

  // 「追加」に食べログのリンクを貼ったとき
  function renderAdd(el, text, hooks) {
    const { url, name } = parseShare(text);
    if (!url) {
      el.innerHTML = '<div class="banner bad">食べログのお店のページのリンクではないようです。お店のページを開いて、共有かリンクのコピーからもう一度お試しください。</div>';
      return;
    }
    const wish = findShop(wishes, url, '');
    renderForm(el, { url, name, wish, text, status: wish ? '行った' : '行きたい' }, hooks);
    if (!loaded) load();
  }

  /* お店の登録画面（「追加」と「食事処」タブで同じものを使う）。
     init = { url, name, station, place, genres, wish（行きたい店の写し）, status, text（貼ったままの文） } */
  const NONE = '特になし';
  function renderForm(el, init, hooks) {
    const wish = init.wish || null;
    const known = findShop(past.shops, init.url, init.name) || {};
    const pick = k => init[k] || (wish && wish[k]) || known[k] || '';
    const list = k => [init[k], wish && wish[k], known[k]].find(a => a && a.length) || [];
    const now = nowLocal();
    const v = {
      name: pick('name'), url: pick('url'), station: pick('station'), place: pick('place'), genres: list('genres').join('、'),
      date: now.slice(0, 10), start: now.slice(11), end: '', event: '', event_name: '', people: '智也', price: '', food: '', review: '', talk: '', reason: '',
    };
    let status = init.status || '行った', force = false, visitInfo = null;
    const $ = s => el.querySelector(s);
    const collect = () => el.querySelectorAll('[data-f]').forEach(i => { v[i.dataset.f] = i.value.trim(); });
    const text = (k, label, ph) => `<label class="f">${label}<input type="text" data-f="${k}" value="${esc(v[k])}" placeholder="${ph || ''}"></label>`;
    const area = (k, label, ph) => `<label class="f">${label}<textarea class="short" data-f="${k}" placeholder="${ph || ''}">${esc(v[k])}</textarea></label>`;
    const fillOptions = () => {
      const st = $('.shop-stations'), ev = $('[data-f="event"]');
      if (st) st.innerHTML = (shopOpts.station || []).map(o => `<option value="${esc(o)}">`).join('');
      if (ev) { const cur = ev.value || v.event; ev.innerHTML = '<option value="">（なし）</option>' + (shopOpts.event || []).map(o => `<option${cur === o ? ' selected' : ''}>${esc(o)}</option>`).join(''); }
    };
    const draw = () => {
      const went = status === '行った', auto = shopNo(v.url) ? '空なら、毎朝の取り込みで埋まります' : '';
      el.innerHTML = `
        ${wish ? `<div class="banner">行きたい店に入っています：<b>${esc(wish.name)}</b>。「行った」で登録すると、そのページが訪問記録になります。</div>` : ''}
        <div class="banner shop-visits" hidden></div>
        <div class="card form">
          <div class="seg shop-status"><button data-s="行きたい" class="${went ? '' : 'on'}">行きたい</button><button data-s="行った" class="${went ? 'on' : ''}">行った</button></div>
          ${text('name', '店名', auto)}
          <label class="f">最寄り駅<input type="text" data-f="station" list="shop-stations" value="${esc(v.station)}" placeholder="${auto}"></label>
          <datalist id="shop-stations" class="shop-stations"></datalist>
          ${went ? `
          <label class="f">日付<input type="date" data-f="date" value="${esc(v.date)}"></label>
          <div class="two">
            <label class="f">開始<input type="time" data-f="start" value="${esc(v.start)}"></label>
            <label class="f">終了<input type="time" data-f="end" value="${esc(v.end)}"></label>
          </div>
          <div class="f">${text('event_name', 'イベント名')}
            <div class="chips shop-meals">${['朝食', '昼食', '夕食'].map(m => `<button class="chip" data-meal="${m}">${m}</button>`).join('')}</div></div>
          <div class="two">
            <label class="f">イベント種<select data-f="event"></select></label>
            <label class="f">価格<input type="number" data-f="price" inputmode="numeric" value="${esc(v.price)}"></label>
          </div>
          ${text('food', '食事内容')}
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
      fillOptions();
      $('.shop-status').onclick = e => { const b = e.target.closest('[data-s]'); if (!b || b.dataset.s === status) return; collect(); status = b.dataset.s; force = false; draw(); };
      const meals = $('.shop-meals');
      if (meals) meals.onclick = e => { const b = e.target.closest('[data-meal]'); if (b) $('[data-f="event_name"]').value = b.dataset.meal; };
      $('.shop-cancel').onclick = () => hooks.onCancel && hooks.onCancel();
      $('.shop-save').onclick = save;
      showVisits();
    };
    function showVisits() {
      const b = $('.shop-visits');
      if (!b || !visitInfo) return;
      if (visitInfo.visits) b.innerHTML = `このお店には${esc(visitInfo.visits)}回行っています${visitInfo.last_visit ? `（最後は${esc(visitInfo.last_visit)}）` : ''}`;
      else if (visitInfo.wish && !wish) b.innerHTML = `行きたい店に入っています：<b>${esc(visitInfo.wish.name)}</b>`;
      else return;
      b.hidden = false;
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
        if (status === '行った') rememberVisit(item);
        ctx.toast(status === '行った' ? 'Eat Outに訪問記録を作りました' : '行きたい店としてEat Outに登録しました');
        hooks.onCreated && hooks.onCreated(r.item);
      } catch (e) {
        // 受け箱に回せるのは、食べログの行きたい店（場所の記入なし）だけ。毎朝の取り込みは、食べログ以外のお店や、行きたい店の場所・イベント名・トークなどの欄を扱わないため。
        // それ以外は、入力を画面に残して、もう一度押せるようにする
        if (status === '行きたい' && shopNo(item.url) && !item.place) {
          try {
            const { data, error } = await ctx.sb.from('shelf_inbox').insert({ kind: 'shop', input, url: item.url, title_hint: item.name, preset: item }).select().single();
            if (error) throw error;
            pending = [data, ...pending]; saveCache();
            ctx.toast('今はNotionにつながらないので、取り込み待ちに入れました。毎朝の取り込みで登録されます');
            hooks.onQueued && hooks.onQueued(data);
            return;
          } catch (e2) {}
        }
        ctx.toast('登録できませんでした：' + (e.message || e));
        btn.disabled = false; btn.textContent = force ? 'それでも登録' : 'Notionに登録';
      }
    }
    if (known.count) visitInfo = { visits: known.count, last_visit: known.last };
    draw();
    loadOptions().then(fillOptions);
    if (shopNo(v.url)) ctx.call('shop-sync', { mode: 'visits', url: canonical(v.url) }).then(r => { if (r && !r.error && (r.visits || !visitInfo)) { visitInfo = r; showVisits(); } }).catch(() => {});
  }

  /* 「食事処」タブの「＋ 記録する」。お店を選ぶ（過去のお店・行きたい店・リンク・店名）→ 登録画面 */
  function closeEntry() { const el = tabEl.querySelector('.shop-entry'); el.innerHTML = ''; tabEl.querySelector('.shop-new').hidden = false; }
  function openForm(init) {
    const el = tabEl.querySelector('.shop-entry');
    tabEl.querySelector('.shop-new').hidden = true;
    const done = () => { closeEntry(); render(); };
    renderForm(el, init, { onCancel: closeEntry, onCreated: done, onQueued: done });
    window.scrollTo(0, 0);
  }
  function openPicker() {
    const el = tabEl.querySelector('.shop-entry');
    tabEl.querySelector('.shop-new').hidden = true;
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
      if (!m) { const w = findShop(wishes, null, t); openForm({ name: w ? '' : t, wish: w, text: t }); return; }
      let { url, name } = parseShare(t);
      if (isShopLink(t) && !url) { ctx.toast('食べログのお店のページのリンクを貼ってください'); return; }
      if (!url) { url = m[0]; name = t.slice(0, m.index).replace(/\s+/g, ' ').trim(); }
      openForm({ url, name, wish: findShop(wishes, url, ''), text: t });
    };
    q.oninput = draw;
    // 変換を確定する Enter では進めない
    q.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(); } };
    $('.pick-new').onclick = go;
    $('.pick-cancel').onclick = closeEntry;
    $('.pick-list').onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const s = hits[b.dataset.i]; openForm(s.wish ? { wish: s.wish } : s); };
    if (Date.now() - past.at >= PAST_TTL) state = '行ったお店を読み込み中…';
    draw(); q.focus();
    loadPast().then(ok => { if (!el.contains(q)) return; state = ok || past.shops.length ? '' : '行ったお店を読み込めませんでした。リンクか店名からは入力できます。'; draw(); });
  }

  /* ── お店タブ ── */
  let tabEl = null;
  function mountTab(el) {
    tabEl = el;
    el.innerHTML = `
      <button class="primary shop-new">＋ 記録する</button>
      <div class="shop-entry"></div>
      <div class="toolbar">
        <input type="search" class="shop-q" placeholder="店名・駅・ジャンル・きっかけで検索" enterkeyhint="search" autocomplete="off">
        <button class="icon-btn shop-reload" title="Notionから取り直す" aria-label="Notionから取り直す">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
        </button>
      </div>
      <div class="filters"><select class="shop-station"></select><select class="shop-genre"></select></div>
      <div class="shop-pending"></div>
      <div class="count-line"><span class="shop-count"></span></div>
      <div class="list shop-list"></div>`;
    const $ = s => el.querySelector(s);
    $('.shop-new').onclick = openPicker;
    $('.shop-q').oninput = e => { filt.q = e.target.value; renderList(); };
    $('.shop-station').onchange = e => { filt.station = e.target.value; renderList(); };
    $('.shop-genre').onchange = e => { filt.genre = e.target.value; renderList(); };
    $('.shop-reload').onclick = async () => {
      const b = $('.shop-reload');
      if (b.classList.contains('spin')) return;
      b.classList.add('spin');
      try {
        const r = await ctx.call('shop-sync', { mode: 'wish' });
        if (r && r.error) ctx.toast(r.message || r.error); else ctx.toast(`行きたい店を${r.wish}件取り直しました`);
      } catch (e) { ctx.toast('取り直せませんでした：' + (e.message || e)); }
      finally { await load(); render(); b.classList.remove('spin'); }
    };
    el.onclick = async e => {
      const v = e.target.closest('[data-visited]'), d = e.target.closest('[data-drop]'), t = e.target.closest('[data-retry]');
      if (v) {
        const w = wishes.find(x => x.id === v.dataset.visited);
        if (w) openForm({ wish: w });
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

  async function show() {
    if (!tabEl) return;
    readCache();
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

  function render() { if (!tabEl) return; renderFilters(); renderPending(); renderList(); }

  function renderFilters() {
    const $ = s => tabEl.querySelector(s);
    const count = key => { const m = new Map(); for (const w of wishes) for (const v of key(w)) m.set(v, (m.get(v) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja')); };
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

  function renderList() {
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
    el.innerHTML = list.map(w => `<div class="row shop-row">
      <div style="min-width:0;flex:1">
        <div class="t">${esc(w.name || '（店名は取り込み待ち）')}</div>
        <div class="a">${esc([w.station, (w.genres || []).join('・'), w.place].filter(Boolean).join(' ・ '))}</div>
        ${w.reason ? `<div class="a">きっかけ：${esc(w.reason)}</div>` : ''}
      </div>
      <div class="btn-col">
        ${w.url ? `<a class="ghost sm" href="${esc(w.url)}" target="_blank" rel="noopener">食べログ</a>` : ''}
        ${w.notion_url ? `<a class="ghost sm" href="${esc(w.notion_url)}" target="_blank" rel="noopener">Notion</a>` : ''}
        <button class="ghost sm" data-visited="${esc(w.id)}">行った</button>
      </div></div>`).join('') || '<div class="empty">条件に合うお店はありません</div>';
  }

  root.BooksShops = {
    init(c) { ctx = c; readCache(); },
    isShopLink, parseShare, canonical, renderAdd, mountTab, show, load,
  };
})(typeof self !== 'undefined' ? self : this);
