'use strict';
const $ = id => document.getElementById(id);
const {t, setText} = window.DuckPanelLanguage;

// Keep the raw response so a language change can also update a visible alert.
const messages = [
  ['Invalid gait or cycle time.', '步态或周期无效'],
  ['Speed is out of range.', '速度超出范围'],
  ['Invalid rearing action.', '无效的扬蹄动作'],
  ['Angle out of range for servos 30–34.', '30–34 号舵机角度超出范围'],
  ['Stop walking and wait until stable.', '请先停步站稳'],
  ['Foot target is beyond leg reach.', '足端目标超出腿长范围'],
  ['Control session ended. Press Stand again.', '控制已结束，请重新站立'],
  ['Exit the other mode and turn torque off first.', '请先退出其他控制模式并卸力'],
  ['Turn torque off before switching modes.', '请先卸力，再切换控制模式'],
  ['Check feedback from servos 10–14, 20–24 and 30–34.', '请检查 10–14、20–24 和 30–34 的反馈'],
  ['Check the Centaur firmware and rear servos 40–44 and 50–54.', '请确认人马固件及后腿 40–44、50–54 的反馈'],
  ['Controller or IMU feedback lost.', '主控或 IMU 反馈中断'],
  ['Leg servo feedback lost.', '腿部舵机反馈中断'],
  ['Control page timed out.', '控制页连接超时'],
  ['Servo torque is off.', '舵机已卸力'],
  ['STM32 did not confirm torque enable. Press Stand again.', 'STM32 未确认舵机使能，请重新点击「站起来」。'],
  ['Required servo or IMU feedback is missing.', '缺少必要的舵机或 IMU 反馈。', 'required servo feedback / IMU missing'],
  ['MCU feedback is stale', 'STM32 反馈已过期。'],
  ['IMU calibration is in progress. Wait for it to finish or exit calibration.', 'IMU 正在标定，请等待完成或退出标定。'],
  ['Invalid or outdated IMU calibration. Recalibrate the IMU on the Control page on port 9527.', 'IMU 标定文件无效或为旧版。请在 9527 的 Control 页重新标定 IMU。'],
  ['STM32 Bridge is reconnecting. Try again shortly.', '运动通信恢复中，请稍后重试。', 'STM32 Bridge is reconnecting. 运动通信恢复中，请稍后重试。'],
  ['Low battery protection is active. Recharge before enabling torque.', '低电压保护中，请充电后重新使能。', '低电压保护中，请充电后重新使能。 Low battery protection is active.'],
  ['Request failed.', '操作失败'],
  ['Check the connection and try again.', '请检查连接后重试。']
];

function messageText(raw) {
  if (!raw) return '';
  const pair = messages.find(row => row.includes(raw));
  return pair ? t(pair[0], pair[1]) : raw;
}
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
  }).catch(() => { throw new Error('Check the connection and try again.'); });
  const data = await res.json();
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Request failed.');
  return data;
}

function render(s) {
  const active = s?.mode === 'centaur';
  const armed = Boolean(session && active && s.standing && s.enabled);
  ready = armed && !s.action && !action;
  $('rear-play').disabled = $('rear-pose').disabled = !ready || s.moving || held.size > 0;
  setText('halt-label', () => s?.action ? t('Lower', '收回扬蹄') : t('Stop', '停步'));
  document.querySelectorAll('[data-gait]').forEach(b => b.disabled = Boolean(s?.action));
  $('arm').disabled = pending || !!session || !s?.imu || s.enabled || s.missing.length > 0 ||
                    !['off', 'shadow'].includes(s.mode);
  controls.forEach(b => b.disabled = !ready);
  head.forEach(slider => slider.disabled = !ready);
  $('head-reset').disabled = !ready;
  setText('state', () => {
    if (!s) return t('Disconnected', '连接中断');
    if (pending) return t('Switching modes…', '正在切换…');
    if (!active) return s.enabled ? t('Another mode is active', '其他模式已使能') : t('Torque off', '已卸力');
    if (!session) return t('Controlled from another page', '其他页面控制中');
    if (!armed) return t('Standing up…', '正在站立…');
    if (s.holding) return t('Holding rear pose', '扬蹄保持中');
    if (s.action === 'landing') return t('Returning to all fours…', '正在收回…');
    if (s.action === 'pose') return t('Rearing up…', '正在扬蹄…');
    if (s.action) return t('Running rear-up sequence', '执行扬蹄轨迹');
    if (s.gait !== gait) return t('Changing gait…', '正在换步…');
    return held.size ? t('Walking', '行走中') : t('Standing', '已站立');
  });
  setText('legs', () => t('Servos ', '舵机 ') + (s ? 25 - s.missing.length : '—') + ' / 25');
  setText('rate', () => s ? (s.hz ? t('Planner ', '规划 ') + s.hz + ' Hz　' : '') +
    (s.mcu_ms ? 'STM32 ' + s.mcu_ms + ' ms' : '') : '');
  setText('imu', () => s?.imu ? t('IMU online', 'IMU 在线') : t('IMU offline', 'IMU 离线'));
  setText('notice', () => messageText(error || s?.error) ||
    (s?.missing.length ? t('No feedback from ', '缺少反馈　') + s.missing.join(t(', ', '、')) : ''));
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
  if (e.code === 'Space' && e.target !== $('language')) { e.preventDefault(); return halt(); }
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
  setText('limits', () => [
    t('Stride ', '前进步幅 ') + Math.round(50*k) + ' mm',
    t('Max lift ', '抬脚最高 ') + lift + ' mm',
    t('Forward/back ', '前后 ') + Math.round(1000 * forwardLimit() * k) + ' mm/s',
    t('Sideways ', '横移 ') + Math.round(55*k) + ' mm/s',
    t('Turn ', '转向 ') + Math.round(45.84*k) + '°/s'
  ].join('　'));
}
$('speed').oninput = $('period').oninput = settings;
settings();
update();
setInterval(() => { if (session && !document.hidden) update(); }, 100);
setInterval(() => { if (!session && !document.hidden) update(); }, 500);
