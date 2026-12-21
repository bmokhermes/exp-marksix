/* HK Mark Six PWA — results history, schedule, stats.
   Data: bundled snapshot (data/snapshot.json, official HKJC backfill) overlaid
   with a live HKJC GraphQL refresh (CORS * verified with Origin header). */
'use strict';
const BUILD = 'v2';
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

/* Official wave colours (fixed per number since the 6/49 era). */
const WAVE_RED = new Set([1, 2, 7, 8, 12, 13, 18, 19, 23, 24, 29, 30, 34, 35, 40, 45, 46]);
const WAVE_GREEN = new Set([5, 6, 11, 16, 17, 21, 22, 27, 28, 32, 33, 38, 39, 43, 44, 49]);
const waveCls = n => WAVE_RED.has(n) ? 'w-r' : (WAVE_GREEN.has(n) ? 'w-g' : 'w-b');
const WAVE_NAME = { 'w-r': '紅波', 'w-b': '藍波', 'w-g': '綠波' };

const WK = ['日', '一', '二', '三', '四', '五', '六'];
const HKJC_URL = 'https://info.cld.hkjc.com/graphql/base/';
const FIXTURES_URL = 'https://bet.hkjc.com/en/marksix/fixtures';
const LIVE_KEY = 'hk6.live.v1';
const PREF_KEY = 'hk6.prefs.v1';
const DRAW_TIME_HKT = { h: 21, m: 15 }; /* stop-selling / draw time 21:15 HKT */
const SINCE49_DATE = '2002-07-04'; /* first 6/49 draw (02/053); pool went 47 -> 49 balls (HKJC) */

const QUERY = `
fragment lotteryDrawsFragment on LotteryDraw {
  id year no openDate closeDate drawDate status snowballCode snowballName_en snowballName_ch
  lotteryPool { sell status totalInvestment jackpot unitBet estimatedPrize derivedFirstPrizeDiv lotteryPrizes { type winningUnit dividend } }
  drawResult { drawnNo xDrawnNo }
}
query marksixResult($lastNDraw: Int, $startDate: String, $endDate: String, $drawType: LotteryDrawType) {
  lotteryDraws(lastNDraw: $lastNDraw, startDate: $startDate, endDate: $endDate, drawType: $drawType) { ...lotteryDrawsFragment }
}`;

/* ---------------- state ---------------- */
let SNAP = null;              /* {generated, scheduleOfficial, scheduleNextIssue, draws} */
let DRAWS = [];               /* merged compact rows, newest first */
let BY_ISSUE = new Map();
let prefs = { autoLive: true, anim: true };
let seq = 0;                  /* render token */
let histState = { q: '', year: '', nums: new Set(), show: 60 };
let statsRange = 100, statsInclSpecial = false;
let liveTs = 0, liveOk = false;

function loadPrefs() {
  try { prefs = Object.assign(prefs, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch (e) { /* ignore */ }
}
function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ } }

/* compact row: [issue, date, [n...], special, turnover, jackpot, sbcode, sbnameChi, [[div,winUnitRaw]...]] */
function mergeDraws() {
  const by = new Map();
  for (const d of SNAP.draws) by.set(d[0], d);
  try {
    const live = JSON.parse(localStorage.getItem(LIVE_KEY) || '{"draws":[]}');
    liveTs = live.ts || 0;
    for (const d of live.draws || []) by.set(d[0], d);
  } catch (e) { /* ignore */ }
  DRAWS = Array.from(by.values()).sort((a, b) => (a[1] === b[1] ? (a[0] < b[0] ? 1 : -1) : (a[1] < b[1] ? 1 : -1)));
  BY_ISSUE = new Map(DRAWS.map(d => [d[0], d]));
}

