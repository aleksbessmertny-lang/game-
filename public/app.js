// Пульт «Каменного Предела» на телефоне: три действия среза.
// 1) Собрать, что накопили постройки. 2) Поставить улучшение в очередь.
// 3) Получить уведомление о набеге. Всё считает сервер; пульт только показывает.
import { httpApi } from './api.js';

const api = window.__kpApi ? window.__kpApi() : httpApi();
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const ICONS = { farm: '🌾', mill: '🌬️', bakery: '🍞', warehouse: '📦', house: '🏠', barracks: '⚔️', wall: '🧱', gate: '🚪' };
const RES_ORDER = ['wood', 'stone', 'grain', 'flour', 'bread'];

let castle = null;
let receivedAt = 0;
let openBuilding = null;
let unsubscribe = null;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function left(sec) {
  if (sec == null) return '';
  const passed = Math.floor((Date.now() - receivedAt) / 1000);
  const s = Math.max(0, sec - passed);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function ago(sec) {
  if (sec < 60) return 'только что';
  if (sec < 3600) return `${Math.floor(sec / 60)} мин назад`;
  return `${Math.floor(sec / 3600)} ч назад`;
}

function costText(cost) {
  return Object.entries(cost).map(([r, n]) => `${castle.resourceNames[r].toLowerCase()} ${n}`).join(', ');
}

function toast(text, isError = false) {
  $toast.textContent = text;
  $toast.className = 'toast' + (isError ? ' err' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $toast.classList.add('hidden'), 3500);
}

// ---------- вход ----------

function renderLogin() {
  const demo = api.mode === 'demo';
  $app.innerHTML = `
    <h1>Каменный Предел</h1>
    ${demo ? '<div class="demo">Пробный пульт: замок живёт в этом браузере, на тех же правилах, что и сервер. Пароль не нужен.</div>' : ''}
    <div class="card">
      <input id="name" placeholder="Имя" autocomplete="username" maxlength="24">
      ${demo ? '' : '<input id="pass" type="password" placeholder="Пароль (от 6 знаков)" autocomplete="current-password">'}
      <div class="row">
        <button class="primary" id="go-login" style="flex:1">${demo ? 'Основать замок' : 'Войти'}</button>
        ${demo ? '' : '<button id="go-register" style="flex:1">Новый замок</button>'}
      </div>
    </div>`;
  const name = () => document.getElementById('name').value.trim();
  const pass = () => document.getElementById('pass')?.value || '';
  const run = (fn) => fn().then(start).catch((e) => toast(e.message, true));
  document.getElementById('go-login').onclick = () => run(() => api.login(name() || 'Игрок', pass()));
  const reg = document.getElementById('go-register');
  if (reg) reg.onclick = () => run(() => api.register(name(), pass()));
}

// ---------- замок ----------

function render() {
  if (!castle) return;
  const c = castle;
  const busy = new Set(c.queue.map((q) => q.buildingId));
  const readyTotal = c.buildings.reduce((s, b) => s + (b.ready?.amount || 0), 0);

  const cells = [];
  for (let y = 0; y < c.grid.height; y++) {
    for (let x = 0; x < c.grid.width; x++) {
      const b = c.buildings.find((v) => v.x === x && v.y === y);
      if (!b) { cells.push('<div class="cell">·</div>'); continue; }
      const pct = b.ready ? Math.round((100 * b.ready.amount) / Math.max(1, b.ready.cap)) : 0;
      cells.push(`<div class="cell b ${busy.has(b.id) ? 'busy' : ''}" data-b="${b.id}">
        <span class="lvl">${b.level}</span><span class="ico">${ICONS[b.type] || '🏗️'}</span>${esc(b.name)}
        ${b.ready ? `<span class="ready"><i style="width:${pct}%"></i></span>` : ''}</div>`);
    }
  }
  const defense = c.buildings.filter((b) => b.fixed).map((b) => `
    <div class="cell b ${busy.has(b.id) ? 'busy' : ''}" data-b="${b.id}"><span class="ico">${ICONS[b.type]}</span>${esc(b.name)} <span class="lvl">ур. ${b.level}</span></div>`).join('');

  const raid = c.raid;
  $app.innerHTML = `
    ${api.mode === 'demo' ? '<div class="demo">Пробный пульт: замок живёт в этом браузере. Время ускорено в 20 раз.</div>' : ''}
    <div class="row spread"><h1>${esc(c.name)}</h1><button class="link" id="logout">выйти</button></div>
    <div class="res">${RES_ORDER.map((r) => `<div class="${c.storage[r] >= c.storageCap ? 'full' : ''}"><b>${c.storage[r]}</b><span>${c.resourceNames[r]}</span></div>`).join('')}</div>
    <p class="small muted">Склад вмещает по ${c.storageCap} каждого. Воинов ${c.army.soldiers} из ${c.army.cap}${c.army.hungry ? ' · <b style="color:var(--danger)">голодают: нет хлеба</b>' : ''}</p>

    <div class="card raid ${raid.warned ? 'alarm' : ''}">
      ${raid.warned
        ? `<b>⚔️ Набег через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span></b><div class="small">Идут ${raid.attackers} воинов. У вас ${c.army.soldiers}. Улучшите стену или ворота, пока есть время.</div>`
        : `<div class="row spread"><span class="small muted">Следующий набег через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span>, воинов ${raid.attackers}</span><button id="call-raid" class="small">Пробный набег</button></div>`}
    </div>

    <button class="primary big" id="collect" ${readyTotal ? '' : 'disabled'}>Собрать${readyTotal ? ` (${readyTotal})` : ''}</button>

    <h2>План замка</h2>
    <div class="grid" style="grid-template-columns:repeat(${c.grid.width},minmax(0,1fr))">${cells.join('')}</div>
    <div class="defense">${defense}</div>

    <h2>Стройка ${c.queue.length}/${c.queueMax}</h2>
    <div class="card">${c.queue.length ? c.queue.map((q, i) => `
      <div class="q"><div class="row spread"><span>${esc(q.name)} → ${q.toLevel}</span>
        <span class="small muted">${i === 0 ? `<span data-left="${q.secondsLeft}">${left(q.secondsLeft)}</span>` : 'ждёт'}</span>
        <button class="link" data-cancel="${q.id}">отменить</button></div>
        ${i === 0 ? `<div class="bar"><i data-bar="${q.secondsLeft}" data-total="${q.totalSeconds}" style="width:0%"></i></div>` : ''}</div>`).join('')
      : '<span class="muted small">Пусто. Нажмите на постройку, чтобы улучшить.</span>'}</div>

    <h2>Набеги</h2>
    <div class="card list">${c.battles.length ? c.battles.map((b) => `
      <div data-battle="${b.id}" style="cursor:pointer"><div class="row spread"><b>Набег ${b.n}</b><span class="small muted">${ago(b.secondsAgo)}</span></div>
      <div class="small">${esc(b.resultName)} · пришло ${b.attackers}, защищали ${b.defenders}, уцелело ${b.survivors.defenders}</div></div>`).join('')
      : '<span class="muted small">Боёв ещё не было.</span>'}</div>

    <h2>Журнал</h2>
    <div class="card list small">${c.log.length ? c.log.map((e) => `<div><span class="muted">${ago(e.secondsAgo)}</span> · ${esc(e.text)}</div>`).join('') : '<span class="muted">Пока тихо.</span>'}</div>

    ${'Notification' in window && Notification.permission === 'default' && api.mode !== 'demo'
      ? '<p class="center"><button id="notify">Включить уведомления о набегах</button></p>' : ''}
  `;

  $app.querySelectorAll('[data-b]').forEach((el) => (el.onclick = () => showBuilding(el.dataset.b)));
  $app.querySelectorAll('[data-cancel]').forEach((el) => (el.onclick = () => order({ type: 'cancel', queueId: el.dataset.cancel })));
  $app.querySelectorAll('[data-battle]').forEach((el) => (el.onclick = () => showBattle(el.dataset.battle)));
  document.getElementById('collect').onclick = () => order({ type: 'collect' });
  document.getElementById('call-raid')?.addEventListener('click', () => order({ type: 'call_raid' }));
  document.getElementById('logout').onclick = () => { api.logout(); unsubscribe?.(); castle = null; renderLogin(); };
  document.getElementById('notify')?.addEventListener('click', () => Notification.requestPermission().then(render));
  tickClocks();
  if (openBuilding) showBuilding(openBuilding);
}

function tickClocks() {
  document.querySelectorAll('[data-left]').forEach((el) => (el.textContent = left(Number(el.dataset.left))));
  document.querySelectorAll('[data-bar]').forEach((el) => {
    const total = Number(el.dataset.total);
    const remain = Math.max(0, Number(el.dataset.bar) - (Date.now() - receivedAt) / 1000);
    el.style.width = `${Math.min(100, Math.round((100 * (total - remain)) / Math.max(1, total)))}%`;
  });
}

function showBuilding(id) {
  const b = castle.buildings.find((x) => x.id === id);
  if (!b) return closeSheet();
  openBuilding = id;
  const up = b.nextUpgrade;
  const enough = up && Object.entries(up.cost).every(([r, n]) => castle.storage[r] >= n);
  const queueFull = castle.queue.length >= castle.queueMax;
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>${ICONS[b.type]} ${esc(b.name)}, ур. ${b.level}</h1><button class="link" id="close">закрыть</button></div>
    ${b.ready ? `<p>Накоплено: ${b.ready.amount} из ${b.ready.cap} (${castle.resourceNames[b.ready.res].toLowerCase()})</p>` : ''}
    ${up ? `<p class="small muted">Улучшение до ${up.toLevel}-го уровня: ${costText(up.cost)}; ${Math.round((up.minutes * castle.secondsPerTick) / 60)} мин.</p>
      <button class="primary big" id="upgrade" ${enough && !queueFull ? '' : 'disabled'}>
        ${queueFull ? 'Очередь стройки полна' : enough ? `Улучшить до ${up.toLevel}` : 'Не хватает ресурсов'}</button>`
      : '<p class="muted">Это наибольший уровень в срезе.</p>'}
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('upgrade')?.addEventListener('click', () => order({ type: 'upgrade', buildingId: b.id }));
}

function closeSheet() {
  openBuilding = null;
  $sheet.classList.add('hidden');
}

const PHASE = { siege: 'у стены', melee: 'в проломе' };

async function showBattle(id) {
  const b = await api.battle(id);
  if (!b) return;
  const r = b.record;
  const target = r.target === 'gate' ? 'ворота' : 'слабое место стены';
  const loot = Object.entries(b.loot || {}).map(([k, n]) => `${castle.resourceNames[k].toLowerCase()} ${n}`).join(', ');
  openBuilding = null;
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>Набег ${b.n + 1}</h1><button class="link" id="close">закрыть</button></div>
    <p>Пришло ${r.input.attackers}, защищали ${r.input.defenders}${r.input.hungry ? ' (голодные)' : ''}. Стена ${r.input.wallLevel}, ворота ${r.input.gateLevel}. Враг бил в ${target}.</p>
    <div class="card list">${r.rounds.map((x) => `<div class="round">${PHASE[x.phase]} ${x.round}: ${x.phase === 'siege'
      ? `сражено врагов ${x.killed}, наших снято ${x.shot}, удар ${x.hit}, прочность ${x.targetHp}`
      : `потери: наши ${x.defLoss}, враги ${x.atkLoss}`} · осталось ${x.atk} против ${x.def}</div>`).join('')}</div>
    <p><b>${r.result === 'sacked' ? 'Враг прорвался' : r.result === 'held' ? 'Отбили после пролома' : r.result === 'repelled' ? 'Отбили у стены' : 'Враг отступил'}</b>${loot ? `. Унесено: ${loot}` : ''}</p>
    <p class="small muted">Отпечаток записи: ${r.fingerprint}</p>
    <button id="recheck">Пересчитать бой заново</button> <span id="recheck-out" class="small"></span>
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('recheck').onclick = async () => {
    const x = await api.recheck(id);
    document.getElementById('recheck-out').textContent = x.same
      ? `✓ та же запись (${x.recomputed})` : `✗ запись другая: ${x.recomputed}`;
  };
}

// ---------- приказы и события ----------

function setCastle(c) {
  castle = c;
  receivedAt = Date.now();
  render();
}

async function order(o) {
  try {
    setCastle(await api.order(o));
    if (o.type === 'upgrade') closeSheet();
    if (o.type === 'collect') toast(castle.log[0]?.text || 'Собрано');
  } catch (e) {
    if (e.castle) setCastle(e.castle);
    toast(e.message, true);
  }
}

function onEvents(events) {
  for (const e of events) {
    if (e.type === 'raid_warning') {
      toast(`⚔️ ${e.text}: ${e.attackers} воинов`, true);
      navigator.vibrate?.([200, 100, 200]);
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
        new Notification('Каменный Предел', { body: `${e.text}: ${e.attackers} воинов` });
      }
    } else if (e.type === 'battle' || e.type === 'build_done') {
      toast(e.text);
    }
  }
  refresh();
}

async function refresh() {
  try {
    setCastle(await api.castle());
  } catch (e) {
    if (!api.hasSession()) renderLogin();
  }
}

async function start() {
  await refresh();
  unsubscribe?.();
  unsubscribe = api.subscribe(onEvents);
}

setInterval(tickClocks, 1000);
setInterval(() => castle && refresh(), 15000);

(async function boot() {
  const tg = window.Telegram?.WebApp;
  if (tg?.initData && api.mode !== 'demo') {
    tg.ready();
    tg.expand();
    try { await api.telegram(tg.initData); } catch (e) { toast(e.message, true); }
  }
  if (api.hasSession()) start(); else renderLogin();
})();
