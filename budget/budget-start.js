/* 起動。ほかの budget-*.js がそろってから動くよう、必ず最後に読み込む */
/* ── 起動 ── */
/* ログイン画面は、ログインしていないとわかってから出す（タブで切り替えるたびに一瞬出るのを防ぐ） */
(async () => {
  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) {}
  if (session) enterApp(session.user);
  else document.getElementById('login-screen').classList.remove('hide');
})();