/* ---------------- formatting ---------------- */
const money = v => (v === null || v === undefined || v === '') ? '—' : '$' + Number(v).toLocaleString('en-HK');
const fmtDate = iso => {
  const d = parseISO(iso);
  return iso + '（星期' + WK[d.getDay()] + '）';
};
function parseISO(iso) { const p = iso.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function ballHTML(n, opts) {
  opts = opts || {};
  const cls = 'ball ' + waveCls(n) + (opts.sm ? ' sm' : '') + (opts.special ? ' special' : '');
  const style = opts.i !== undefined ? ' style="--i:' + opts.i + '"' : '';
  return '<span class="' + cls + '"' + style + '>' + n + '</span>';
}
function ballsHTML(d, sm) {
  let h = '<div class="balls' + (sm ? ' sm' : '') + '">';
  for (const n of d[2]) h += ballHTML(n, { sm: sm });
  if (d[3] !== null && d[3] !== undefined) {
    h += '<span class="ball plus sm">+</span>' + ballHTML(d[3], { sm: sm, special: true });
  }
  return h + '</div>';
}
function snowballTag(d) {
  if (!d[6] && !d[7]) return '';
  return '<span class="snowballtag">金多寶' + (d[7] ? ' · ' + esc(d[7]) : '') + '</span>';
}

/* ---------------- HKT helpers ---------------- */
function hktNow() { return new Date(Date.now() + 8 * 3600 * 1000); } /* read via UTC getters */
function isoOf(d) {
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}
function hktTodayISO() { return isoOf(hktNow()); }
function drawInstant(iso) { /* 21:15 HKT = 13:15 UTC */
  const p = iso.split('-').map(Number);
  return Date.UTC(p[0], p[1] - 1, p[2], DRAW_TIME_HKT.h - 8, DRAW_TIME_HKT.m, 0);
}
function addDaysISO(iso, days) {
  const d = parseISO(iso); d.setDate(d.getDate() + days);
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/* Official dates from snapshot; beyond them, Tue/Thu/Sat rule (labelled inferred). */
function upcomingSchedule(count) {
  const now = Date.now();
  const out = [];
  const official = new Set(SNAP.scheduleOfficial || []);
  for (const iso of (SNAP.scheduleOfficial || [])) {
    if (drawInstant(iso) > now) out.push({ iso: iso, official: true });
  }
  let cursor = out.length ? out[out.length - 1].iso : hktTodayISO();
  let guard = 0;
  while (out.length < count && guard++ < 400) {
    cursor = addDaysISO(cursor, 1);
    const wd = parseISO(cursor).getDay(); /* 0 Sun, 2 Tue, 4 Thu, 6 Sat */
    if (wd === 2 || wd === 4 || wd === 6) {
      if (drawInstant(cursor) > now && !official.has(cursor)) out.push({ iso: cursor, official: false });
    }
  }
  return out.slice(0, count);
}
function nextIssueFor(firstIso) {
  const latest = DRAWS[0];
  if (!latest) return null;
  const fy = String(parseInt(firstIso.slice(0, 4), 10) % 100).padStart(2, '0');
  const parse = iss => { const m = /^(\d{2})\/(\d+)$/.exec(iss || ''); return m ? { y: m[1], n: parseInt(m[2], 10) } : null; };
  const lat = parse(latest[0]);
  const seed = parse(SNAP.scheduleNextIssue);
  if (seed && seed.y === fy && lat && seed.y === lat.y && seed.n === lat.n + 1) return SNAP.scheduleNextIssue;
  if (lat && lat.y === fy) return fy + '/' + String(lat.n + 1).padStart(3, '0');
  return fy + '/001';
}
function issueSequence(list) {
  const out = [];
  let cur = null;
  for (const it of list) {
    const fy = String(parseInt(it.iso.slice(0, 4), 10) % 100).padStart(2, '0');
    if (!cur || cur.y !== fy) cur = { y: fy, n: out.length === 0 ? parseInt((nextIssueFor(it.iso) || '00/1').split('/')[1], 10) : 1 };
    else cur.n += 1;
    out.push({ iso: it.iso, official: it.official, issue: fy + '/' + String(cur.n).padStart(3, '0') });
  }
  return out;
}

/* ---------------- live refresh ---------------- */
async function fetchLive() {
  /* HKJC caps date ranges at ~3 months (longer ranges return empty, no error),
     so query month by month over the past year and merge. */
  const f = (y, m, d) => '' + y + String(m).padStart(2, '0') + String(d).padStart(2, '0');
  const now = new Date();
  const ranges = [];
  for (let i = 0; i < 12; i++) {
    const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const y = base.getUTCFullYear(), m = base.getUTCMonth() + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    ranges.push({ startDate: f(y, m, 1), endDate: f(y, m, last) });
  }
  const byId = {};
  for (const vars of ranges) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    let res;
    try {
      res = await fetch(HKJC_URL, {
        method: 'POST', mode: 'cors', credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operationName: 'marksixResult', variables: vars, query: QUERY }),
        signal: ctrl.signal
      });
    } finally { clearTimeout(timer); }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    if (j.errors) throw new Error(String(j.errors[0].message || 'GraphQL error'));
    for (const d of ((j.data || {}).lotteryDraws || [])) {
      if (d.drawResult && d.drawResult.drawnNo) byId[d.id] = d;
    }
  }
  const draws = Object.values(byId);
  return draws.map(d => {
    const pool = d.lotteryPool || {};
    const prizes = (pool.lotteryPrizes || []).slice(0, 7).map(p => [p.dividend, p.winningUnit]);
    return [
      String(d.year % 100).padStart(2, '0') + '/' + String(d.no).padStart(3, '0'),
      String(d.drawDate).slice(0, 10),
      d.drawResult.drawnNo.map(Number),
      d.drawResult.xDrawnNo === null || d.drawResult.xDrawnNo === '' ? null : Number(d.drawResult.xDrawnNo),
      pool.totalInvestment, pool.jackpot,
      d.snowballCode || '', d.snowballName_ch || '', prizes
    ];
  });
}
async function refreshLive(showSpin) {
  const btn = $('#btnRefresh');
  if (btn) { btn.classList.add('spinning'); btn.setAttribute('aria-busy', 'true'); }
  try {
    const rows = await fetchLive();
    if (rows.length) {
      try { localStorage.setItem(LIVE_KEY, JSON.stringify({ ts: Date.now(), draws: rows })); } catch (e) { /* ignore */ }
      liveOk = true;
      mergeDraws();
      updateFresh();
      route();
    }
    return rows.length;
  } catch (e) {
    liveOk = false;
    updateFresh();
    return 0;
  } finally {
    if (btn) { btn.classList.remove('spinning'); btn.removeAttribute('aria-busy'); }
  }
}
function updateFresh() {
  const el = $('#fresh');
  if (!el || !SNAP) return;
  const latest = DRAWS[0];
  let left = '快照 ' + SNAP.generated + ' · 共 ' + DRAWS.length.toLocaleString() + ' 期';
  let right = '';
  if (liveTs) {
    const mins = Math.round((Date.now() - liveTs) / 60000);
    right = liveOk ? ('馬會直播更新：' + (mins < 1 ? '剛剛' : mins + ' 分鐘前')) : '<span class="stale">直播更新失敗，顯示快照資料</span>';
  } else if (liveOk === false) {
    right = '<span class="stale">未能連線馬會，顯示快照資料</span>';
  }
  el.innerHTML = '<span>' + esc(left) + '</span><span>' + right + '</span>';
}

