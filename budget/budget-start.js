/* 起動。ほかの budget-*.js がそろってから動くよう、必ず最後に読み込む */
/* ── 起動 ── */
/* ログイン画面は、ログインしていないとわかってから出す（タブで切り替えるたびに一瞬出るのを防ぐ） */
startApp(sb, { name: CACHE_NAME, lock: '#app > header nav, #app > main', paint: paintCache, enter: s => enterApp(s.user) });
