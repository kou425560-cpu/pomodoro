(() => {
const $ = s => document.querySelector(s);
const C = 2 * Math.PI * 90;
const LABEL = {
  focus: '集中する時間',
  short: 'ひと休み',
  long: 'しっかり休む',
  stopwatch: 'ストップウォッチ（記録なし）'
};
const LIM = { focus: [1, 90], short: [1, 30], long: [1, 60], interval: [2, 10] };
const WEEK_NAMES = ['日', '月', '火', '水', '木', '金', '土'];
const VALID_MODES = ['focus', 'short', 'long'];
const SW_KEY = 'pomo-sw';
const POMO_KEY = 'pomo-pomo';
const HM_WEEKS = 26;

const load = (k, d) => {
  try {
    const v = JSON.parse(localStorage.getItem(k));
    return v && typeof v === 'object' ? { ...d, ...v } : d;
  } catch {
    return d;
  }
};
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

const formatDateKey = d => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
const dayKey = (offsetDays = 0) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + offsetDays);
  return formatDateKey(d);
};
const fmt = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
const fmtSw = s => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
};
const fmtMins = m => {
  if (m < 60) return `${m}分`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}時間${r}分` : `${h}時間`;
};
const fmtDetailLabel = (dateKey, mins, count) => {
  const [y, m, d] = dateKey.split('-').map(Number);
  const wk = WEEK_NAMES[new Date(y, m - 1, d, 12).getDay()];
  return `${y}/${m}/${d} (${wk}): ${fmtMins(mins)} (${count}回)`;
};

let cfg = load('pomo-cfg', {
  focus: 25,
  short: 5,
  long: 15,
  interval: 4,
  auto: false,
  sound: true,
  tone: 'bell',
  volume: 0.7,
  theme: ''
});

// 履歴データ: { "YYYY-MM-DD": { count: 回数, mins: 集中分数 } } (既存形式を維持)
let history = load('pomo-hist', {});

// 旧バージョン(pomo-stat)からのデータ引き継ぎ
const legacyStat = load('pomo-stat', null);
if (legacyStat && legacyStat.day && legacyStat.count > 0 && !history[legacyStat.day]) {
  history[legacyStat.day] = { count: legacyStat.count, mins: legacyStat.count * cfg.focus };
  save('pomo-hist', history);
}

// ストップウォッチ状態（学習記録とは完全分離）
const readSw = () => {
  const raw = load(SW_KEY, { running: false, startAt: 0, elapsedMs: 0 });
  const startAt = Math.max(0, Number(raw.startAt) || 0);
  const elapsedMs = Math.max(0, Number(raw.elapsedMs) || 0);
  return {
    running: !!raw.running && startAt > 0,
    startAt,
    elapsedMs
  };
};
let sw = readSw();
const saveSw = () => save(SW_KEY, sw);
const getSwElapsedMs = () => {
  if (!sw.running) return Math.max(0, sw.elapsedMs);
  return Math.max(0, sw.elapsedMs + Math.max(0, Date.now() - sw.startAt));
};

// ポモドーロ進行状態（リロード・タブクローズ保護用、学習記録とは別キー）
const readPomo = () => {
  const fallback = {
    mode: 'focus',
    running: false,
    remain: cfg.focus * 60,
    end: 0,
    cycle: 0,
    sessionTotalSec: 0
  };
  let raw;
  try {
    raw = JSON.parse(localStorage.getItem(POMO_KEY));
  } catch {
    return fallback;
  }
  if (!raw || typeof raw !== 'object') return fallback;
  const m = VALID_MODES.includes(raw.mode) ? raw.mode : 'focus';
  const defaultSec = cfg[m] * 60;
  const cycleVal = Math.max(0, Math.floor(Number(raw.cycle) || 0));
  const sessionTotal = m === 'focus' ? Math.max(0, Number(raw.sessionTotalSec) || 0) : 0;
  const endVal = Math.max(0, Number(raw.end) || 0);
  const running = !!raw.running && endVal > 0;
  const rawRemain = Number(raw.remain);
  const capSec = sessionTotal > 0 ? sessionTotal : defaultSec;
  let remainVal = Number.isFinite(rawRemain) ? Math.max(0, Math.min(rawRemain, capSec)) : defaultSec;
  let cleanTotal = sessionTotal;
  if (running) {
    remainVal = Math.max(0, (endVal - Date.now()) / 1000);
  } else if (remainVal <= 0) {
    remainVal = defaultSec;
    cleanTotal = 0;
  }
  return {
    mode: m,
    running,
    remain: remainVal,
    end: running ? endVal : 0,
    cycle: cycleVal,
    sessionTotalSec: cleanTotal
  };
};

let syncCode = localStorage.getItem('pomo-sync-code') || '';
let chartRange = 'week';
let selectedBarDay = '';
let statsDefaultDetail = '期間合計 0分';

const initialPomo = readPomo();
let view = 'pomo'; // 'pomo' | 'stopwatch'
let mode = initialPomo.mode;
let remain = initialPomo.remain;
let end = initialPomo.end;
let tid = 0;
let cycle = initialPomo.cycle;
let sessionTotalSec = initialPomo.sessionTotalSec;
let ctx, lock;
let swTid = 0;
let lastSwTitleSec = -1;
let lastKeepAlive = 0;
let labelNotice = '';
let noticeTid = 0;
let cycleNoticeTid = 0;

const total = () => (mode === 'focus' && sessionTotalSec > 0 ? sessionTotalSec : cfg[mode] * 60);
const getCyclePos = () => {
  const iv = cfg.interval;
  return mode === 'long' && cycle > 0 && cycle % iv === 0 ? iv : cycle % iv;
};

const savePomo = () => {
  save(POMO_KEY, {
    mode,
    running: !!tid,
    remain: tid ? Math.max(0, (end - Date.now()) / 1000) : Math.max(0, remain),
    end: tid ? end : 0,
    cycle,
    sessionTotalSec: mode === 'focus' ? sessionTotalSec : 0
  });
};

function showLabelNotice(msg) {
  clearTimeout(noticeTid);
  labelNotice = msg;
  if (view === 'pomo') $('#label').textContent = msg;
  noticeTid = setTimeout(() => {
    labelNotice = '';
    noticeTid = 0;
    if (view === 'pomo') $('#label').textContent = LABEL[mode];
  }, 2800);
}

// テーマ適用
function applyTheme() {
  const theme = cfg.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.body.dataset.theme = theme;
  $('#toggleTheme').setAttribute('aria-label', theme === 'dark' ? 'ライトモードに切り替え' : 'ダークモードに切り替え');
  $('meta[name=theme-color]').content = getComputedStyle(document.body).getPropertyValue('--s').trim();
}

function updateCycleStatus() {
  const iv = cfg.interval;
  const n = getCyclePos();
  $('#cycleStatus').textContent = cycleNoticeTid ? 'リセットしました' : `現在 ${n}/${iv} 回`;
  $('#resetCycleBtn').disabled = n === 0;
}

function renderDots() {
  const iv = cfg.interval;
  const dots = $('#dots');
  if (dots.children.length !== iv) {
    dots.innerHTML = '<i></i>'.repeat(iv);
  }
  const n = getCyclePos();
  dots.querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i < n));
  updateCycleStatus();
}

function paint() {
  const timeEl = $('#time');
  if (view === 'stopwatch') {
    const ms = getSwElapsedMs();
    const secs = Math.floor(ms / 1000);
    const text = fmtSw(secs);
    timeEl.textContent = text;
    timeEl.classList.toggle('is-long', secs >= 3600);
    const frac = (ms % 60000) / 60000;
    $('#progress').style.strokeDashoffset = C * (1 - frac);
    document.title = sw.running ? `計測 ${text} ・ ポモドーロ` : 'ポモドーロ';
    return;
  }

  timeEl.classList.remove('is-long');
  const secs = Math.ceil(remain);
  timeEl.textContent = fmt(secs);
  $('#progress').style.strokeDashoffset = C * (1 - Math.min(1, remain / total()));
  if (tid) {
    document.title = `${fmt(secs)} ・ ポモドーロ`;
  } else if (sw.running) {
    document.title = `計測 ${fmtSw(Math.floor(getSwElapsedMs() / 1000))} ・ ポモドーロ`;
  } else {
    document.title = 'ポモドーロ';
  }
}

function render() {
  const activeMode = view === 'stopwatch' ? 'stopwatch' : mode;
  const isRunning = view === 'stopwatch' ? sw.running : !!tid;
  document.body.dataset.mode = activeMode;
  $('#label').textContent = view === 'pomo' && labelNotice ? labelNotice : LABEL[activeMode];
  $('#toggle').classList.toggle('running', isRunning);
  $('#toggle').setAttribute('aria-label', isRunning ? '一時停止' : '開始');
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.mode === activeMode));
  renderDots();
  const todayData = history[dayKey(0)] || { count: 0, mins: 0 };
  $('#count').textContent = todayData.count || 0;
  $('meta[name=theme-color]').content = getComputedStyle(document.body).getPropertyValue('--s').trim();
  paint();
}

async function ensureAudio() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== 'running') {
      await ctx.resume();
    }
  } catch {}
}

// iOS Safariで待機中に音声エンジンが休止するのを防ぐ無音キープアライブ
function keepAudioAlive() {
  if (!cfg.sound || !ctx) return;
  const now = Date.now();
  if (now - lastKeepAlive < 5000) return;
  lastKeepAlive = now;
  try {
    if (ctx.state !== 'running') ctx.resume();
    const buf = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
  } catch {}
}

// 途中終了した集中セッションの経過分数を記録（count・cycleは増やさない）
function recordPartialFocus() {
  if (mode !== 'focus' || sessionTotalSec <= 0) return 0;
  const currentRemain = tid ? Math.max(0, (end - Date.now()) / 1000) : Math.max(0, remain);
  const displayedRemain = Math.ceil(currentRemain);
  const elapsedSec = Math.max(0, sessionTotalSec - displayedRemain);
  const mins = Math.floor(elapsedSec / 60);
  sessionTotalSec = 0; // 二重計上を防ぐため先にリセット
  if (mins <= 0) return 0;

  const today = dayKey(0);
  const cur = history[today] || { count: 0, mins: 0 };
  history[today] = {
    count: Number(cur.count) || 0,
    mins: (Number(cur.mins) || 0) + mins
  };
  save('pomo-hist', history);
  if (syncCode) syncWithCloud();
  showLabelNotice(`${fmtMins(mins)}を記録しました`);
  if (document.body.classList.contains('open-stats')) renderStats();
  return mins;
}

// ポモドーロ制御
function set(m) {
  recordPartialFocus();
  stop();
  view = 'pomo';
  mode = m;
  remain = total();
  savePomo();
  render();
}
function stop() { clearInterval(tid); tid = 0; syncWakeLock(); }
function start() {
  ensureAudio();
  lastKeepAlive = 0;
  keepAudioAlive();
  if (remain <= 0) remain = total();
  if (mode === 'focus' && sessionTotalSec <= 0) {
    sessionTotalSec = Math.round(remain);
  }
  end = Date.now() + remain * 1000;
  tid = setInterval(tick, 250);
  savePomo();
  syncWakeLock();
  render();
}
function pause() {
  remain = Math.max(0, (end - Date.now()) / 1000);
  stop();
  savePomo();
  render();
}
function tick() {
  remain = (end - Date.now()) / 1000;
  if (remain <= 0) {
    finish();
  } else {
    keepAudioAlive();
    if (view === 'pomo') paint();
  }
}

function finish({ fromRestore = false } = {}) {
  if (!fromRestore) {
    beep();
    navigator.vibrate?.([200, 100, 200]);
  }
  let completedMins = 0;
  if (mode === 'focus') {
    completedMins = sessionTotalSec > 0 ? Math.max(1, Math.round(sessionTotalSec / 60)) : cfg.focus;
    cycle++;
    const today = dayKey(0);
    const cur = history[today] || { count: 0, mins: 0 };
    history[today] = {
      count: (Number(cur.count) || 0) + 1,
      mins: (Number(cur.mins) || 0) + completedMins
    };
    save('pomo-hist', history);
    if (syncCode) syncWithCloud();
  }
  const next = mode === 'focus' ? (cycle % cfg.interval === 0 ? 'long' : 'short') : 'focus';
  stop();
  sessionTotalSec = 0;
  mode = next;
  remain = total();
  if (!fromRestore && cfg.auto) {
    start();
  } else {
    savePomo();
  }
  if (fromRestore && completedMins > 0) {
    showLabelNotice(`${fmtMins(completedMins)}を記録しました`);
  }
  render();
  if (document.body.classList.contains('open-stats')) renderStats();
}

// ストップウォッチ制御（記録なし・localStorageで画面クローズ後も継続）
function startSwLoop() {
  if (swTid) return;
  lastSwTitleSec = -1;
  swTid = setInterval(() => {
    if (view === 'stopwatch') {
      paint();
    } else if (!tid && sw.running) {
      const sec = Math.floor(getSwElapsedMs() / 1000);
      if (sec !== lastSwTitleSec) {
        lastSwTitleSec = sec;
        document.title = `計測 ${fmtSw(sec)} ・ ポモドーロ`;
      }
    }
  }, 100);
}
function stopSwLoop() {
  clearInterval(swTid);
  swTid = 0;
}
function startSw() {
  if (sw.running) return;
  sw.running = true;
  sw.startAt = Date.now();
  saveSw();
  startSwLoop();
  syncWakeLock();
  render();
}
function pauseSw() {
  if (!sw.running) return;
  sw.elapsedMs = getSwElapsedMs();
  sw.running = false;
  sw.startAt = 0;
  saveSw();
  stopSwLoop();
  syncWakeLock();
  render();
}
function resetSw() {
  sw = { running: false, startAt: 0, elapsedMs: 0 };
  saveSw();
  stopSwLoop();
  syncWakeLock();
  render();
}

// 終了音（ベル・木琴・やわらかいチャイム）
async function beep(force = false) {
  if ((!cfg.sound && !force) || cfg.volume <= 0) return;
  await ensureAudio();
  if (!ctx) return;

  const vol = cfg.volume;
  const now = ctx.currentTime;

  if (cfg.tone === 'bell') {
    [0, 0.34].forEach((offset, idx) => {
      const base = idx === 0 ? 1046.5 : 1318.51;
      [1, 2.0, 2.98].forEach((ratio, h) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = now + offset;
        const amp = (vol * 0.28) / (h + 1);
        const dur = idx === 1 ? 1.1 : 0.45;
        o.type = 'sine';
        o.frequency.setValueAtTime(base * ratio, t);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(amp, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(ctx.destination);
        o.start(t); o.stop(t + dur + 0.02);
      });
    });
  } else if (cfg.tone === 'marimba') {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const t = now + i * 0.13;
      const o = ctx.createOscillator(), o2 = ctx.createOscillator();
      const g = ctx.createGain(), g2 = ctx.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(freq, t);
      o2.type = 'triangle'; o2.frequency.setValueAtTime(freq * 4, t);
      g2.gain.setValueAtTime(vol * 0.12, t);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol * 0.38, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      o.connect(g); o2.connect(g2).connect(g); g.connect(ctx.destination);
      o.start(t); o2.start(t); o.stop(t + 0.3); o2.stop(t + 0.05);
    });
  } else {
    [349.23, 440.0, 523.25, 659.25].forEach((freq, i) => {
      const t = now + i * 0.18;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = i % 2 === 0 ? 'sine' : 'triangle';
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol * 0.22, t + 0.09);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
      o.connect(g).connect(ctx.destination);
      o.start(t); o.stop(t + 1.4);
    });
  }
}

async function syncWakeLock() {
  const need = !!tid || (view === 'stopwatch' && sw.running);
  if (need && !lock) {
    try { lock = await navigator.wakeLock?.request('screen'); } catch {}
  } else if (!need && lock) {
    lock.release().catch(() => {});
    lock = null;
  }
}

// ================= 統計・グラフ・ヒートマップ描画 =================
const hasDayRecord = d => {
  const v = history[d];
  return (Number(v?.mins) || 0) > 0 || (Number(v?.count) || 0) > 0;
};

function calcStreak() {
  let streak = 0;
  let offset = hasDayRecord(dayKey(0)) ? 0 : -1;
  while (hasDayRecord(dayKey(offset))) {
    streak++;
    offset--;
  }
  return streak;
}

function getHeatmapLevel(mins) {
  if (mins <= 0) return 0;
  if (mins < 30) return 1;
  if (mins < 60) return 2;
  if (mins < 120) return 3;
  return 4;
}

function renderHeatmap(scrollToEnd = false) {
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const todayKey = formatDateKey(today);
  const endSat = new Date(today);
  endSat.setDate(today.getDate() + (6 - today.getDay()));
  const startDate = new Date(endSat);
  startDate.setDate(endSat.getDate() - (HM_WEEKS * 7 - 1));

  // 月ラベル計算（重なり防止のため最低2列間隔）
  const monthMarks = [];
  let lastLabelCol = -99;
  for (let w = 0; w < HM_WEEKS; w++) {
    let monthNum = null;
    for (let d = 0; d < 7; d++) {
      const cd = new Date(startDate);
      cd.setDate(startDate.getDate() + w * 7 + d);
      if (cd.getDate() === 1) {
        monthNum = cd.getMonth() + 1;
        break;
      }
    }
    if (w === 0 && monthNum === null) {
      const nextHasFirst = Array.from({ length: 7 }, (_, d) => {
        const cd = new Date(startDate);
        cd.setDate(startDate.getDate() + 7 + d);
        return cd.getDate() === 1;
      }).some(Boolean);
      if (!nextHasFirst) {
        monthNum = startDate.getMonth() + 1;
      }
    }
    if (monthNum !== null && w - lastLabelCol >= 2) {
      monthMarks.push({ col: w + 1, label: `${monthNum}月` });
      lastLabelCol = w;
    }
  }
  $('#hmMonths').innerHTML = monthMarks
    .map(m => `<span style="grid-column:${m.col}">${m.label}</span>`)
    .join('');

  let rangeTotal = 0;
  let activeDays = 0;
  let selectedText = '';
  const cells = [];

  for (let w = 0; w < HM_WEEKS; w++) {
    for (let d = 0; d < 7; d++) {
      const cd = new Date(startDate);
      cd.setDate(startDate.getDate() + w * 7 + d);
      if (cd > today) {
        cells.push('<span class="hm-cell is-future" aria-hidden="true"></span>');
        continue;
      }
      const key = formatDateKey(cd);
      const v = history[key] || { count: 0, mins: 0 };
      const mins = Number(v.mins) || 0;
      const count = Number(v.count) || 0;
      rangeTotal += mins;
      if (mins > 0) activeDays++;

      const lv = getHeatmapLevel(mins);
      const label = fmtDetailLabel(key, mins, count);
      if (selectedBarDay === key) selectedText = label;

      const cls = [
        'hm-cell',
        `lv-${lv}`,
        key === todayKey ? 'is-today' : '',
        selectedBarDay === key ? 'active' : ''
      ].filter(Boolean).join(' ');

      cells.push(`<button type="button" class="${cls}" data-day="${key}" data-mins="${mins}" data-count="${count}" aria-label="${label}" title="${label}"></button>`);
    }
  }

  $('#hmGrid').innerHTML = cells.join('');
  statsDefaultDetail = `合計 ${fmtMins(rangeTotal)} ・ ${activeDays}日記録`;
  $('#chartDetail').textContent = selectedText || statsDefaultDetail;

  if (scrollToEnd) {
    requestAnimationFrame(() => {
      const scroller = $('#hmScroll');
      scroller.scrollLeft = scroller.scrollWidth;
    });
  }
}

function renderStats(scrollHeatmap = false) {
  const allDays = Object.values(history);
  const totalMins = allDays.reduce((s, v) => s + (Number(v?.mins) || 0), 0);
  const todayMins = Number(history[dayKey(0)]?.mins) || 0;

  $('#statStreak').textContent = `${calcStreak()}日`;
  $('#statTotal').textContent = fmtMins(totalMins);
  $('#statToday').textContent = fmtMins(todayMins);

  const barsEl = $('#chartBars');
  const hmWrap = $('#heatmapWrap');

  if (chartRange === 'half') {
    barsEl.hidden = true;
    hmWrap.hidden = false;
    renderHeatmap(scrollHeatmap);
    return;
  }

  barsEl.hidden = false;
  hmWrap.hidden = true;

  const daysCount = chartRange === 'week' ? 7 : 30;
  const items = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const k = formatDateKey(d);
    const v = history[k] || { count: 0, mins: 0 };
    items.push({
      key: k,
      dateObj: d,
      mins: Number(v.mins) || 0,
      count: Number(v.count) || 0,
      isToday: i === 0
    });
  }

  const rangeTotal = items.reduce((s, x) => s + x.mins, 0);
  const maxMins = Math.max(25, ...items.map(x => x.mins));
  barsEl.className = 'bars' + (chartRange === 'month' ? ' is-month' : '');

  barsEl.innerHTML = items.map((item, idx) => {
    const pct = item.mins > 0 ? Math.max(4, (item.mins / maxMins) * 100) : 0;
    const lbl = chartRange === 'week'
      ? (item.isToday ? '今日' : WEEK_NAMES[item.dateObj.getDay()])
      : (item.isToday ? '今日' : (idx % 5 === 0 ? `${item.dateObj.getMonth() + 1}/${item.dateObj.getDate()}` : ''));
    const cls = [
      'bar-col',
      item.mins > 0 ? 'has-data' : '',
      item.isToday ? 'is-today' : '',
      selectedBarDay === item.key ? 'active' : ''
    ].filter(Boolean).join(' ');

    return `<div class="${cls}" data-day="${item.key}" data-mins="${item.mins}" data-count="${item.count}">
      <span class="bar-val">${item.mins > 0 ? item.mins : ''}</span>
      <div class="bar-track"><div class="bar-fill" style="height:${pct.toFixed(1)}%"></div></div>
      <span class="bar-lbl">${lbl}</span>
    </div>`;
  }).join('');

  statsDefaultDetail = `期間合計 ${fmtMins(rangeTotal)}`;
  if (selectedBarDay) {
    const target = items.find(x => x.key === selectedBarDay);
    if (target) {
      $('#chartDetail').textContent = fmtDetailLabel(target.key, target.mins, target.count);
      return;
    }
  }
  $('#chartDetail').textContent = statsDefaultDetail;
}

// ================= クラウド同期 (Cloudflare KV) =================
function mergeLocal(remoteHist) {
  for (const [day, val] of Object.entries(remoteHist || {})) {
    const cur = history[day] || { count: 0, mins: 0 };
    history[day] = {
      count: Math.max(Number(cur.count) || 0, Number(val.count) || 0),
      mins: Math.max(Number(cur.mins) || 0, Number(val.mins) || 0)
    };
  }
  save('pomo-hist', history);
}

function generateSyncCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const part = () => Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `${part()}-${part()}`;
}

function updateSyncUI(statusText = '') {
  const linked = !!syncCode;
  $('#syncUnlinked').hidden = linked;
  $('#syncLinked').hidden = !linked;
  $('#syncNowBtn').hidden = !linked;
  $('#statsSyncHint').hidden = linked;
  if (linked) {
    $('#activeCode').textContent = syncCode;
    $('#syncStatus').textContent = statusText || '連携中';
  } else {
    $('#syncStatus').textContent = statusText || '未連携';
  }
}

async function syncWithCloud(create = false) {
  if (!syncCode) return false;
  updateSyncUI('同期中...');
  try {
    const res = await fetch('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: syncCode, history, create })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      updateSyncUI(data.error === 'NOT_FOUND' ? 'コードが見つかりません' : '同期エラー');
      return false;
    }
    mergeLocal(data.history);
    render();
    if (document.body.classList.contains('open-stats')) renderStats();
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    updateSyncUI(`同期済み (${hhmm})`);
    return true;
  } catch {
    updateSyncUI('オフライン（端末に保存）');
    return false;
  }
}

// ================= イベント登録 =================
const closeAllSheets = () => {
  document.body.classList.remove('open-settings', 'open-stats');
  $('#sheet').inert = true;
  $('#statsSheet').inert = true;
};
const openSheet = type => {
  closeAllSheets();
  if (type === 'settings') {
    clearTimeout(cycleNoticeTid);
    cycleNoticeTid = 0;
    updateCycleStatus();
    document.body.classList.add('open-settings');
    $('#sheet').inert = false;
  } else {
    selectedBarDay = '';
    document.body.classList.add('open-stats');
    $('#statsSheet').inert = false;
    renderStats(chartRange === 'half');
  }
};

$('#openSettings').onclick = () => openSheet('settings');
$('#openStats').onclick = () => openSheet('stats');
$('#scrim').onclick = closeAllSheets;
document.querySelectorAll('[data-close]').forEach(b => b.onclick = closeAllSheets);

$('#toggleTheme').onclick = () => {
  cfg.theme = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
  save('pomo-cfg', cfg);
  applyTheme();
};

$('#toggle').onclick = () => {
  if (view === 'stopwatch') {
    sw.running ? pauseSw() : startSw();
  } else {
    tid ? pause() : start();
  }
};

$('#reset').onclick = () => {
  if (view === 'stopwatch') {
    resetSw();
  } else {
    set(mode);
  }
};

$('#skip').onclick = () => {
  if (view === 'stopwatch') return;
  const next = mode === 'focus' ? ((cycle + 1) % cfg.interval === 0 ? 'long' : 'short') : 'focus';
  set(next);
};

document.querySelectorAll('.tabs button').forEach(b => {
  b.onclick = () => {
    const target = b.dataset.mode;
    if (target === 'stopwatch') {
      view = 'stopwatch';
      if (sw.running) startSwLoop();
      syncWakeLock();
      render();
      return;
    }
    if (view === 'stopwatch') {
      view = 'pomo';
      if (!sw.running) stopSwLoop();
      if (target === mode) {
        syncWakeLock();
        render();
        return;
      }
    } else if (target === mode) {
      // 選択中のタブを再クリックしても誤リセット・途中記録しない
      return;
    }
    set(target);
  };
});

document.addEventListener('pointerdown', () => {
  if (tid) ensureAudio();
}, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (tid) { ensureAudio(); tick(); }
    if (sw.running) { startSwLoop(); paint(); }
    syncWakeLock();
  }
});
window.addEventListener('pagehide', () => {
  if (tid || sessionTotalSec > 0) savePomo();
});
window.addEventListener('storage', e => {
  if (e.key === SW_KEY) {
    sw = readSw();
    if (sw.running) startSwLoop();
    else stopSwLoop();
    syncWakeLock();
    render();
  } else if (e.key === 'pomo-hist') {
    history = load('pomo-hist', {});
    render();
    if (document.body.classList.contains('open-stats')) renderStats();
  }
});
document.addEventListener('keydown', e => {
  if (e.code === 'Space' && !e.target.closest('button,input')) { e.preventDefault(); $('#toggle').click(); }
  if (e.code === 'Escape') closeAllSheets();
});

// 統計画面内イベント
document.querySelectorAll('[data-range]').forEach(b => {
  b.onclick = () => {
    chartRange = b.dataset.range;
    selectedBarDay = '';
    document.querySelectorAll('[data-range]').forEach(x => x.setAttribute('aria-checked', x === b));
    renderStats(chartRange === 'half');
  };
});
$('#chartBars').onclick = e => {
  const col = e.target.closest('.bar-col');
  if (!col) return;
  selectedBarDay = selectedBarDay === col.dataset.day ? '' : col.dataset.day;
  renderStats();
};
$('#hmGrid').onclick = e => {
  const cell = e.target.closest('.hm-cell:not(.is-future)');
  if (!cell) return;
  selectedBarDay = selectedBarDay === cell.dataset.day ? '' : cell.dataset.day;
  renderStats(false);
};
$('#hmGrid').addEventListener('pointerover', e => {
  if (e.pointerType !== 'mouse') return;
  const cell = e.target.closest('.hm-cell:not(.is-future)');
  if (!cell) return;
  $('#chartDetail').textContent = fmtDetailLabel(cell.dataset.day, Number(cell.dataset.mins) || 0, Number(cell.dataset.count) || 0);
});
$('#hmGrid').addEventListener('pointerleave', () => {
  if (selectedBarDay) {
    const v = history[selectedBarDay] || { count: 0, mins: 0 };
    $('#chartDetail').textContent = fmtDetailLabel(selectedBarDay, Number(v.mins) || 0, Number(v.count) || 0);
  } else {
    $('#chartDetail').textContent = statsDefaultDetail;
  }
});
$('#syncNowBtn').onclick = () => syncWithCloud(false);

// 設定画面内イベント
function syncSheet() {
  ['focus', 'short', 'long'].forEach(k => $(`[data-out=${k}]`).textContent = cfg[k] + '分');
  $('[data-out=interval]').textContent = cfg.interval + '回';
  $('#auto').checked = cfg.auto;
  $('#sound').checked = cfg.sound;
  $('#soundOpts').classList.toggle('disabled', !cfg.sound);
  document.querySelectorAll('[data-tone]').forEach(b => b.setAttribute('aria-checked', b.dataset.tone === cfg.tone));
  const pct = Math.round(cfg.volume * 100);
  $('#volume').value = pct;
  $('#volOut').textContent = pct + '%';
  updateCycleStatus();
}

$('#sheet').addEventListener('click', e => {
  const b = e.target.closest('[data-k]');
  if (b) {
    const k = b.dataset.k, [lo, hi] = LIM[k];
    cfg[k] = Math.min(hi, Math.max(lo, cfg[k] + +b.dataset.d));
    save('pomo-cfg', cfg);
    if (k === 'interval') {
      clearTimeout(cycleNoticeTid);
      cycleNoticeTid = 0;
      renderDots();
    }
    syncSheet();
    if (!tid && k === mode && !(k === 'focus' && sessionTotalSec > 0)) {
      remain = total();
      savePomo();
      if (view === 'pomo') render();
    }
    return;
  }
  const toneBtn = e.target.closest('[data-tone]');
  if (toneBtn) {
    cfg.tone = toneBtn.dataset.tone;
    save('pomo-cfg', cfg);
    syncSheet();
    beep(true);
  }
});

$('#resetCycleBtn').onclick = () => {
  if (cycle === 0 && getCyclePos() === 0) return;
  cycle = 0;
  savePomo();
  clearTimeout(cycleNoticeTid);
  cycleNoticeTid = setTimeout(() => {
    cycleNoticeTid = 0;
    updateCycleStatus();
  }, 1800);
  renderDots();
  showLabelNotice('サイクルをリセットしました');
};

$('#auto').onchange = e => { cfg.auto = e.target.checked; save('pomo-cfg', cfg); };
$('#sound').onchange = e => {
  cfg.sound = e.target.checked;
  save('pomo-cfg', cfg);
  syncSheet();
  if (cfg.sound) beep(true);
};
$('#volume').oninput = e => {
  cfg.volume = Number(e.target.value) / 100;
  $('#volOut').textContent = e.target.value + '%';
};
$('#volume').onchange = () => { save('pomo-cfg', cfg); beep(true); };

// 同期コード操作
$('#createCodeBtn').onclick = async () => {
  syncCode = generateSyncCode();
  localStorage.setItem('pomo-sync-code', syncCode);
  updateSyncUI();
  await syncWithCloud(true);
};

$('#linkCodeBtn').onclick = async () => {
  const input = $('#codeInput').value.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (input.length < 6) {
    updateSyncUI('正しいコードを入力してください');
    return;
  }
  const prev = syncCode;
  syncCode = input;
  const ok = await syncWithCloud(false);
  if (ok) {
    localStorage.setItem('pomo-sync-code', syncCode);
    $('#codeInput').value = '';
  } else {
    syncCode = prev;
    if (!prev) localStorage.removeItem('pomo-sync-code');
    updateSyncUI('コードが見つかりません');
  }
};

$('#copyCodeBtn').onclick = async () => {
  if (!syncCode) return;
  try {
    await navigator.clipboard.writeText(syncCode);
    $('#copyCodeBtn').textContent = '完了';
    setTimeout(() => { $('#copyCodeBtn').textContent = 'コピー'; }, 1500);
  } catch {}
};

$('#unlinkCodeBtn').onclick = () => {
  syncCode = '';
  localStorage.removeItem('pomo-sync-code');
  updateSyncUI('解除しました');
};

// 初期化
applyTheme();
syncSheet();
updateSyncUI();
if (initialPomo.running) {
  if (remain <= 0) {
    finish({ fromRestore: true });
  } else {
    tid = setInterval(tick, 250);
  }
}
if (sw.running) {
  startSwLoop();
  if (!tid) view = 'stopwatch';
}
syncWakeLock();
render();
if (syncCode) syncWithCloud(false);
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js'));
})();