/* ---------------- views ---------------- */
const view = () => $('#view');

function countdownHTML() {
  const sched = upcomingSchedule(1);
  if (!sched.length) return '';
  const iso = sched[0].iso;
  const iss = nextIssueFor(iso);
  return '<div class="countdown"><span>下期 ' + esc(iss || '') + ' · ' + fmtDate(iso) + ' 21:15 截止投注</span>' +
    '<span class="cd num" data-cd="' + iso + '">--:--:--</span></div>';
}
let cdTimer = null;
function startCountdown() {
  stopCountdown();
  const tick = () => {
    $$('[data-cd]').forEach(el => {
      const t = drawInstant(el.dataset.cd) - Date.now();
      if (t <= 0) { el.textContent = '已截止'; return; }
      const s = Math.floor(t / 1000);
      const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
      el.textContent = (d ? d + ' 天 ' : '') + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
    });
  };
  tick();
  cdTimer = setInterval(() => { if (!document.hidden) tick(); }, 1000);
}
function stopCountdown() { if (cdTimer) { clearInterval(cdTimer); cdTimer = null; } }

function drawRowHTML(d) {
  return '<a class="rowlink" href="#/draw/' + encodeURIComponent(d[0]) + '"><article class="drawrow">' +
    '<div class="top"><span><span class="iss">' + esc(d[0]) + '</span>' + snowballTag(d) + '</span><span class="dt">' + fmtDate(d[1]) + '</span></div>' +
    ballsHTML(d, true) +
    '<div class="turn">投注額 ' + money(d[4]) + (d[5] !== null && d[5] !== undefined && Number(d[5]) > 0 ? ' · 金多寶結存 ' + money(d[5]) : '') + '</div>' +
    '</article></a>';
}

function renderHome(my) {
  const d = DRAWS[0];
  if (!d) { view().innerHTML = '<div class="empty">暫無資料</div>'; return; }
  const recent = DRAWS.slice(1, 6);
  let h = '';
  h += '<section class="card hero' + (prefs.anim ? '' : ' no-anim') + '"><div class="kicker">最新攪珠結果 · LATEST RESULT</div>' +
    '<div class="issue">' + esc(d[0]) + snowballTag(d) + '</div>' +
    '<div class="balls" id="heroBalls">';
  d[2].forEach((n, i) => { h += '<span class="ballwrap">' + ballHTML(n, { i: i }) + '<span class="balllabel">' + WAVE_NAME[waveCls(n)] + '</span></span>'; });
  if (d[3] !== null && d[3] !== undefined) h += '<span class="ball plus">+</span><span class="ballwrap">' + ballHTML(d[3], { special: true, i: d[2].length }) + '<span class="balllabel">特別號</span></span>';
  h += '</div><div class="meta"><span>日期<b>' + fmtDate(d[1]) + '</b></span><span>總投注額<b>' + money(d[4]) + '</b></span>' +
    (d[8] && d[8][0] ? '<span>頭獎每注<b>' + money(d[8][0][0]) + '</b></span>' : '') + '</div>';
  if (d[5] !== null && d[5] !== undefined && Number(d[5]) > 0) h += '<div class="jackpotline">金多寶結存 ' + money(d[5]) + '</div>';
  h += countdownHTML();
  h += '<div style="margin-top:14px"><a class="btn ghost" style="width:auto;text-decoration:none" href="#/draw/' + encodeURIComponent(d[0]) + '">查看此期獎金明細</a></div>';
  h += '</section>';
  h += '<h1 class="viewtitle">最近攪珠</h1><p class="viewsub">點入任何一期可看完整獎金表。</p>';
  for (const r of recent) h += drawRowHTML(r);
  h += '<a class="btn ghost" style="text-decoration:none" href="#/history">查看全部 ' + DRAWS.length.toLocaleString() + ' 期歷史</a>';
  view().innerHTML = h;
  startCountdown();
}

