/* 職歴・学歴・受賞歴の「まとめて貼り付け」。「2018年4月：〇〇大学 △△課程 入学」のような行の並びを、一覧の項目に変える。
   画面に依存しない処理だけを置く。

   年表：入学と修了、入社と退職のように、同じ内容の始まりと終わりの行を1つの項目にまとめる。
     （修士(工学) 取得）のような学位があれば題名にし、なければ最後のひと区切り（課程名や役職）を題名にする。
     そのほかのかっこ書き（学位記の番号など）は説明に入れる。
   表：1行を1件にして、最後のかっこ書きを団体にする。 */
const IMPORT_START = '入学|編入学|編入|入社|入職|入所|入会|着任|就任|採用|配属|委嘱|選任|転入|加入|参加|参画|開始';
const IMPORT_END = '単位取得満期退学|単位取得退学|満期退学|中途退学|中退|修了|卒業|退学|退職|退社|退所|退会|解任|任期満了|退任|離任|転出|脱退|終了|満了';

/* 最後に並んでいる（…）を外す。かっこの中のかっこ（「修士(工学) 取得」など）にも対応する */
function splitNotes(text) {
  const notes = [];
  let s = text.trim();
  while (/[)）]$/.test(s)) {
    let depth = 0, i = s.length - 1;
    for (; i >= 0; i--) {
      if (/[)）]/.test(s[i])) depth++;
      else if (/[(（]/.test(s[i]) && --depth === 0) break;
    }
    if (i <= 0) break;   // かっこの数が合わない、または全体がかっこ書き
    notes.unshift(s.slice(i + 1, -1).trim());
    s = s.slice(0, i).trim();
  }
  return { body: s, notes };
}
/* 1行を { from, to, body, notes } にする。日付で始まらない行は null */
function parseLine(line) {
  const half = line.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const date = '(\\d{4})(?:\\s*[年./]\\s*(1[0-2]|0?[1-9])(?!\\d)\\s*月?|\\s*年)(?:\\s*\\d{1,2}日)?';
  const m = half.match(new RegExp(`^[\\s・･*●○-]*${date}\\s*(?:([〜～~–—―-])\\s*(?:${date}|(現在))?)?\\s*[：:、,]?\\s*(\\S.*)$`));
  if (!m) return null;
  const ym = (y, mo) => y ? y + '年' + (mo ? Number(mo) + '月' : '') : '';
  return { from: ym(m[1], m[2]), to: m[3] ? ym(m[4], m[5]) || '現在' : '', ...splitNotes(m[7]) };
}
const importKey = s => String(s || '').normalize('NFKC').replace(/\s+/g, '');
const whenOrder = w => { const m = String(w || '').match(/(\d{4})(?:\s*[年./]\s*(\d{1,2}))?/); return m ? m[1] * 100 + Number(m[2] || 0) : null; };

/* 貼り付けた文から { items, rest（読み取れなかった行） } を作る */
function parseCareer(text, table) {
  const items = [], rest = [], open = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const p = parseLine(line);
    if (!p) { rest.push(line); continue; }
    if (table) { items.push({ when: p.from + (p.to ? ' – ' + p.to : ''), title: p.body, org: p.notes.join('・'), text: '' }); continue; }
    const m = p.body.match(new RegExp(`^(.*?\\S)\\s*(${IMPORT_START}|${IMPORT_END})$`));
    const verb = m ? m[2] : '', core = m ? m[1] : p.body, key = importKey(core);
    const isEnd = new RegExp(`^(${IMPORT_END})$`).test(verb), isStart = verb && !isEnd;
    let it = null;
    if (isEnd && !p.to) {
      // 同じ内容の始まりを探す。ぴったり合うものがなければ、片方が省略されているもの（「〇〇株式会社 退職」など）
      const i = [k => k === key, k => k.startsWith(key) || key.startsWith(k)].map(f => open.findLastIndex(o => f(o.key))).find(n => n >= 0);
      if (i !== undefined) { it = open[i].it; open.splice(i, 1); it.when = `${it.start} – ${p.from}`; }
    }
    if (!it) {
      const words = core.split(/\s+/), title = words.pop();
      it = { start: p.from, when: p.to ? `${p.from} – ${p.to}` : isStart ? `${p.from} – 現在` : isEnd ? `${p.from} ${verb}` : p.from, title, org: words.join(' '), text: '' };
      items.push(it);
      if (isStart && !p.to) open.push({ key, it });
    }
    if (/退学|中退/.test(verb) && !it.when.includes(verb)) it.text = [it.text, verb].filter(Boolean).join('\n');
    for (const n of p.notes) {
      const d = n.match(/^(.*?(?:博士|修士|学士|準学士|専門士).*?)\s*(?:取得|授与)?$/);
      if (d) { it.org = [it.org, it.title].filter(Boolean).join(' '); it.title = d[1].replace(/\(/g, '（').replace(/\)/g, '）'); }
      else it.text = [it.text, n].filter(Boolean).join('\n');
    }
  }
  return { items: items.map(({ start, ...it }) => it), rest };
}

/* いまの一覧に混ぜる。同じものは増やさず、日付のない同じ題名の項目と「現在」のままの項目は、書き足して更新する */
function mergeCareer(list, items, make) {
  let added = 0, updated = 0;
  const name = it => importKey(it.org + it.title);
  for (const it of items) {
    const same = list.find(x => name(x) === name(it) && importKey(x.when) === importKey(it.when));
    const old = same || list.find(x => (!String(x.when || '').trim() && importKey(x.title) === importKey(it.title))
      || (/現在$/.test(x.when) && whenOrder(x.when) === whenOrder(it.when) && (name(x) === name(it) || importKey(it.org).startsWith(name(x)))));
    if (!old) { list.push(make(it)); added++; continue; }
    const before = JSON.stringify(old);
    old.when = it.when; old.title = it.title; old.org = it.org || old.org;
    for (const t of it.text.split('\n')) if (t && !String(old.text || '').includes(t)) old.text = [old.text, t].filter(Boolean).join('\n');
    if (JSON.stringify(old) !== before) updated++;
  }
  // 新しい順。日付のない項目は、いちばん下にまとめる
  if (added || updated) list.sort((a, b) => (whenOrder(b.when) ?? -1) - (whenOrder(a.when) ?? -1));
  return { added, updated };
}
