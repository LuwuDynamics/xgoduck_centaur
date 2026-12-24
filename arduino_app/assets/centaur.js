'use strict';
const $ = id => document.getElementById(id);
const controls = [...document.querySelectorAll('[data-key]')];
const held = new Map();
const head = [...document.querySelectorAll('#head-sliders input')];
function resetHead() {
  for (const slider of head) {
    slider.value = slider.defaultValue;
    slider.nextElementSibling.value = slider.value + '°';
  }
}
for (const slider of head) {
  // The regular 100 ms command carries live changes without flooding the board.
  slider.oninput = () => { slider.nextElementSibling.value = slider.value + '°'; };
  slider.onchange = () => { if (ready) update(); };
}
$('head-reset').onclick = () => { resetHead(); if (ready) update(); };
let gait = 'trot', session = '', sequence = 0, pending = false, ready = false;
let epoch = 0, lastReply = 0, error = '', action = null;

async function api(path, body) {
  const res = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET', cache: 'no-store',
    headers: {'Content-Type': 'application/json', 'X-Duck-Cockpit': '1'},
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(1200)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || '操作失败');
  return data;
}

function render(s) {
  const active = s?.mode === 'centaur';
  const armed = Boolean(session && active && s.standing && s.enabled);
  ready = armed && !s.action && !action;
  $('rear-play').disabled = $('rear-pose').disabled = !ready || s.moving || held.size > 0;
  $('halt').firstChild.nodeValue = s?.action ? '收回扬蹄' : '停步';
  document.querySelectorAll('[data-gait]').forEach(b => b.disabled = Boolean(s?.action));
  $('arm').disabled = pending || !!session || !s?.imu || s.enabled || s.missing.length > 0 ||
                    !['off', 'shadow'].includes(s.mode);
  controls.forEach(b => b.disabled = !ready);
  head.forEach(slider => slider.disabled = !ready);
  $('head-reset').disabled = !ready;
  $('state').textContent = !s ? '连接中断' : pending ? '正在切换…' :
    active ? (!session ? '其他页面控制中' : !armed ? '正在站立…' :
              s.holding ? '扬蹄保持中' : s.action === 'landing' ? '正在收回…' :
              s.action === 'pose' ? '正在扬蹄…' : s.action ? '执行扬蹄轨迹' :
              s.gait !== gait ? '正在换步…' : held.size ? '行走中' : '已站立') :
    s.enabled ? '其他模式已使能' : '已卸力';
  $('legs').textContent = '舵机 ' + (s ? 25 - s.missing.length : '—') + ' / 25';
  $('rate').textContent = s ? (s.hz ? '规划 ' + s.hz + ' Hz　' : '') +
    (s.mcu_ms ? 'STM32 ' + s.mcu_ms + ' ms' : '') : '';
  $('imu').textContent = s?.imu ? 'IMU 在线' : 'IMU 离线';
  $('notice').textContent = error || s?.error || (s?.missing.length ? '缺少反馈　' + s.missing.join('、') : '');
  $('notice').hidden = !$('notice').textContent;
}

// A full-speed support phase travels 50 mm at every selectable period.
const forwardLimit = () => 50 / (Number($('period').value) * .5);  // mm/ms = m/s

function twist() {
  const keys = new Set(held.values());
  controls.forEach(b => b.classList.toggle('held', keys.has(b.dataset.key)));
  const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b));
  const speed = Number($('speed').value) / 100;
  return [axis('w','s') * forwardLimit() * speed, axis('a','d') * .055 * speed, axis('q','e') * .8 * speed];
}

async function update() {
  if (pending) return;
  const request = ++sequence, current = epoch;
  const velocity = twist(), sentAction = action;
  try {
    const s = await api('centaur', session ? {
      session, sequence: request, action: sentAction, gait, period_ms: Number($('period').value), twist: velocity,
      head: head.map(slider => Number(slider.value))
    } : null);
    if (current !== epoch || request < lastReply) return;
    lastReply = request;
    if (action === sentAction) action = null;
    if (session && s.mode !== 'centaur') { session = ''; held.clear(); }
    render(s);
  } catch (e) {
    if (current !== epoch || request < lastReply) return;
    lastReply = request;
    held.clear();
    session = '';
    error = e.message;
    render(null);
  }
}

async function mode(name) {
  const current = ++epoch;
  action = null;
  if (name === 'centaur') resetHead();
  held.clear();
  session = '';
  pending = true;
  ready = false;
  $('arm').disabled = true;
  error = '';
  try {
    const result = await api('mode', {mode: name});
    if (current === epoch) session = result.session || '';
  } catch (e) {
    if (current === epoch) error = e.message;
  } finally {
    if (current === epoch) { pending = false; update(); }
  }
}

function sendAction(name) {
  if (!session) return;
  held.clear();
  action = name;
  ready = false;
  $('rear-play').disabled = $('rear-pose').disabled = true;
  update();
}
function halt() {
  held.clear();
  sendAction('stop');
}
$('rear-play').onclick = () => sendAction('play');
$('rear-pose').onclick = () => sendAction('pose');
function release(id) {
  if (held.delete(id)) update();
}
$('arm').onclick = () => mode('centaur');
$('off').onclick = () => mode('off');
$('halt').onclick = halt;
for (const button of document.querySelectorAll('[data-gait]')) {
  button.onclick = () => {
    gait = button.dataset.gait;
    for (const b of document.querySelectorAll('[data-gait]'))
      b.setAttribute('aria-pressed', String(b === button));
    settings();
    if (session) update();
  };
}
for (const button of controls) {
  button.disabled = true;
  button.oncontextmenu = e => e.preventDefault();
  button.onpointerdown = e => {
    if (!ready || e.button !== 0) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    held.set(e.pointerId, button.dataset.key);
    update();
  };
  button.onlostpointercapture = button.onpointercancel = button.onpointerup = e => release(e.pointerId);
}
window.addEventListener('keydown', e => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Escape') return mode('off');
  if (e.code === 'Space') { e.preventDefault(); return halt(); }
  const key = e.key.toLowerCase();
  if (ready && controls.some(b => b.dataset.key === key)) {
    held.set(e.code, key);
    update();
  }
});
window.addEventListener('keyup', e => release(e.code));
window.addEventListener('blur', halt);
document.addEventListener('visibilitychange', () => { if (document.hidden) halt(); });
window.addEventListener('pagehide', halt);

function settings() {
  const k = Number($('speed').value) / 100;
  $('ms').value = $('period').value + ' ms';
  $('percent').value = $('speed').value + '%';
  const lift = {trot:20, bound:24, pace:16}[gait];
  $('limits').textContent = '前进步幅 ' + Math.round(50*k) + ' mm　抬脚最高 ' + lift + ' mm　前后 ' + Math.round(1000 * forwardLimit() * k) + ' mm/s　横移 ' +
    Math.round(55*k) + ' mm/s　转向 ' + Math.round(45.84*k) + '°/s';
}
$('speed').oninput = $('period').oninput = settings;
settings();
update();
setInterval(() => { if (session && !document.hidden) update(); }, 100);
setInterval(() => { if (!session && !document.hidden) update(); }, 500);