/* ---- history ---- */
function filteredDraws() {
  const { q, year, nums } = histState;
  const ql = q.trim().toLowerCase();
  return DRAWS.filter(d => {
    if (year && !d[1].startsWith(year)) return false;
    if (nums.size) {
      const all = d[3] === null || d[3] === undefined ? d[2] : d[2].concat(d[3]);
      for (const n of nums) if (!all.includes(n)) return false;
    }
    if (ql) {
      const hay = (d[0] + ' ' + d[1]).toLowerCase();
      if (hay.includes(ql)) return true;
      if (/^\d+$/.test(ql)) {
        const n = parseInt(ql, 10);
        return d[2].includes(n) || d[3] === n;
      }
      return false;
    }
    return true;
  });
}
function renderHistoryShell() {
  const years = Array.from(new Set(DRAWS.map(d => d[1].slice(0, 4)))).sort().reverse();
  let h = '<h1 class="viewtitle">攪珠歷史</h1><p class="viewsub">由 1993 年至今共 ' + DRAWS.length.toLocaleString() + ' 期。可按期號、日期、號碼或年份篩選。</p>';
  h += '<div class="searchbox"><input id="hq" type="search" inputmode="search" autocomplete="off" placeholder="搜尋期號（如 26/134）、日期或號碼" value="' + esc(histState.q) + '">' +
    '<button class="clear" id="hqClear" type="button" aria-label="清除" hidden>×</button></div>';
  h += '<select class="yearsel" id="hyear"><option value="">全部年份</option>' +
    years.map(y => '<option value="' + y + '"' + (histState.year === y ? ' selected' : '') + '>' + y + ' 年</option>').join('') + '</select>';
  h += '<p class="histcount" id="hcount"></p><div style="margin-bottom:4px" class="small muted">號碼篩選（可多選，全部命中才顯示）：</div><div class="numgrid" id="hnums">';
  for (let n = 1; n <= 49; n++) h += '<button type="button" data-num="' + n + '" class="' + waveCls(n) + (histState.nums.has(n) ? ' on' : '') + '">' + n + '</button>';
  h += '</div><div id="histlist"></div><div id="histmore"></div>';
  view().innerHTML = h;
  const q = $('#hq');
  q.addEventListener('input', () => {
    if (histState._composing) return;
    histState.q = q.value; histState.show = 60;
    $('#hqClear').hidden = !q.value;
    updateHistList();
  });
  q.addEventListener('compositionstart', () => { histState._composing = true; });
  q.addEventListener('compositionend', () => { histState._composing = false; histState.q = q.value; updateHistList(); });
  $('#hqClear').addEventListener('click', () => { q.value = ''; histState.q = ''; histState.show = 60; $('#hqClear').hidden = true; updateHistList(); q.focus(); });
  $('#hyear').addEventListener('change', e => { histState.year = e.target.value; histState.show = 60; updateHistList(); });
  $('#hnums').addEventListener('click', e => {
    const b = e.target.closest('button[data-num]');
    if (!b) return;
    const n = parseInt(b.dataset.num, 10);
    if (histState.nums.has(n)) histState.nums.delete(n); else histState.nums.add(n);
    b.classList.toggle('on');
    histState.show = 60;
    updateHistList();
  });
  $('#hqClear').hidden = !histState.q;
  updateHistList();
}
function updateHistList() {
  const list = $('#histlist'); if (!list) return;
  const all = filteredDraws();
  $('#hcount').textContent = '共 ' + all.length.toLocaleString() + ' 期' + (all.length > histState.show ? '，顯示首 ' + histState.show : '');
  list.innerHTML = all.length ? all.slice(0, histState.show).map(drawRowHTML).join('') : '<div class="empty">搵唔到符合條件嘅攪珠</div>';
  const more = $('#histmore');
  more.innerHTML = all.length > histState.show ? '<button class="btn ghost" id="hbtnMore" type="button">顯示更多</button>' : '';
  const b = $('#hbtnMore');
  if (b) b.addEventListener('click', () => { histState.show += 60; updateHistList(); });
}

/* ---- schedule ---- */
function renderSchedule() {
  const list = issueSequence(upcomingSchedule(14));
  const first = list[0];
  let h = '<h1 class="viewtitle">攪珠賽程</h1><p class="viewsub">一般逢星期二、星期四、星期六晚上 9:15 攪珠；遇賽馬日或特別情況會改期或停攪，以馬會公佈為準。</p>';
  if (first) {
    h += '<section class="card hero"><div class="kicker">下一期攪珠</div><div class="issue">' + esc(first.issue) + '</div>' +
      '<div>' + fmtDate(first.iso) + ' · 晚上 9:15 截止投注' + (first.official ? ' <span class="badge off">官方公佈</span>' : '') + '</div>' +
      countdownHTML() + '</section>';
  }
  h += '<section class="card"><h2>未來攪珠日期</h2>';
  if (!list.length) h += '<div class="empty">暫無賽程資料</div>';
  list.forEach((it, i) => {
    const d = parseISO(it.iso);
    h += '<div class="schedrow"><div class="dbox"><div class="d num">' + String(d.getDate()).padStart(2, '0') + '</div><div class="m">' + d.getFullYear() + '/' + String(d.getMonth() + 1).padStart(2, '0') + '</div></div>' +
      '<div class="mid"><span class="wk">星期' + WK[d.getDay()] + '</span> <span class="num muted">' + esc(it.issue) + '</span>' +
      (i === 0 ? '<span class="badge next">下一期</span>' : (it.official ? '<span class="badge off">官方公佈</span>' : '<span class="badge est">按慣例推算</span>')) +
      '<div class="small muted">截止投注 21:15（香港時間）</div></div></div>';
  });
  h += '</section>';
  h += '<div class="notice">「官方公佈」係由馬會六合彩頁面核實嘅日期；其後日期按二、四、六慣例推算，金多寶或賽馬日改期會唔同，投注前請<a href="' + FIXTURES_URL + '" target="_blank" rel="noopener">上馬會攪珠日程核實</a>。</div>';
  view().innerHTML = h;
  startCountdown();
}

