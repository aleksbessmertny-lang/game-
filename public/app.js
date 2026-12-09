// Пульт «Каменного Предела» на телефоне: три действия среза.
// 1) Собрать, что накопили постройки. 2) Поставить улучшение в очередь.
// 3) Получить уведомление о набеге. Всё считает сервер; пульт только показывает.
import { httpApi } from './api.js';

const api = window.__kpApi ? window.__kpApi() : httpApi();
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const ICONS = { keep: '🏰', farm: '🌾', mill: '🌬️', bakery: '🍞', warehouse: '📦', house: '🏠', barracks: '⚔️', lumber: '🪵', quarry: '⛏️', academy: '📜', tower: '🗼', hospital: '⛑️', tavern: '🍺', silvermine: '⚒️', wall: '🧱', gate: '🚪' };
const RES_ORDER = ['gold', 'wood', 'stone', 'grain', 'flour', 'bread', 'silver'];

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

function fmt(n) {
  const a = Math.abs(n);
  if (a >= 100000) return `${Math.round(n / 1000)} тыс.`;
  if (a >= 10000) return `${(n / 1000).toFixed(1).replace('.', ',')} тыс.`;
  return String(Math.round(n * 10) / 10).replace('.', ',');
}

function render() {
  if (!castle) return;
  const c = castle;
  const busy = new Set(c.queue.map((q) => q.buildingId));
  const readyTotal = c.buildings.reduce((s, b) => s + (b.ready?.amount || 0), 0);
  const land = c.field.land;
  const side = land.to - land.from;
  const pct = (v) => `${((v - land.from) * 100) / side}%`;
  const plan = c.buildings.map((b) => `
    <div class="pb ${b.type} ${busy.has(b.id) ? 'busy' : ''} ${b.building ? 'ghost' : ''}" data-b="${b.id}"
      style="left:${pct(b.x)};top:${pct(b.y)};width:${(b.size * 100) / side}%;height:${(b.size * 100) / side}%"
      title="${esc(b.name)}">${b.size > 1 ? `<span>${ICONS[b.type] || '🏗️'}</span>` : ''}${b.size > 1 && b.level ? `<i>${b.level}</i>` : ''}</div>`).join('');

  const raid = c.raid;
  const p = c.people;
  const keep = c.buildings.find((b) => b.type === 'keep');
  $app.innerHTML = `
    ${api.mode === 'demo' ? '<div class="demo">Пробный пульт: замок живёт в этом браузере. Время ускорено в 20 раз.</div>' : ''}
    <div class="row spread"><h1>${esc(c.name)} · ур. ${c.keep.level}</h1><button class="link" id="logout">выйти</button></div>
    <div class="res">${RES_ORDER.map((r) => `<div class="${r !== 'silver' && c.storage[r] >= c.storageCap ? 'full' : ''}"><b>${fmt(c.storage[r])}</b><span>${c.resourceNames[r]}</span><small class="${c.perHour[r] < 0 ? 'neg' : ''}">${c.perHour[r] > 0 ? '+' : ''}${fmt(c.perHour[r])}/ч</small></div>`).join('')}</div>
    <p class="small muted">Склад: по ${fmt(c.storageCap)} каждого, укрыто ${fmt(c.protected)}. Жителей ${p.residents}, без дела ${p.idle}, домов ${p.houses} из ${p.housesMax}${p.hungry ? ' · <b class="bad">жителям не хватает хлеба</b>' : ''}.
      Воинов ${c.army.soldiers}${c.army.training ? ` (+${c.army.training} в найме)` : ''}${c.army.wounded ? `, раненых ${c.army.wounded}` : ''}${c.army.hungry ? ' · <b class="bad">войско голодает</b>' : ''}.</p>

    <div class="card raid ${raid.warned ? 'alarm' : ''}">
      ${raid.warned
        ? `<b>⚔️ Осада через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span></b><div class="small">Идут ${raid.attackers} воинов, сила ${raid.power}. Ваше войско: сила ${c.army.power}.</div>`
        : `<div class="row spread"><span class="small muted">Осада через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span>: угроза ${raid.threat} из ${raid.threatCap}, сила ${raid.power}</span><button id="call-raid" class="small">Пробная осада</button></div>`}
    </div>

    <button class="primary big" id="collect" ${readyTotal ? '' : 'disabled'}>Собрать${readyTotal ? ` (${fmt(readyTotal)})` : ''}</button>

    <h2>План замка</h2>
    <p class="small muted">Нажмите на здание, чтобы улучшить, или на пустое место, чтобы построить.</p>
    <div class="plan" id="plan">${plan}</div>

    <h2>Стройка ${c.queue.length}/${c.queueMax} · строителей ${c.builders}</h2>
    <div class="card">${c.queue.length ? c.queue.map((q) => `
      <div class="q"><div class="row spread"><span>${esc(q.name)} → ${q.toLevel === 1 ? 'стройка' : q.toLevel}</span>
        <span class="small muted">${q.started ? `<span data-left="${q.secondsLeft}">${left(q.secondsLeft)}</span>` : 'ждёт'}</span>
        <button class="link" data-cancel="${q.id}">отменить</button></div>
        ${q.started ? `<div class="bar"><i data-bar="${q.secondsLeft}" data-total="${q.totalSeconds}" style="width:0%"></i></div>` : ''}</div>`).join('')
      : '<span class="muted small">Пусто.</span>'}</div>

    <h2>Осады</h2>
    <div class="card list">${c.battles.length ? c.battles.map((b) => `
      <div data-battle="${b.id}" style="cursor:pointer"><div class="row spread"><b>Осада ${b.n}</b><span class="small muted">${ago(b.secondsAgo)}</span></div>
      <div class="small">${esc(b.resultName)} · пришло ${b.attackers}, защищали ${b.defenders}, уцелело ${b.survivors.defenders}${b.reward ? ` · награда ${b.reward} золота` : ''}</div></div>`).join('')
      : '<span class="muted small">Осад ещё не было.</span>'}</div>

    <h2>Журнал</h2>
    <div class="card list small">${c.log.length ? c.log.map((e) => `<div><span class="muted">${ago(e.secondsAgo)}</span> · ${esc(e.text)}</div>`).join('') : '<span class="muted">Пока тихо.</span>'}</div>

    ${'Notification' in window && Notification.permission === 'default' && api.mode !== 'demo'
      ? '<p class="center"><button id="notify">Включить уведомления об осадах</button></p>' : ''}
  `;

  const $plan = document.getElementById('plan');
  $plan.onclick = (ev) => {
    const el = ev.target.closest('[data-b]');
    if (el) return showBuilding(el.dataset.b);
    const r = $plan.getBoundingClientRect();
    const x = land.from + Math.floor(((ev.clientX - r.left) / r.width) * side);
    const y = land.from + Math.floor(((ev.clientY - r.top) / r.height) * side);
    showBuildMenu(x, y);
  };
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

const enough = (cost) => Object.entries(cost).every(([r, n]) => castle.storage[r] >= n);
const mins = (m) => (m >= 60 ? `${Math.floor(m / 60)} ч ${Math.round(m % 60)} мин` : m >= 1 ? `${Math.round(m)} мин` : `${Math.round(m * 60)} с`);

function showBuilding(id) {
  const b = castle.buildings.find((x) => x.id === id);
  if (!b) return closeSheet();
  openBuilding = id;
  const up = b.nextUpgrade;
  const queueFull = castle.queue.length >= castle.queueMax;
  const a = castle.army;
  const extra = [];
  if (b.workers) extra.push(`<p>Работников ${b.workers.busy} из ${b.workers.places}${b.ready ? `, выработка ${fmt(b.ready.perHour)} в час` : ''}.</p>`);
  if (b.ready) extra.push(`<p>Накоплено: ${fmt(b.ready.amount)} из ${fmt(b.ready.cap)} (${castle.resourceNames[b.ready.res].toLowerCase()}).</p>`);
  if (b.type === 'barracks' && !b.building) {
    const u = a.unit;
    extra.push(`<p class="small muted">${u.name}: ${costText(u.cost)}; ${mins(u.minutes)}; ест ${fmt(u.breadPerHour)} хлеба в час. В найме ${a.training} из ${a.trainMax}.</p>
      <div class="row"><button data-train="1" style="flex:1">Нанять 1</button><button data-train="5" style="flex:1">Нанять 5</button></div>`);
  }
  if (b.type === 'hospital' && !b.building) {
    extra.push(`<p>Раненых ${a.wounded} из ${a.hospitalPlaces} мест. Они встают сами, со временем.</p>${a.wounded ? '<button id="heal">Вылечить сразу, за хлеб</button>' : ''}`);
  }
  let upHtml = '';
  if (b.building) upHtml = '<p class="muted">Здание строится.</p>';
  else if (up) {
    const ok = !up.blockedBy && enough(up.cost) && !queueFull;
    upHtml = `<p class="small muted">Улучшение до ${up.toLevel}-го уровня: ${costText(up.cost)}; ${mins(up.minutes)}.</p>
      <button class="primary big" id="upgrade" ${ok ? '' : 'disabled'}>${up.blockedBy ? esc(up.blockedBy) : queueFull ? 'Очередь стройки полна' : enough(up.cost) ? `Улучшить до ${up.toLevel}` : 'Не хватает ресурсов'}</button>`;
  } else if (b.type === 'keep') upHtml = '<p class="muted">Это наибольший уровень замка.</p>';
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>${ICONS[b.type] || ''} ${esc(b.name)}${b.level ? `, ур. ${b.level}` : ''}</h1><button class="link" id="close">закрыть</button></div>
    ${extra.join('')}${upHtml}
    ${b.type !== 'keep' && !busy(b.id) ? '<p><button class="link" id="demolish">снести (вернётся половина цены)</button></p>' : ''}
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('upgrade')?.addEventListener('click', () => order({ type: 'upgrade', buildingId: b.id }));
  document.getElementById('heal')?.addEventListener('click', () => order({ type: 'heal' }));
  document.getElementById('demolish')?.addEventListener('click', () => { closeSheet(); order({ type: 'demolish', buildingId: b.id }); });
  $sheet.querySelectorAll('[data-train]').forEach((el) => (el.onclick = () => order({ type: 'train', unit: 'spearman', count: Number(el.dataset.train) })));
}

const busy = (id) => castle.queue.some((q) => q.buildingId === id);

function showBuildMenu(x, y) {
  openBuilding = null;
  const queueFull = castle.queue.length >= castle.queueMax;
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>Что построить?</h1><button class="link" id="close">закрыть</button></div>
    <p class="small muted">Клетка ${x}, ${y} — левый верхний угол здания.</p>
    <div class="list">${castle.buildable.map((t) => {
      const instant = t.minutes === 0;
      const why = t.blockedBy || (!enough(t.cost) ? 'не хватает ресурсов' : !instant && queueFull ? 'очередь стройки полна' : '');
      return `<div class="row spread"><span>${ICONS[t.type] || ''} ${esc(t.name)} <span class="small muted">${t.size}×${t.size} · ${costText(t.cost)}${instant ? ' · сразу' : ` · ${mins(t.minutes)}`}${why ? ` · ${esc(why)}` : ''}</span></span>
        <button data-build="${t.type}" ${why ? 'disabled' : ''}>Поставить</button></div>`;
    }).join('')}</div>
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = closeSheet;
  $sheet.querySelectorAll('[data-build]').forEach((el) => (el.onclick = () => {
    closeSheet();
    order({ type: 'build', buildingType: el.dataset.build, x, y });
  }));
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
    <div class="row spread"><h1>Осада ${b.n + 1}</h1><button class="link" id="close">закрыть</button></div>
    <p>Пришло ${r.input.attackers}, защищали ${r.input.defenders}${r.input.hungry ? ' (голодные)' : ''}. Стена ${r.input.wallLevel}, ворота ${r.input.gateLevel}. Враг бил в ${target}.</p>
    <div class="card list">${r.rounds.map((x) => `<div class="round">${PHASE[x.phase]} ${x.round}: ${x.phase === 'siege'
      ? `сражено врагов ${x.killed}, наших снято ${x.shot}, удар ${x.hit}, прочность ${x.targetHp}`
      : `потери: наши ${x.defLoss}, враги ${x.atkLoss}`} · осталось ${x.atk} против ${x.def}</div>`).join('')}</div>
    <p><b>${r.result === 'sacked' ? 'Враг прорвался' : r.result === 'held' ? 'Отбили после пролома' : r.result === 'repelled' ? 'Отбили у стены' : 'Враг отступил'}</b>${loot ? `. Унесено: ${loot}` : ''}${b.reward ? `. Награда: ${b.reward} золота` : ''}${b.wounded ? `. В лазарет: ${b.wounded}` : ''}. Угроза ${b.threat.before} → ${b.threat.after}.</p>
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
    if (o.type === 'upgrade' || o.type === 'heal') closeSheet();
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
