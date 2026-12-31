/* 読み込みと、ページの切り替え。URL は #k=鍵&p=ページ&i=項目。
   鍵を # のうしろに置くのは、サーバーに送られず、アクセスの記録に残らないため。
   名刺に刷った QR が開けなくなるので、「#k=」の形とこのページの場所は変えない。 */
const SUPABASE_URL = 'https://itvumfppblhirvbuynwt.supabase.co';
const SUPABASE_KEY = 'sb_publishable_iOkh_MHaXukHHDHV8d8Shw__rwczL54';   // 公開用の鍵（QR の鍵とは別）
const page = document.getElementById('page');
const params = () => new URLSearchParams(location.hash.slice(1));
let data = null, loadedKey = null;

function message(html) { page.innerHTML = `<div class="message">${html}</div>`; }
function draw() {
  const q = params(), r = renderSite(data, q.get('p'), q.get('i'));
  document.title = r.title;
  page.innerHTML = r.html;
}
async function load() {
  const key = params().get('k');
  loadedKey = key; data = null;
  if (key) {
    try {
      const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/profile_view', {
        method: 'POST', cache: 'no-store',
        headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_key: key }),
      });
      if (!r.ok) throw new Error(r.status);
      data = await r.json();
    } catch (e) {
      message('読み込めませんでした。<br>電波の良いところで、もう一度お試しください。<br><button type="button" class="all">もう一度読み込む</button>');
      page.querySelector('button').onclick = load;
      return;
    }
  }
  if (data) draw();
  else message('このページは、QRコードかリンクをお持ちの方だけがご覧になれます。<br>お手元のQRコードから、もう一度開いてください。');
}

page.addEventListener('click', e => {
  const menu = e.target.closest('.menu');
  if (menu) { menu.setAttribute('aria-expanded', menu.closest('header').classList.toggle('open')); return; }
  const b = e.target.closest('[data-page]');
  if (!b) return;
  const q = params();
  q.set('p', b.dataset.page);
  if (b.dataset.item) q.set('i', b.dataset.item); else q.delete('i');
  history.pushState(null, '', '#' + q);
  draw();
  scrollTo(0, 0);
});

if (params().has('preview') && parent !== window) {
  // 編集画面（同じドメインの tomoya-app/profile/）の中で開かれたとき。保存前の中身を受け取って見せる
  window.addEventListener('message', e => {
    if (e.origin !== location.origin || e.source !== parent || !e.data || e.data.type !== 'profile-preview') return;
    data = e.data.data; draw();
  });
  window.addEventListener('popstate', () => { if (data) draw(); });
  parent.postMessage({ type: 'profile-ready' }, location.origin);
} else {
  window.addEventListener('popstate', () => { if (data && params().get('k') === loadedKey) draw(); else load(); });
  load();
}
