/* リンクをたたんだ表示（📋Board フォルダの、本文にリンクがあるメモだけ）
   メモを開くと、掲示板（board/linkify.js）と同じ決まりで URL をタイトルのリンクに置きかえて見せる。
   リンク以外を押すと、押した文字の位置から編集（#e-input）に切り替わる。本文そのものは変えない。
   画面の各部分には、本文の何文字目にあたるか（data-a）を付けておき、押した場所や読んでいた場所を行き来させる。 */
let reading = false;
const READ_KEY = 'read:'; // スクロール位置は編集画面とは別に覚える（memo-editor.js の scrollMap）
const hasLink = text => /https?:\/\/[^\s<>"'　]/.test(text);

/* 本文を { a, b }（ふつうの文字）と { a, b, la, label, url }（リンク）に分ける。
   a〜b は本文での範囲。la は label の始まる位置（URL を短くして見せるときは -1） */
function viewParts(text) {
  const trailing = /[)\]}>,.;:!?、。」』】]+$/;
  const parts = [];
  const plain = (a, b) => {
    if (a >= b) return;
    const p = parts[parts.length - 1];
    if (p && !p.url && p.b === a) p.b = b; else parts.push({ a, b });
  };
  const bare = (a, b) => {
    const re = /https?:\/\/[^\s<>"'　]+/g, s = text.slice(a, b);
    let last = 0, m;
    while ((m = re.exec(s))) {
      const url = m[0].replace(trailing, '');
      plain(a + last, a + m.index);
      parts.push({ a: a + m.index, b: a + m.index + url.length, la: -1, label: shortUrl(url), url });
      last = m.index + url.length;
    }
    plain(a + last, b);
  };
  const lines = text.split('\n');
  for (let i = 0, a = 0; i < lines.length; i++) {
    const line = lines[i], b = a + line.length, next = lines[i + 1];
    const urls = line.match(/https?:\/\/[^\s<>"'　]+/g) || [];
    const indent = line.length - line.trimStart().length;
    let end = b;
    if (line.trim() && !/https?:\/\//.test(line) && next !== undefined && /^\s*https?:\/\/[^\s<>"'　]+\s*$/.test(next)) {
      // タイトルの次の行が URL だけ
      plain(a, a + indent);
      end = b + 1 + next.length;
      parts.push({ a: a + indent, b: end, la: a + indent, label: line.trim(), url: next.trim().replace(trailing, '') });
      i++;
    } else if (/\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(line)) {
      // [タイトル](https://…)
      const md = /\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g;
      let last = 0, m;
      while ((m = md.exec(line))) {
        bare(a + last, a + m.index);
        last = m.index + m[0].length;
        parts.push({ a: a + m.index, b: a + last, la: a + m.index + 1, label: m[1], url: m[2] });
      }
      bare(a + last, b);
    } else {
      // タイトル： https://…（同じ行）
      const idx = urls.length === 1 ? line.indexOf(urls[0]) : 0;
      const url = urls.length === 1 ? urls[0].replace(trailing, '') : '';
      const label = line.slice(0, idx).trim().replace(/[:：\-–—|｜\s]+$/, '');
      if (label && !line.slice(idx + url.length).replace(trailing, '').trim()) {
        plain(a, a + indent);
        parts.push({ a: a + indent, b, la: a + indent, label, url });
      } else bare(a, b);
    }
    if (end < text.length) plain(end, end + 1); // 改行
    a = end + 1;
  }
  return parts;
}
/* タイトルのない URL は、サイト名と先頭だけにする */
function shortUrl(url) {
  const s = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
  return '🔗 ' + (s.length > 36 ? s.slice(0, 35) + '…' : s);
}

function renderReadView() {
  const text = document.getElementById('e-input').value;
  const marks = searchRangesFor(text);
  // a 文字目から始まる文字列を、検索語に色を付けて出す
  const seg = (a, b) => {
    let out = '', p = a;
    marks.forEach(([x, y]) => {
      x = Math.max(x, p); y = Math.min(y, b);
      if (x >= y) return;
      if (x > p) out += piece(p, x);
      out += '<mark data-a="' + x + '">' + esc(text.slice(x, y)) + '</mark>';
      p = y;
    });
    return out + (p < b ? piece(p, b) : '');
  };
  const piece = (a, b) => '<span data-a="' + a + '">' + esc(text.slice(a, b)) + '</span>';
  document.getElementById('e-view').innerHTML = viewParts(text).map(p => !p.url ? seg(p.a, p.b) :
    '<a href="' + esc(p.url) + '" title="' + esc(p.url) + '" data-a="' + p.a + '" data-b="' + p.b + '" target="_blank" rel="noopener noreferrer">' +
    (p.la < 0 ? esc(p.label) : seg(p.la, p.la + p.label.length)) + '</a>').join('');
}

/* いま開いているメモをたためるか。競合の比較中は色付けを見せたいので、たたまない */
function canFold() {
  if (!currentId || inTrash || conflictCtx) return false;
  const note = notes.find(n => n.id === currentId);
  return !!note && isBoardFolderId(note.folder_id) && hasLink(document.getElementById('e-input').value);
}
function setReading(on) {
  reading = on;
  document.getElementById('e-wrap').classList.toggle('reading', on);
  updateReadButton();
}
function updateReadButton() {
  const btn = document.getElementById('btn-read');
  const show = canFold();
  btn.style.display = show ? '' : 'none';
  btn.innerHTML = reading ? '✏️<span class="ebtn-label">編集</span>' : '📖<span class="ebtn-label">たたむ</span>';
  btn.title = reading ? '編集する' : 'リンクをたたんで見る';
}
/* メモを開いたとき */
function openReadView() {
  const on = canFold();
  if (on) renderReadView(); else document.getElementById('e-view').innerHTML = '';
  setReading(on);
}
/* 編集欄の中身が、入力以外で変わったとき、またはフォルダを移したとき（ほかの端末の変更・時刻の記録など） */
function refreshReadView() {
  if (!reading) return updateReadButton();
  if (!canFold()) return setReading(false);
  const view = document.getElementById('e-view'), top = view.scrollTop;
  renderReadView();
  view.scrollTop = top;
}

/* 編集欄と同じ折り返しの写しを一時的に作り、「本文の何文字目が、上から何 px か」を調べる */
function withEditorMirror(fn) {
  const ta = document.getElementById('e-input'), m = document.createElement('div');
  m.className = 'e-mirror';
  m.style.paddingRight = (24 + ta.offsetWidth - ta.clientWidth) + 'px';
  m.textContent = ta.value + '​';
  document.getElementById('e-wrap').appendChild(m);
  const r = document.createRange(), top = m.getBoundingClientRect().top;
  try {
    return fn(pos => { r.setStart(m.firstChild, pos); r.setEnd(m.firstChild, pos + 1); return (r.getClientRects()[0] || r.getBoundingClientRect()).top - top; });
  } finally { m.remove(); }
}

/* たたんだ表示の中の場所（文字のノードと何文字目か）→ 本文の何文字目か */
function viewOffset(node, off, atEnd) {
  const view = document.getElementById('e-view');
  if (!view.contains(node)) return null;
  if (node.nodeType !== 3) { // 要素どうしの間：次の要素の始まり（なければ本文の終わり）
    const next = node.childNodes[off];
    if (next && next.nodeType === 1) return Number(next.dataset.a);
    return document.getElementById('e-input').value.length;
  }
  const a = node.parentNode.closest('a');
  if (a) return Number(atEnd ? a.dataset.b : a.dataset.a);
  return Number(node.parentNode.dataset.a) + off;
}

/* 編集に切り替える。pos: カーソルを置く場所、y: その行を画面のどの高さに出すか（表示の上端からの px） */
function startEditing(pos, y) {
  const ta = document.getElementById('e-input');
  setReading(false);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(pos, pos);
  ta.scrollTop = withEditorMirror(topOf => topOf(pos)) - y;
  applyHighlights();
  updateCharCount();
}
/* いま上端に見えている場所を保ったまま行き来する */
function toggleReading() {
  const ta = document.getElementById('e-input'), view = document.getElementById('e-view');
  const box = view.parentNode.getBoundingClientRect();
  if (reading) {
    const top = [...view.querySelectorAll('[data-a]')].find(el => el.getBoundingClientRect().bottom > box.top + 4);
    let pos = 0, y = 40; // いちばん上
    if (top && view.scrollTop > 0) {
      pos = Number(top.dataset.a);
      y = 4;
      if (top.tagName === 'SPAN') { // 長い文章の途中なら、見えている最初の文字を探す
        const r = document.createRange(), n = top.firstChild;
        let lo = 0, hi = n.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          r.setStart(n, mid); r.setEnd(n, mid + 1);
          if (r.getBoundingClientRect().bottom > box.top + 4) hi = mid; else lo = mid + 1;
        }
        pos += lo;
      }
    }
    return startEditing(pos, y);
  }
  const top = ta.scrollTop;
  const pos = top <= 0 ? 0 : withEditorMirror(topOf => {
    let lo = 0, hi = ta.value.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (topOf(mid) >= top) hi = mid; else lo = mid + 1; }
    return lo;
  });
  ta.setSelectionRange(pos, pos); // 選択が残っていると「整理」が見えない選択範囲だけを対象にしてしまう
  ta.blur();
  renderReadView();
  setReading(true);
  view.scrollTop = 0;
  if (pos > 0) {
    const el = [...view.querySelectorAll('[data-a]')].filter(x => Number(x.dataset.a) <= pos).pop();
    const r = document.createRange();
    if (el.tagName === 'SPAN') {
      const off = Math.min(pos - Number(el.dataset.a), el.firstChild.length - 1);
      r.setStart(el.firstChild, off); r.setEnd(el.firstChild, off + 1);
    } else r.selectNodeContents(el);
    view.scrollTop = r.getBoundingClientRect().top - box.top - 4;
  }
}