/* ---- stats ---- */
function computeStats(draws, inclSpecial) {
  const freq = new Array(50).fill(0), gap = new Array(50).fill(0), seen = new Array(50).fill(false);
  let odd = 0, even = 0, big = 0, small = 0;
  const waves = { 'w-r': 0, 'w-b': 0, 'w-g': 0 };
  draws.forEach((d, i) => {
    const nums = inclSpecial && d[3] !== null && d[3] !== undefined ? d[2].concat(d[3]) : d[2];
    for (let n = 1; n <= 49; n++) {
      if (nums.includes(n)) { freq[n]++; if (!seen[n]) { gap[n] = i; seen[n] = true; } }
      else if (seen[n]) gap[n]++;
      else gap[n] = i + 1;
    }
    for (const n of d[2]) {
      if (n % 2) odd++; else even++;
      if (n >= 25) big++; else small++;
      waves[waveCls(n)]++;
    }
    if (inclSpecial && d[3] !== null && d[3] !== undefined) waves[waveCls(d[3])]++;
  });
  /* gaps are measured over the full history regardless of range start */
  return { freq: freq, gap: trueGap(), odd: odd, even: even, big: big, small: small, waves: waves };
}
function trueGap() {
  const gap = new Array(50).fill(0); const seen = new Array(50).fill(false);
  DRAWS.forEach((d, i) => {
    const all = d[3] === null || d[3] === undefined ? d[2] : d[2].concat(d[3]);
    for (let n = 1; n <= 49; n++) {
      if (all.includes(n)) { if (!seen[n]) { gap[n] = i; seen[n] = true; } }
      else if (seen[n]) gap[n]++;
    }
  });
  for (let n = 1; n <= 49; n++) if (!seen[n]) gap[n] = DRAWS.length;
  return gap;
}
function since49Draws() {
  return DRAWS.filter(d => d[1] >= SINCE49_DATE);
}
function fillSince49() {
  const el = $('#since49Body'); if (!el) return;
  const draws = since49Draws();
  const n = draws.length;
  if (!n) { el.innerHTML = '<div class="empty">暫無 6/49 制資料</div>'; return; }
  const freq = new Array(50).fill(0);
  for (const d of draws) for (const b of d[2]) freq[b]++;
  const maxF = Math.max.apply(null, freq.slice(1));
  const minF = Math.min.apply(null, freq.slice(1));
  let h = '<p class="small muted" style="margin:0 0 10px">2002-07-04（02/053）起至今共 ' + n.toLocaleString() + ' 期。每個號碼嘅出現率 = 正碼出現次數 ÷ 期數；理論值 6/49 = 12.24%。</p><div class="freqgrid">';
  for (let b = 1; b <= 49; b++) {
    const t = maxF === minF ? 0.5 : (freq[b] - minF) / (maxF - minF);
    const pct = (freq[b] / n * 100).toFixed(1);
    h += '<div class="cell"><span class="ball ' + waveCls(b) + '" style="opacity:' + (0.45 + 0.55 * t).toFixed(2) + '">' + b + '</span>' +
      '<div class="cnt num" style="color:var(--ink);font-weight:800;font-size:12.5px">' + pct + '%</div>' +
      '<div class="cnt num">' + freq[b].toLocaleString() + ' 次</div></div>';
  }
  h += '</div>';
  el.innerHTML = h;
}
function renderStats() {
  const ranges = [[30, '近 30 期'], [50, '近 50 期'], [100, '近 100 期'], [365, '近 365 期'], [0, '全部']];
  let h = '<h1 class="viewtitle">號碼統計</h1><p class="viewsub">純粹係歷史出現次數同分佈，唔代表下一期會出咩號。理性投注。</p>';
  h += '<div class="seg" id="statsSeg">' + ranges.map(r => '<button type="button" data-range="' + r[0] + '"' + (statsRange === r[0] ? ' class="on"' : '') + '>' + r[1] + '</button>').join('') + '</div>';
  h += '<div class="seg" id="statsIncl"><button type="button" data-incl="0"' + (!statsInclSpecial ? ' class="on"' : '') + '>只計正碼</button><button type="button" data-incl="1"' + (statsInclSpecial ? ' class="on"' : '') + '>包括特別號</button></div>';
  h += '<section class="card"><h2>自 6/49 制以來每號出現率</h2><div id="since49Body"></div></section>';
  h += '<div id="statsBody"></div>';
  view().innerHTML = h;
  fillSince49();
  $('#statsSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-range]'); if (!b) return;
    statsRange = parseInt(b.dataset.range, 10);
    $$('#statsSeg button').forEach(x => x.classList.toggle('on', x === b));
    fillStats();
  });
  $('#statsIncl').addEventListener('click', e => {
    const b = e.target.closest('button[data-incl]'); if (!b) return;
    statsInclSpecial = b.dataset.incl === '1';
    $$('#statsIncl button').forEach(x => x.classList.toggle('on', x === b));
    fillStats();
  });
  fillStats();
}
function fillStats() {
  const body = $('#statsBody'); if (!body) return;
  const draws = statsRange ? DRAWS.slice(0, statsRange) : DRAWS;
  const st = computeStats(draws, statsInclSpecial);
  const order = Array.from({ length: 49 }, (_, i) => i + 1).sort((a, b) => st.freq[b] - st.freq[a] || a - b);
  const hot = order.slice(0, 5);
  const cold = order.slice(-5).reverse();
  const gaps = Array.from({ length: 49 }, (_, i) => i + 1).sort((a, b) => st.gap[b] - st.gap[a] || a - b).slice(0, 5);
  const maxF = Math.max.apply(null, st.freq.slice(1));
  const minF = Math.min.apply(null, st.freq.slice(1));
  let h = '<section class="card"><h2>出現次數（' + draws.length.toLocaleString() + ' 期' + (statsInclSpecial ? '，包括特別號' : '，只計正碼') + '）</h2><div class="freqgrid">';
  for (let n = 1; n <= 49; n++) {
    const t = maxF === minF ? 0.5 : (st.freq[n] - minF) / (maxF - minF);
    h += '<div class="cell"><span class="ball ' + waveCls(n) + '" style="opacity:' + (0.45 + 0.55 * t).toFixed(2) + '">' + n + '</span><div class="cnt num">' + st.freq[n] + '</div></div>';
  }
  h += '</div><div class="small muted" style="margin-top:8px">顏色深 = 出現較多。紅波／藍波／綠波按馬會波色分組。</div></section>';
  h += '<div class="twocol"><section class="card"><h2>最熱門</h2><ul class="statlist">';
  for (const n of hot) h += '<li><span>' + ballHTML(n, { sm: true }) + '</span><span class="v">' + st.freq[n] + ' 次</span></li>';
  h += '</ul></section><section class="card"><h2>最冷門</h2><ul class="statlist">';
  for (const n of cold) h += '<li><span>' + ballHTML(n, { sm: true }) + '</span><span class="v">' + st.freq[n] + ' 次</span></li>';
  h += '</ul></section></div>';
  h += '<section class="card"><h2>遺漏最久（未出期數）</h2><ul class="statlist">';
  for (const n of gaps) h += '<li><span>' + ballHTML(n, { sm: true }) + ' <span class="small muted">' + WAVE_NAME[waveCls(n)] + '</span></span><span class="v">' + st.gap[n] + ' 期</span></li>';
  h += '</ul><div class="small muted" style="margin-top:6px">由最新一期倒數，該號碼已連續幾多期冇出現（正碼或特別號）。</div></section>';
  const totOE = st.odd + st.even, totBS = st.big + st.small;
  const waveTot = st.waves['w-r'] + st.waves['w-b'] + st.waves['w-g'];
  const pct = (a, b) => b ? Math.round(a / b * 100) : 0;
  h += '<section class="card"><h2>分佈</h2>' +
    '<div class="small muted">單雙（正碼）</div><div class="bar"><span class="b-odd" style="width:' + pct(st.odd, totOE) + '%"></span><span class="b-even" style="width:' + pct(st.even, totOE) + '%"></span></div><div class="barlabels"><span>單數 ' + st.odd.toLocaleString() + '（' + pct(st.odd, totOE) + '%）</span><span>雙數 ' + st.even.toLocaleString() + '（' + pct(st.even, totOE) + '%）</span></div>' +
    '<div class="small muted" style="margin-top:10px">大小（25–49 為大）</div><div class="bar"><span class="b-small" style="width:' + pct(st.small, totBS) + '%"></span><span class="b-big" style="width:' + pct(st.big, totBS) + '%"></span></div><div class="barlabels"><span>小數 ' + st.small.toLocaleString() + '（' + pct(st.small, totBS) + '%）</span><span>大數 ' + st.big.toLocaleString() + '（' + pct(st.big, totBS) + '%）</span></div>' +
    '<div style="margin-top:12px" class="small muted">波色分佈：</div><div class="bar"><span style="background:var(--wred);width:' + pct(st.waves['w-r'], waveTot) + '%"></span><span style="background:var(--wblue);width:' + pct(st.waves['w-b'], waveTot) + '%"></span><span style="background:var(--wgreen);width:' + pct(st.waves['w-g'], waveTot) + '%"></span></div>' +
    '<div class="barlabels"><span>紅 ' + st.waves['w-r'].toLocaleString() + '</span><span>藍 ' + st.waves['w-b'].toLocaleString() + '</span><span>綠 ' + st.waves['w-g'].toLocaleString() + '</span></div></section>';
  body.innerHTML = h;
}

