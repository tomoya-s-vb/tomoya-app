/* 見る人のページ。URL の # のうしろの鍵で中身を取り出して出す。
   鍵を # のうしろに置くのは、GitHub などのサーバーに送られず、アクセスの記録に残らないため。 */
const page = document.getElementById('page');
async function load() {
  const key = new URLSearchParams(location.hash.slice(1)).get('k');
  let data = null;
  if (key) {
    try {
      const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/profile_view', {
        method: 'POST', cache: 'no-store',
        headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_key: key }),
      });
      if (!r.ok) throw new Error(r.status);
      data = await r.json();
    } catch (e) {
      page.innerHTML = '<div class="pf-message">読み込めませんでした。<br>電波の良いところで、もう一度お試しください。<br><button type="button">もう一度読み込む</button></div>';
      page.querySelector('button').onclick = load;
      return;
    }
  }
  if (!data) {
    page.innerHTML = '<div class="pf-message">このページは、QRコードかリンクをお持ちの方だけがご覧になれます。<br>お手元のQRコードから、もう一度開いてください。</div>';
    return;
  }
  document.title = data.name || 'Profile';
  page.innerHTML = renderProfile(data);
}
window.addEventListener('hashchange', load);
load();
