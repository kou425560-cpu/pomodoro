(() => {
const $ = s => document.querySelector(s);
const C = 2 * Math.PI * 90;
const LABEL = { focus: '集中する時間', short: 'ひと休み', long: 'しっかり休む' };
const LIM = { focus: [1, 90], short: [1, 30], long: [1, 60], interval: [2, 10] };
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? { ...d, ...v } : d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const dayKey = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString('sv');
};
const fmt = s => String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
const fmtMins = m => {
  if (m < 60) return `${m}分`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}時間${r}分` : `${h}時間`;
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

// 履歴データ: { "YYYY-MM-DD": { count: 回数, mins: 集中分数 } }
let history = load('pomo-hist', {});

// 旧バージョン(pomo-stat)からのデータ引き継ぎ
const legacyStat = load('pomo-stat', null);
if (legacyStat && legacyStat.day && legacyStat.count > 0 && !history[legacyStat.day]) {
  history[legacyStat.day] = { count: legacyStat.count, mins: legacyStat.count * cfg.focus };
  save('pomo-hist', history);
}

let syncCode = localStorage.getItem('pomo-sync-code') || '';
let chartRange = 'week';
let selectedBarDay = '';

let mode = 'focus', remain = cfg.focus * 60, end = 0, tid = 0, cycle = 0, ctx, lock;
let lastKeepAlive = 0;
const total = () => cfg[mode] * 60;

// テーマ適用
function applyTheme() {
  const theme = cfg.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.body.dataset.theme = theme;
  $('#toggleTheme').setAttribute('aria-label', theme === 'dark' ? 'ライトモードに切り替え' : 'ダークモードに切り替え');
  $('meta[name=theme-color]').content = getComputedStyle(document.body).getPropertyValue('--s').trim();
}

function renderDots() {
  const iv = cfg.interval;
  const dots = $('#dots');
  if (dots.children.length !== iv) {
    dots.innerHTML = '<i></i>'.repeat(iv);
  }
  const n = mode === 'long' && cycle > 0 && cycle % iv === 0 ? iv : cycle % iv;
  dots.querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i < n));
}

function paint() {
  const secs = Math.ceil(remain);
  $('#time').textContent = fmt(secs);
  $('#progress').style.strokeDashoffset = C * (1 - remain / total());
  document.title = tid ? fmt(secs) + ' ・ ポモドーロ' : 'ポモドーロ';
}

function render() {
  document.body.dataset.mode = mode;
  $('#label').textContent = LABEL[mode];
  $('#toggle').classList.toggle('running', !!tid);
  $('#toggle').setAttribute('aria-label', tid ? '一時停止' : '開始');
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.mode === mode));
  renderDots();
  const todayData = history[dayKey(0)] || { count: 0, mins: 0 };
  $('#count').textContent = todayData.count;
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

function set(m) { stop(); mode = m; remain = total(); render(); }
function stop() { clearInterval(tid); tid = 0; release(); }
function start() {
  ensureAudio();
  lastKeepAlive = 0;
  keepAudioAlive();
  wake();
  end = Date.now() + remain * 1000;
  tid = setInterval(tick, 250);
  render();
}
function pause() { remain = Math.max(0, (end - Date.now()) / 1000); stop(); render(); }
function tick() {
  remain = (end - Date.now()) / 1000;
  if (remain <= 0) {
    finish();
  } else {
    keepAudioAlive();
    paint();
  }
}

function finish() {
  beep();
  navigator.vibrate?.([200, 100, 200]);
  if (mode === 'focus') {
    cycle++;
    const today = dayKey(0);
    const cur = history[today] || { count: 0, mins: 0 };
    history[today] = { count: cur.count + 1, mins: cur.mins + cfg.focus };
    save('pomo-hist', history);
    if (syncCode) syncWithCloud();
  }
  const next = mode === 'focus' ? (cycle % cfg.interval === 0 ? 'long' : 'short') : 'focus';
  set(next);
  if (cfg.auto) start();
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

async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch {} }
function release() { lock?.release().catch(() => {}); lock = null; }

// ================= 統計・グラフ描画 =================
function calcStreak() {
  let streak = 0;
  let offset = (history[dayKey(0)]?.count || 0) > 0 ? 0 : -1;
  while (true) {
    const d = dayKey(offset);
    if ((history[d]?.count || 0) > 0) {
      streak++;
      offset--;
    } else {
      break;
    }
  }
  return streak;
}

function renderStats() {
  const allDays = Object.values(history);
  const totalMins = allDays.reduce((s, v) => s + (v.mins || 0), 0);
  const todayMins = history[dayKey(0)]?.mins || 0;

  $('#statStreak').textContent = `${calcStreak()}日`;
  $('#statTotal').textContent = fmtMins(totalMins);
  $('#statToday').textContent = fmtMins(todayMins);

  const daysCount = chartRange === 'week' ? 7 : 30;
  const items = [];
  for (let i = daysCount - 1; i >= 0; i--) {
    const k = dayKey(-i);
    const d = new Date();
    d.setDate(d.getDate() - i);
    const v = history[k] || { count: 0, mins: 0 };
    items.push({
      key: k,
      dateObj: d,
      mins: v.mins || 0,
      count: v.count || 0,
      isToday: i === 0
    });
  }

  const rangeTotal = items.reduce((s, x) => s + x.mins, 0);
  const maxMins = Math.max(25, ...items.map(x => x.mins));
  const barsEl = $('#chartBars');
  barsEl.className = 'bars' + (chartRange === 'month' ? ' is-month' : '');

  const weekNames = ['日', '月', '火', '水', '木', '金', '土'];
  barsEl.innerHTML = items.map((item, idx) => {
    const pct = Math.round((item.mins / maxMins) * 100);
    const lbl = chartRange === 'week'
      ? (item.isToday ? '今日' : weekNames[item.dateObj.getDay()])
      : (item.isToday ? '今日' : (idx % 5 === 0 ? `${item.dateObj.getMonth() + 1}/${item.dateObj.getDate()}` : ''));
    const cls = [
      'bar-col',
      item.mins > 0 ? 'has-data' : '',
      item.isToday ? 'is-today' : '',
      selectedBarDay === item.key ? 'active' : ''
    ].filter(Boolean).join(' ');

    return `<div class="${cls}" data-day="${item.key}" data-mins="${item.mins}" data-count="${item.count}">
      <span class="bar-val">${item.mins > 0 ? item.mins : ''}</span>
      <div class="bar-fill" style="height:${Math.max(4, pct)}%"></div>
      <span class="bar-lbl">${lbl}</span>
    </div>`;
  }).join('');

  if (selectedBarDay) {
    const target = items.find(x => x.key === selectedBarDay);
    if (target) {
      const m = target.dateObj.getMonth() + 1, d = target.dateObj.getDate();
      $('#chartDetail').textContent = `${m}/${d}: ${fmtMins(target.mins)} (${target.count}回)`;
      return;
    }
  }
  $('#chartDetail').textContent = `期間合計 ${fmtMins(rangeTotal)}`;
}

// ================= クラウド同期 (Cloudflare KV) =================
function mergeLocal(remoteHist) {
  for (const [day, val] of Object.entries(remoteHist || {})) {
    const cur = history[day] || { count: 0, mins: 0 };
    history[day] = {
      count: Math.max(cur.count || 0, Number(val.count) || 0),
      mins: Math.max(cur.mins || 0, Number(val.mins) || 0)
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
    document.body.classList.add('open-settings');
    $('#sheet').inert = false;
  } else {
    selectedBarDay = '';
    renderStats();
    document.body.classList.add('open-stats');
    $('#statsSheet').inert = false;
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
$('#toggle').onclick = () => (tid ? pause() : start());
$('#reset').onclick = () => set(mode);
$('#skip').onclick = () => {
  const next = mode === 'focus' ? ((cycle + 1) % cfg.interval === 0 ? 'long' : 'short') : 'focus';
  set(next);
};
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => set(b.dataset.mode));

document.addEventListener('pointerdown', () => {
  if (tid) ensureAudio();
}, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && tid) {
    ensureAudio();
    tick();
    wake();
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
    renderStats();
  };
});
$('#chartBars').onclick = e => {
  const col = e.target.closest('.bar-col');
  if (!col) return;
  selectedBarDay = selectedBarDay === col.dataset.day ? '' : col.dataset.day;
  renderStats();
};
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
}

$('#sheet').addEventListener('click', e => {
  const b = e.target.closest('[data-k]');
  if (b) {
    const k = b.dataset.k, [lo, hi] = LIM[k];
    cfg[k] = Math.min(hi, Math.max(lo, cfg[k] + +b.dataset.d));
    save('pomo-cfg', cfg);
    syncSheet();
    if (k === 'interval') renderDots();
    if (!tid && k === mode) { remain = total(); render(); }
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
render();
if (syncCode) syncWithCloud(false);
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js'));
})();