/* ---- draw detail ---- */
const PRIZE_NAMES = ['頭獎', '二獎', '三獎', '四獎', '五獎', '六獎', '七獎'];
function renderDraw(issue) {
  const d = BY_ISSUE.get(issue);
  if (!d) { view().innerHTML = '<h1 class="viewtitle">搵唔到 ' + esc(issue) + '</h1><p class="viewsub">呢期可能未攪珠或期號輸入錯誤。</p><a class="btn ghost" style="text-decoration:none" href="#/history">返回歷史</a>'; return; }
  let h = '<p style="margin:0 0 10px"><a href="#/history" style="text-decoration:none;font-weight:700">‹ 返回歷史</a></p>';
  h += '<section class="card"><div class="kicker muted" style="font-size:12px;letter-spacing:.15em;font-weight:700">攪珠結果 · ' + esc(d[0]) + '</div>';
  h += '<div style="margin:12px 0 4px">' + ballsHTML(d, false) + '</div>';
  h += '<div class="kv" style="border-top:1px solid var(--line);margin-top:12px"><span class="k">日期</span><span class="v">' + fmtDate(d[1]) + '</span></div>';
  h += '<div class="kv"><span class="k">總投注額</span><span class="v">' + money(d[4]) + '</span></div>';
  if (d[6] || d[7]) h += '<div class="kv"><span class="k">金多寶</span><span class="v">' + (esc(d[7] || d[6])) + (d[5] !== null && d[5] !== undefined && Number(d[5]) > 0 ? ' · 結存 ' + money(d[5]) : '') + '</span></div>';
  else if (d[5] !== null && d[5] !== undefined && Number(d[5]) > 0) h += '<div class="kv"><span class="k">金多寶結存</span><span class="v">' + money(d[5]) + '</span></div>';
  h += '</section>';
  if (d[8] && d[8].length) {
    h += '<section class="card"><h2>獎金明細</h2><table class="priztable"><thead><tr><th>獎項</th><th class="r">每注獎金</th><th class="r">中獎注數</th></tr></thead><tbody>';
    d[8].forEach((p, i) => {
      const units = p[1] === null || p[1] === undefined ? null : Number(p[1]) / 10;
      h += '<tr><td>' + PRIZE_NAMES[i] + '</td><td class="r">' + money(p[0]) + '</td><td class="r num">' + (units === null ? '—' : units.toLocaleString('en-HK', { maximumFractionDigits: 1 })) + '</td></tr>';
    });
    h += '</tbody></table><div class="small muted" style="margin-top:8px">每注 $10；中獎注數以注為單位（半注 = 0.5）。</div></section>';
  } else {
    h += '<div class="notice">呢期獎金明細未收錄（早期攪珠）。號碼結果來自馬會官方紀錄。</div>';
  }
  const idx = DRAWS.indexOf(d);
  const newer = DRAWS[idx - 1], older = DRAWS[idx + 1];
  h += '<div class="btnrow">';
  h += older ? '<a class="btn ghost" style="flex:1;text-decoration:none" href="#/draw/' + encodeURIComponent(older[0]) + '">‹ 上一期 ' + esc(older[0]) + '</a>' : '<span style="flex:1"></span>';
  h += newer ? '<a class="btn ghost" style="flex:1;text-decoration:none" href="#/draw/' + encodeURIComponent(newer[0]) + '">下一期 ' + esc(newer[0]) + ' ›</a>' : '<span style="flex:1"></span>';
  h += '</div>';
  view().innerHTML = h;
}

