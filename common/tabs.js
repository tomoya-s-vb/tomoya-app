/* 掲示板・本棚・家計簿・学習を行き来する、画面下のタブ。4つのアプリの各ページで #app のすぐ後ろに読み込む。
   ページ側の処理が nav や header の中のボタンをまとめて扱うので、ここでは nav・button を使わない。 */
(function () {
  const TABS = [
    { id: 'board', label: 'Board', icon: '<path d="M8 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H16M8.5 3h7v4h-7zM9 12h6M9 16h4"/>' },
    { id: 'shelf', label: 'Shelf', icon: '<path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v18H6.5A1.5 1.5 0 0 1 5 19.5zM5 19.5A1.5 1.5 0 0 1 6.5 18H19M9.5 7.5H15"/>' },
    { id: 'budget', label: 'Budget', icon: '<path d="M6 4l6 8 6-8M12 12v8M7.5 12.5h9M7.5 16h9"/>' },
    { id: 'study', label: 'Study', icon: '<path d="M4 20l1-4.5L16.5 4a2 2 0 0 1 3 0l.5.5a2 2 0 0 1 0 3L8.5 19zM14.5 6l3.5 3.5"/>' },
  ];
  const parts = location.pathname.split('/');
  const current = parts[parts.length - 2];
  const isTop = /^(index\.html)?$/.test(parts[parts.length - 1]);   // 家計簿の追加画面などではなく、アプリの本体か

  const bar = document.createElement('div');
  bar.className = 'app-tabs';
  bar.setAttribute('role', 'navigation');
  bar.setAttribute('aria-label', 'アプリの切り替え');
  bar.innerHTML = TABS.map(t => `<a href="../${t.id}/index.html" data-app="${t.id}"${t.id === current ? ' class="on" aria-current="page"' : ''}>
    <svg viewBox="0 0 24 24" aria-hidden="true">${t.icon}</svg>${t.label}</a>`).join('');
  // いま開いているアプリのタブは、読み直さずにいちばん上へ戻るだけ
  bar.addEventListener('click', e => {
    const a = e.target.closest('a');
    if (a && a.dataset.app === current && isTop && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); scrollTo({ top: 0, behavior: 'smooth' }); }
  });
  document.currentScript.after(bar);

  // 前回のログイン情報が端末にあれば、確かめ終わるのを待たずに枠を出す（空の画面が一瞬はさまると、点滅して見えるため）。
  // ログインが切れていたときは、各ページがログイン画面に切り替える
  if (AppCache.storedUserId()) document.getElementById('app').classList.add('show');
})();