{
  const view = document.getElementById('e-view');
  view.addEventListener('click', e => {
    if (e.target.closest('a') || !getSelection().isCollapsed) return; // リンクを開く・文字を選んでいる
    const box = view.getBoundingClientRect();
    const p = document.caretPositionFromPoint && document.caretPositionFromPoint(e.clientX, e.clientY);
    const r = !p && document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
    const node = p ? p.offsetNode : r && r.startContainer, off = p ? p.offset : r && r.startOffset;
    let pos = node ? viewOffset(node, off, true) : null;
    if (pos == null) pos = document.getElementById('e-input').value.length;
    startEditing(pos, Math.max(20, e.clientY - box.top - 12));
  });
  view.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target === view) { e.preventDefault(); toggleReading(); }
  });
  view.addEventListener('scroll', rememberScroll);
  // コピーしたとき、たたまれた URL が抜けないように元の本文を渡す
  view.addEventListener('copy', e => {
    const s = getSelection();
    if (s.isCollapsed) return;
    const r = s.getRangeAt(0);
    const a = viewOffset(r.startContainer, r.startOffset, false), b = viewOffset(r.endContainer, r.endOffset, true);
    if (a == null || b == null || a >= b) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', document.getElementById('e-input').value.slice(a, b));
  });
  document.getElementById('e-input').addEventListener('input', updateReadButton);
}