/* ---- settings ---- */
function renderSettings() {
  let h = '<h1 class="viewtitle">設定</h1><p class="viewsub">資料同顯示選項。</p><section class="card">';
  const row = (key, lab, note) => '<div class="setrow"><div><div class="lab">' + lab + '</div><div class="note">' + note + '</div></div>' +
    '<button type="button" class="switch" role="switch" aria-checked="' + (prefs[key] ? 'true' : 'false') + '" data-pref="' + key + '" aria-label="' + lab + '"></button></div>';
  h += row('autoLive', '打開時自動更新', '一開 app 就向馬會攞最新攪珠（無網絡時用快照）。');
  h += row('anim', '攞珠動畫', '最新結果嘅號碼波逐個彈入。');
  h += '</section><section class="card"><h2>資料</h2>';
  h += '<div class="kv"><span class="k">版本</span><span class="v">' + BUILD + '</span></div>';
  h += '<div class="kv"><span class="k">快照日期</span><span class="v">' + esc(SNAP ? SNAP.generated : '—') + '</span></div>';
  h += '<div class="kv"><span class="k">總期數</span><span class="v">' + DRAWS.length.toLocaleString() + '</span></div>';
  h += '<div class="kv"><span class="k">資料來源</span><span class="v" style="font-weight:400;font-size:13px">香港賽馬會官方攪珠結果</span></div>';
  h += '<div class="btnrow" style="margin-top:14px"><button class="btn" id="setRefresh" type="button">立即更新</button><button class="btn ghost" id="setReload" type="button">重新載入</button></div>';
  h += '</section><section class="card"><h2>安裝到主畫面</h2><p class="small muted" style="margin:0">iPhone：Safari 開啟本頁 → 分享 →「加入主畫面」。Android：Chrome 選單 →「安裝應用程式」或「加入主畫面」。安裝後可離線睇歷史結果。</p></section>';
  h += '<section class="card"><h2>關於</h2><p class="small muted" style="margin:0">本 app 係非官方工具，結果以香港賽馬會公佈為準。統計只作參考，不構成任何投注建議；未滿 18 歲人士不得參與博彩。問題賭徒可致電平和基金 183 4633。</p></section>';
  view().innerHTML = h;
  $$('[data-pref]').forEach(b => b.addEventListener('click', () => {
    const k = b.dataset.pref;
    prefs[k] = !prefs[k];
    b.setAttribute('aria-checked', String(prefs[k]));
    savePrefs();
  }));
  $('#setRefresh').addEventListener('click', async () => { const b = $('#setRefresh'); b.disabled = true; b.textContent = '更新中…'; await refreshLive(true); b.disabled = false; b.textContent = '立即更新'; });
  $('#setReload').addEventListener('click', async () => {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map(r => r.unregister()));
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
    } catch (e) { /* ignore */ }
    location.href = location.pathname + '?fresh=' + Date.now() + location.hash;
  });
}

