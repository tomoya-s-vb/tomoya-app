/* 起動。ほかの memo-*.js がそろってから動くよう、必ず最後に読み込む */
/* Keep the realtime connection authenticated across token refreshes */
sb.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') { showRecoveryScreen(); return; }
  if (session) {
    uid = session.user.id;
    sb.realtime.setAuth(session.access_token);
  }
});

(async function initAuth() {
  if (inRecoveryFlow) { // wait for the PASSWORD_RECOVERY event / the form above instead
    document.getElementById('login-screen').classList.remove('hide'); // リンクの期限切れなどで再設定画面が出ないときのため
    return;
  }
  // 前回の一覧を先に出し、最新がそろうまで操作を止めておく（common/cache.js）
  startApp(sb, { name: CACHE_NAME, lock: '#app', paint: paintCache, enter: async session => {
    if (inRecoveryFlow) return;
    uid = session.user.id;
    await sb.realtime.setAuth(session.access_token);
    enterApp();
  } });
})();