/* ---- selftest ---- */
function runSelfTest() {
  const res = [];
  const t = (name, ok) => res.push({ name: name, ok: !!ok });
  t('snapshot loaded', !!SNAP && Array.isArray(SNAP.draws));
  t('draws > 4000', DRAWS.length > 4000);
  const sorted = DRAWS.every((d, i) => i === 0 || DRAWS[i - 1][1] >= d[1]);
  t('draws newest-first', sorted);
  const valid = DRAWS.every(d => d[2].length === 6 && d[2].every(n => n >= 1 && n <= 49) && (d[3] === null || !d[2].includes(d[3])));
  t('all draws 6 + special distinct', valid);
  const d133 = BY_ISSUE.get('26/133');
  t('26/133 = 9 35 37 42 44 46 +43', d133 && JSON.stringify(d133[2]) === '[9,35,37,42,44,46]' && d133[3] === 43);
  const sched = upcomingSchedule(4);
  t('schedule has future dates', sched.length >= 4 && sched.every(s => drawInstant(s.iso) > Date.now() - 86400000));
  t('first scheduled issue is 26/135', sched.length && nextIssueFor(sched[0].iso) === '26/135');
  t('wave(21)=green wave(32)=green wave(4)=blue', waveCls(21) === 'w-g' && waveCls(32) === 'w-g' && waveCls(4) === 'w-b');
  t('133 prizes 1st div 20322060', BY_ISSUE.get('26/133') && Number(BY_ISSUE.get('26/133')[8][0][0]) === 20322060);
  const s49 = since49Draws();
  const s49oldest = s49[s49.length - 1];
  t('since49 starts at 02/053 on 2002-07-04', s49oldest && s49oldest[0] === '02/053' && s49oldest[1] === '2002-07-04');
  let s49sum = 0; const s49freq = new Array(50).fill(0);
  for (const d of s49) for (const b of d[2]) { s49freq[b]++; s49sum++; }
  t('since49 freq sum = draws*6', s49.length > 3000 && s49sum === s49.length * 6);
  t('since49 ratio #49 ~13.5% #41 ~11.1% (snapshot-era)', Math.abs(s49freq[49] / s49.length * 100 - 13.46) < 0.15 && Math.abs(s49freq[41] / s49.length * 100 - 11.11) < 0.15);
  return res;
}
function renderSelfTest() {
  const res = runSelfTest();
  window.__selfTest = () => res;
  view().innerHTML = '<h1 class="viewtitle">Self-test</h1><section class="card"><ul class="statlist selftest">' +
    res.map(r => '<li><span>' + (r.ok ? '✅' : '❌') + ' ' + esc(r.name) + '</span></li>').join('') +
    '</ul><p class="small muted">Build ' + BUILD + '</p></section>';
}

/* ---------------- router ---------------- */
function parseHash() {
  const h = location.hash || '#/';
  const m = /^#\/draw\/([^?]+)/.exec(h);
  if (m) return { name: 'draw', arg: decodeURIComponent(m[1]) };
  if (h.startsWith('#/history')) return { name: 'history' };
  if (h.startsWith('#/schedule')) return { name: 'schedule' };
  if (h.startsWith('#/stats')) return { name: 'stats' };
  if (h.startsWith('#/settings')) return { name: 'settings' };
  if (h.startsWith('#/selftest')) return { name: 'selftest' };
  return { name: 'home' };
}
function route() {
  const my = ++seq;
  stopCountdown();
  if (!SNAP) return;
  const r = parseHash();
  $$('.tabbar a').forEach(a => a.classList.toggle('on', a.dataset.tab === r.name || (r.name === 'draw' && a.dataset.tab === 'history')));
  window.scrollTo(0, 0);
  if (r.name === 'home') renderHome(my);
  else if (r.name === 'history') { renderHistoryShell(); }
  else if (r.name === 'schedule') renderSchedule();
  else if (r.name === 'stats') renderStats();
  else if (r.name === 'draw') renderDraw(r.arg);
  else if (r.name === 'settings') renderSettings();
  else if (r.name === 'selftest') renderSelfTest();
}

/* ---------------- boot ---------------- */
async function boot() {
  loadPrefs();
  const ver = $('#ver');
  if (ver) ver.textContent = BUILD;
  try {
    const meta = document.querySelector('meta[name="app-build"]');
    if (meta && meta.content !== BUILD && !sessionStorage.getItem('hk6.verfix')) {
      sessionStorage.setItem('hk6.verfix', '1');
      const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
      await Promise.all(regs.map(r => r.unregister())).catch(() => {});
      const keys = await caches.keys().catch(() => []);
      await Promise.all(keys.map(k => caches.delete(k))).catch(() => {});
      location.replace(location.pathname + '?fresh=' + Date.now() + location.hash);
      return;
    }
  } catch (e) { /* ignore */ }

  try {
    const res = await fetch('data/snapshot.json');
    if (!res.ok) throw new Error('snapshot HTTP ' + res.status);
    SNAP = await res.json();
  } catch (e) {
    view().innerHTML = '<div class="notice">載入失敗：未能取得攪珠資料（' + esc(String(e.message || e)) + '）。請檢查網絡後<a href="" onclick="location.reload();return false">重新載入</a>。</div>';
    return;
  }
  mergeDraws();
  updateFresh();
  route();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then(r => r.update().catch(() => {}))
      .catch(() => {});
  }
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && prefs.autoLive && Date.now() - liveTs > 120000) refreshLive(false);
  });
  window.addEventListener('pageshow', () => {
    if (prefs.autoLive && Date.now() - liveTs > 120000) refreshLive(false);
  });
  $('#btnRefresh').addEventListener('click', () => refreshLive(true));
  if (prefs.autoLive) refreshLive(false);
}
window.addEventListener('DOMContentLoaded', boot);
window.addEventListener('unhandledrejection', e => { window.__err = String((e.reason && e.reason.stack) || e.reason); });
