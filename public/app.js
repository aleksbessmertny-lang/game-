// Пульт «Каменного Предела» на телефоне: три действия среза.
// 1) Собрать, что накопили постройки. 2) Поставить улучшение в очередь.
// 3) Получить уведомление о набеге. Всё считает сервер; пульт только показывает.
import { httpApi } from './api.js';

const api = window.__kpApi ? window.__kpApi() : httpApi();
const $app = document.getElementById('app');
const $sheet = document.getElementById('sheet');
const $toast = document.getElementById('toast');

const ICONS = { keep: '🏰', farm: '🌾', mill: '🌬️', bakery: '🍞', warehouse: '📦', house: '🏠', barracks: '⚔️', lumber: '🪵', quarry: '⛏️', road: '', moat: '', pit: '', academy: '📜', tower: '🗼', hospital: '⛑️', tavern: '🍺', silvermine: '⚒️', mine: '⛰️', smelter: '🔥', toolshop: '🔨', armory: '🛡️', guildyard: '⚙️', tiltyard: '🏇', wall: '🧱', gate: '🚪' };
const RES_ORDER = ['gold', 'wood', 'stone', 'grain', 'flour', 'bread', 'silver', 'ore', 'iron', 'tools', 'weapons'];
const RARE = new Set(['ore', 'iron', 'tools', 'weapons']); // показываются, когда появились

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
    <div class="res">${RES_ORDER.filter((r) => !RARE.has(r) || c.storage[r] > 0 || c.perHour[r]).map((r) => `<div class="${r !== 'silver' && c.storage[r] >= c.storageCap ? 'full' : ''}"><b>${fmt(c.storage[r])}</b><span>${c.resourceNames[r]}</span><small class="${c.perHour[r] < 0 ? 'neg' : ''}">${c.perHour[r] > 0 ? '+' : ''}${fmt(c.perHour[r])}/ч</small></div>`).join('')}</div>
    <p class="small muted">Склад: по ${fmt(c.storageCap)} каждого, укрыто ${fmt(c.protected)}. Жителей ${p.residents}, без дела ${p.idle}, домов ${p.houses} из ${p.housesMax}${p.hungry ? ' · <b class="bad">жителям не хватает хлеба</b>' : ''}.
      Войско: ${armyText(c.army.byType)}, мощь ${c.army.power}${c.army.training ? ` (+${c.army.training} в найме)` : ''}${c.army.wounded ? `, раненых ${c.army.wounded}` : ''}${c.army.hungry ? ' · <b class="bad">войско голодает</b>' : ''}.</p>

    <div class="card raid ${raid.warned ? 'alarm' : ''}">
      ${raid.warned
        ? `<b>⚔️ Осада через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span></b><div class="small">${esc(c.doctrine.now.name)}, удар ${SIDE_NAMES[raid.side]}. Идут: ${armyText(raid.army)} (мощь ${raid.power}). Ваше войско: мощь ${c.army.power}. Стена, ворота и башни помогут.</div>`
        : `<div class="row spread"><span class="small muted">Осада через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span>: угроза ${raid.threat} из ${raid.threatCap}, сила ${raid.power}. Доктрина «${esc(c.doctrine.now.name)}», удар ${SIDE_NAMES[raid.side]}${c.doctrine.next ? `; следующая «${esc(c.doctrine.next.name)}»` : ''}</span><button id="call-raid" class="small">Пробная осада</button></div>`}
    </div>

    <button class="primary big" id="collect" ${readyTotal ? '' : 'disabled'}>Собрать${readyTotal ? ` (${fmt(readyTotal)})` : ''}</button>

    <h2>План замка</h2>
    <p class="small muted">Нажмите на здание, чтобы улучшить, или на пустое место, чтобы построить.</p>
    <div class="plan" id="plan"><canvas id="terrain"></canvas>${plan}</div>
    <p class="small muted">Тёмно-зелёное — лес, серое — скалы. Очки обороны: ${fmt(c.defense.used)} из ${c.defense.budget}.</p>
    <div class="row"><button id="typical">Типовая застройка</button><button id="polygon">Пробный штурм на полигоне</button></div>
    <p><button class="primary big" id="realm">🗺️ Карта государства: походы и клан</button></p>
    <p class="small muted">«Типовая застройка» сама ставит то, что нужно замку сейчас и на что хватает ресурсов: хозяйство, дома, склады и кольцо стен.${c.academy?.outputPct ? ` Академия прибавляет к добыче дерева и камня ${c.academy.outputPct}%.` : ''}</p>

    <h2>Стройка ${c.queue.length}/${c.queueMax} · строителей ${c.builders}</h2>
    <div class="card">${c.queue.length ? c.queue.map((q) => `
      <div class="q"><div class="row spread"><span>${esc(q.name)} → ${q.toLevel === 1 ? 'стройка' : q.toLevel}</span>
        <span class="small muted">${q.started ? `<span data-left="${q.secondsLeft}">${left(q.secondsLeft)}</span>` : 'ждёт'}</span>
        <button class="link" data-cancel="${q.id}">отменить</button></div>
        ${q.started ? `<div class="bar"><i data-bar="${q.secondsLeft}" data-total="${q.totalSeconds}" style="width:0%"></i></div>` : ''}</div>`).join('')
      : '<span class="muted small">Пусто.</span>'}</div>

    <h2>Осады</h2>
    <div class="card list">${c.battles.length ? c.battles.map((b) => `
      <div data-battle="${b.id}" style="cursor:pointer"><div class="row spread"><b>${battleTitle(b)}</b><span class="small muted">${ago(b.secondsAgo)}</span></div>
      <div class="small">${esc(b.resultName)} · пришло ${b.attackers}, защищали ${b.defenders}, уцелело ${b.survivors.defenders}${b.reward ? ` · награда ${b.reward} золота` : ''}</div></div>`).join('')
      : '<span class="muted small">Осад ещё не было.</span>'}</div>

    <h2>Журнал</h2>
    <div class="card list small">${c.log.length ? c.log.map((e) => `<div><span class="muted">${ago(e.secondsAgo)}</span> · ${esc(e.text)}</div>`).join('') : '<span class="muted">Пока тихо.</span>'}</div>

    ${'Notification' in window && Notification.permission === 'default' && api.mode !== 'demo'
      ? '<p class="center"><button id="notify">Включить уведомления об осадах</button></p>' : ''}
  `;

  drawTerrain(c);
  document.getElementById('polygon').onclick = showPolygon;
  document.getElementById('typical').onclick = () => order({ type: 'typical' });
  document.getElementById('realm').onclick = () => showRealm();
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
  if (b.eff) {
    extra.push(`<p class="small">Угодья ${b.eff.land}%, подвоз ${b.eff.haul}%${b.eff.steps != null ? ` (до склада ${b.eff.steps} шагов)` : ' (до склада нет пути)'}.${b.eff.holdSeconds ? ` После перестройки ещё <span data-left="${b.eff.holdSeconds}">${left(b.eff.holdSeconds)}</span> действует прежнее, худшее значение.` : ''}${b.eff.idleSeconds ? ` <b class="bad">Разорено врагом, чинится ещё <span data-left="${b.eff.idleSeconds}">${left(b.eff.idleSeconds)}</span>.</b>` : ''}</p>`);
  }
  if (b.type === 'tower' && !b.building) {
    const o = b.order;
    const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${label}</option>`;
    extra.push(`<p class="small muted">Приказ башне можно менять всегда, даже перед осадой.</p>
      <div class="list">
        <label class="row spread">Кого бить <select id="t-target">${opt('nearest', o.target, 'ближнего')}${opt('rams', o.target, 'сначала тараны')}${opt('strongest', o.target, 'сильнейшего')}</select></label>
        <label class="row spread">Навершие <select id="t-top">${opt('far', o.top, 'дальнее')}${opt('fast', o.top, 'частое')}</select></label>
        <label class="row spread">Молчать, пока враг дальше <select id="t-hold">${[0, 2, 3, 4, 6].map((n) => opt(String(n), String(o.hold), n ? `${n} шагов` : 'не молчать')).join('')}</select></label>
      </div>`);
  }
  if (b.ready && !b.building && b.ready.res !== 'tools') {
    extra.push(`<p class="small"><label><input type="checkbox" id="equip" ${b.equipped ? 'checked' : ''}> Оснастка: здание берёт инструменты со склада и работает как на уровень выше${b.equipped && !b.equipOn ? ' <b class="bad">(инструментов нет)</b>' : ''}</label></p>`);
  }
  if (b.type === 'keep') {
    const P = castle.paths;
    extra.push(`<h2>Пути</h2><p class="small muted">Путь задаёт, чем живёт город. Главный выбирается на 3-м уровне замка, побочный на 5-м и даёт половину. Прибавка действует, пока стоит сердце квартала.${P.changeSecondsLeft ? ` Сменить можно через ${left(P.changeSecondsLeft)}.` : ''}</p>
      <div class="list">${P.list.map((p) => `<div><b>${esc(p.name)}</b>${p.slot ? ` — ${p.slot === 'main' ? 'главный' : 'побочный'}${p.heartBuilt ? `, действует ${p.effectPct.now}%` : ` · постройте «${esc(p.heartName)}»`}` : ''}
        <div class="small muted">${esc(p.text)}. Главным ${p.effectPct.main}%, побочным ${p.effectPct.side}%.</div>
        ${p.slot ? '' : `<div class="row"><button data-path="${p.key}" data-slot="main" ${P.canMain ? '' : 'disabled'}>${P.main ? 'Сменить главный на этот' : 'Выбрать главным'}</button>${P.main ? `<button data-path="${p.key}" data-slot="side" ${P.canSide ? '' : 'disabled'}>Выбрать побочным</button>` : ''}</div>`}</div>`).join('')}</div>`);
  }
  if (b.ready) extra.push(`<p>Накоплено: ${fmt(b.ready.amount)} из ${fmt(b.ready.cap)} (${castle.resourceNames[b.ready.res].toLowerCase()}).</p>`);
  if (b.type === 'barracks' && !b.building) {
    extra.push(`<p class="small muted">В найме ${a.training} из ${a.trainMax}${a.training ? `, следующий через <span data-left="${a.trainSecondsLeft}">${left(a.trainSecondsLeft)}</span>` : ''}.</p>
      <div class="list">${a.units.map((u) => `<div class="row spread"><span>${esc(u.name)} <span class="small muted">мощь ${u.power} · ${costText(u.cost)} · ${mins(u.minutes)} · ест ${fmt(u.breadPerHour)}/ч${u.blockedBy ? ` · ${esc(u.blockedBy)}` : ''}</span></span>
        <span class="row"><button data-train="${u.type}" data-n="1" ${u.blockedBy ? 'disabled' : ''}>+1</button><button data-train="${u.type}" data-n="5" ${u.blockedBy ? 'disabled' : ''}>+5</button></span></div>`).join('')}</div>`);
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
  document.getElementById('equip')?.addEventListener('change', (ev) => order({ type: 'equip', buildingId: b.id, on: ev.target.checked }));
  $sheet.querySelectorAll('[data-path]').forEach((el) => (el.onclick = () => order({ type: 'path_choose', path: el.dataset.path, slot: el.dataset.slot })));
  const sendTower = () => order({
    type: 'tower_order', buildingId: b.id, target: document.getElementById('t-target').value,
    top: document.getElementById('t-top').value, hold: Number(document.getElementById('t-hold').value),
  });
  ['t-target', 't-top', 't-hold'].forEach((id) => document.getElementById(id)?.addEventListener('change', sendTower));
  document.getElementById('demolish')?.addEventListener('click', () => { closeSheet(); order({ type: 'demolish', buildingId: b.id }); });
  $sheet.querySelectorAll('[data-train]').forEach((el) => (el.onclick = () => order({ type: 'train', unit: el.dataset.train, count: Number(el.dataset.n) })));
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

function drawTerrain(c) {
  const cv = document.getElementById('terrain');
  if (!cv || !c.terrain) return;
  const n = c.terrain.length;
  cv.width = n * 4; cv.height = n * 4;
  const g = cv.getContext('2d');
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const t = c.terrain[y][x];
      if (t === '.') continue;
      g.fillStyle = t === 'f' ? '#1c2a17' : '#6f6a62';
      g.fillRect(x * 4, y * 4, 4, 4);
    }
  }
}

// Полигон: пробный штурм на свою планировку, ничего не тратит.
async function showPolygon() {
  openBuilding = null;
  const a = castle.raid.army;
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>Полигон</h1><button class="link" id="close">закрыть</button></div>
    <p class="small muted">Пробный штурм на вашу планировку. Ничего не тратит и ничего не меняет.</p>
    <div class="list">
      <label class="row spread">Сила врага <select id="p-mult"><option value="1">как у ближайшей осады</option><option value="2">вдвое больше</option><option value="4">вчетверо больше</option></select></label>
      <label class="row spread">Сторона удара <select id="p-side">${Object.entries(SIDE_NAMES).map(([k, v]) => `<option value="${k}" ${k === castle.raid.side ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    </div>
    <p><button class="primary big" id="p-go">Начать пробный штурм</button></p>
    <canvas id="replay" class="replay"></canvas>
    <p id="p-out" class="small"></p>
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = () => { clearInterval(replayTimer); closeSheet(); };
  document.getElementById('p-go').onclick = async () => {
    const m = Number(document.getElementById('p-mult').value);
    const attackers = Object.fromEntries(Object.entries(a).map(([t, n]) => [t, n * m]));
    const r = await api.polygon({ attackers, side: document.getElementById('p-side').value });
    document.getElementById('p-out').innerHTML = `Шли: ${armyText(r.attackers)}. <b>${esc(r.resultName)}</b>. Глубина пролома: ${Math.round(r.reach * 100)}% запаса. Пали бы: ${armyText(r.fallen)}.`;
    playReplay(r);
  };
}

function closeSheet() {
  openBuilding = null;
  $sheet.classList.add('hidden');
}

const SITE_NAMES = { camp: 'Лагерь', deposit: 'Месторождение', fort: 'Крепость разбойников', castle: 'Замок' };
const battleTitle = (b) => b.kind === 'attack' ? `Нападение: ${esc(b.by?.name || '')}`
  : b.kind === 'raid' ? `Поход: ${b.target?.kind === 'castle' ? esc(b.target.name) : `${SITE_NAMES[b.target?.kind] || 'цель'} ${b.target?.level || ''}`}`
  : `Осада ${b.n}`;

// ---------- карта государства ----------
let realm = null;
let pickedSite = null;
let realmTimer = null;
const SITE_COLORS = { camp: '#e05a45', deposit: '#7bc47f', fort: '#8a1f1f', castle: '#6fb0e8' };

async function showRealm(keepPick = false) {
  openBuilding = null;
  try { realm = await api.realm(); } catch (e) { return toast(e.message, true); }
  if (!keepPick || !realm.sites.some((s) => s.id === pickedSite)) pickedSite = null;
  const site = realm.sites.find((s) => s.id === pickedSite);
  const home = castle.army.byType;
  const clan = realm.clan;
  const resName = (r) => (castle.resourceNames[r] || r).toLowerCase();
  const siteCard = () => {
    if (!site) return '<p class="small muted">Нажмите на точку на карте: красные — лагеря, зелёные — месторождения, тёмно-красные — крепости разбойников, синие — чужие замки, золотая — ваш замок.</p>';
    const head = `<b>${site.kind === 'castle' ? esc(site.name) : SITE_NAMES[site.kind]}</b>, уровень ${site.level}${site.mine ? ' (ваш)' : ''}`;
    let info = '';
    if (site.kind === 'camp' || site.kind === 'fort') info = `Стража: ${armyText(site.guard)} (мощь ${site.power}). Добыча на ${fmt(site.lootValue)} золота.`;
    if (site.kind === 'deposit') info = `Здесь ${resName(site.res)}. Отряд унесёт на ${fmt(castle.army.power)} золота, копает полчаса.`;
    if (site.kind === 'castle') info = `${site.clan ? `Клан «${esc(site.clan.name)}». ` : ''}${site.shield ? 'Под щитом. ' : ''}${site.shamed ? 'Метка позора. ' : ''}`;
    const go = site.mine ? '' : `
      <div class="small muted">Дома: ${armyText(home)} (мощь ${castle.army.power}). Идти ${left(site.travelSeconds)} в одну сторону.</div>
      <div class="row">${Object.keys(UNIT_NAMES).filter((t) => home[t] > 0).map((t) => `<label class="small">${UNIT_NAMES[t]} <input type="number" data-go="${t}" min="0" max="${home[t]}" value="${home[t]}" style="width:4.5em"></label>`).join('')}</div>
      <div class="row">
        ${site.kind === 'fort' ? `<button class="primary" id="r-rally" ${clan ? '' : 'disabled'}>Объявить сбор клана на 10 минут</button>` : `<button class="primary" id="r-march" ${castle.army.soldiers ? '' : 'disabled'}>${site.kind === 'castle' ? 'Напасть' : site.kind === 'deposit' ? 'Отправить за добычей' : 'В набег'}</button>`}
        <button id="r-scout">Разведка (${10 * site.level} золота)</button>
      </div>${site.kind === 'fort' && !clan ? '<div class="small muted">Крепость берётся только сбором клана.</div>' : ''}`;
    return `<div class="card">${head}<div class="small">${info}</div>${go}</div>`;
  };
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>Карта государства</h1><button class="link" id="close">закрыть</button></div>
    <canvas id="realm-map" class="replay" style="cursor:pointer"></canvas>
    ${siteCard()}
    ${realm.incoming.length ? `<div class="card raid alarm">${realm.incoming.map((m) => `<b>⚔️ На вас идёт ${esc(m.from)}: ${left(m.secondsLeft)}</b>`).join('<br>')}</div>` : ''}
    <h2>Походы ${realm.marches.filter((m) => m.kind === 'march').length}/${castle.army.marchesMax}</h2>
    <div class="card list small">${realm.marches.length ? realm.marches.map((m) => `<div class="row spread"><span>${m.kind === 'scout' ? 'Разведчик' : armyText(m.army)} · ${m.phase === 'out' ? 'идёт к цели' : m.phase === 'work' ? 'добывает' : 'возвращается'}${m.rally ? ' · сбор клана' : ''}</span><span>${left(m.secondsLeft)}</span>${m.mine && m.phase === 'out' && m.kind === 'march' && !m.rally ? `<button class="link" data-recall="${m.id}">отозвать</button>` : ''}</div>`).join('') : '<span class="muted">Все дома.</span>'}</div>
    <h2>Донесения</h2>
    <div class="card list small">${realm.reports.length ? realm.reports.slice(0, 6).map((r) => `<div><span class="muted">${ago(r.secondsAgo)}</span> · ${esc(r.text)}</div>`).join('') : '<span class="muted">Пока нет.</span>'}</div>
    <h2>Клан</h2>
    <div class="card small">${clan ? `
      <div class="row spread"><b>«${esc(clan.name)}»</b><button class="link" id="c-leave">выйти</button></div>
      <div>${clan.members.map((m) => `${esc(m.name)} (${m.level})${m.leader ? ' — глава' : ''}`).join(', ')}</div>
      ${clan.asks.length ? `<p>Просят помощи со стройкой: ${clan.asks.map((a) => esc(a.name)).join(', ')} <button id="c-help">Помочь всем</button></p>` : ''}
      ${clan.rallies.map((r) => `<p>Сбор на крепость: мощь ${r.power}, участников ${r.people}, выход через ${left(r.secondsLeft)} ${r.joined ? '(вы в сборе)' : `<button data-join="${r.id}">Вступить всем войском</button>`}</p>`).join('')}
      ${castle.queue.some((q) => q.started) ? '<p><button id="c-ask">Попросить помощи со стройкой</button></p>' : ''}`
      : `<p class="muted">Вы не в клане. В клане до ${realm.clans[0]?.max || 20} человек: помощь со стройкой и сбор на крепости разбойников.</p>
      ${realm.clans.map((c) => `<div class="row spread"><span>«${esc(c.name)}», ${c.members} из ${c.max}</span><button data-clan="${c.id}">Вступить</button></div>`).join('')}
      <div class="row"><input id="c-name" placeholder="Название клана" maxlength="24"><button id="c-create">Основать (200 золота)</button></div>`}</div>
  </div>`;
  $sheet.classList.remove('hidden');
  drawRealm();
  // Пока карта открыта, она сама обновляется, если игрок ничего не вводит.
  clearInterval(realmTimer);
  realmTimer = setInterval(() => {
    if ($sheet.classList.contains('hidden') || !document.getElementById('realm-map')) return clearInterval(realmTimer);
    if (!$sheet.contains(document.activeElement) || document.activeElement.tagName !== 'INPUT') showRealm(true);
  }, 5000);
  const act = async (o) => {
    try { setCastle(await api.order(o)); } catch (e) { if (e.castle) setCastle(e.castle); toast(e.message, true); }
    showRealm(true);
  };
  const picked = () => Object.fromEntries([...$sheet.querySelectorAll('[data-go]')].map((el) => [el.dataset.go, Math.max(0, Number(el.value) | 0)]));
  document.getElementById('close').onclick = closeSheet;
  const cv = document.getElementById('realm-map');
  cv.onclick = (ev) => {
    const r = cv.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * realm.size, y = ((ev.clientY - r.top) / r.height) * realm.size;
    const near = realm.sites.map((s) => [Math.hypot(s.x + 0.5 - x, s.y + 0.5 - y), s]).sort((a, b) => a[0] - b[0])[0];
    if (near && near[0] < 5) { pickedSite = near[1].id; showRealm(true); }
  };
  document.getElementById('r-march')?.addEventListener('click', () => act({ type: 'march', target: site.id, army: picked() }));
  document.getElementById('r-rally')?.addEventListener('click', () => act({ type: 'rally_open', target: site.id, minutes: 10, army: picked() }));
  document.getElementById('r-scout')?.addEventListener('click', () => act({ type: 'scout', target: site.id }));
  $sheet.querySelectorAll('[data-recall]').forEach((el) => (el.onclick = () => act({ type: 'recall', marchId: el.dataset.recall })));
  $sheet.querySelectorAll('[data-clan]').forEach((el) => (el.onclick = () => act({ type: 'clan_join', clanId: el.dataset.clan })));
  $sheet.querySelectorAll('[data-join]').forEach((el) => (el.onclick = () => act({ type: 'rally_join', rallyId: el.dataset.join, army: castle.army.byType })));
  document.getElementById('c-create')?.addEventListener('click', () => act({ type: 'clan_create', name: document.getElementById('c-name').value }));
  document.getElementById('c-leave')?.addEventListener('click', () => act({ type: 'clan_leave' }));
  document.getElementById('c-help')?.addEventListener('click', () => act({ type: 'clan_help' }));
  document.getElementById('c-ask')?.addEventListener('click', () => act({ type: 'help_ask', queueId: castle.queue.find((q) => q.started).id }));
}

function drawRealm() {
  const cv = document.getElementById('realm-map');
  if (!cv || !realm) return;
  const k = 6, n = realm.size;
  cv.width = cv.height = n * k;
  const g = cv.getContext('2d');
  g.fillStyle = '#26331f';
  g.fillRect(0, 0, n * k, n * k);
  // Кольца зон: к центру богаче и опаснее.
  g.strokeStyle = 'rgba(255,255,255,.08)';
  for (let l = 1; l < 6; l++) { const d = Math.sqrt(l / 6) * (n / 2) * k; g.strokeRect((n * k) / 2 - d, (n * k) / 2 - d, d * 2, d * 2); }
  const at = (s) => [(s.x + 0.5) * k, (s.y + 0.5) * k];
  const me = realm.sites.find((s) => s.mine);
  for (const m of realm.marches) {
    const t = realm.sites.find((s) => s.id === m.target);
    if (!t || !me) continue;
    g.strokeStyle = 'rgba(217,164,65,.7)'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(...at(me)); g.lineTo(...at(t)); g.stroke(); g.setLineDash([]);
  }
  g.font = 'bold 11px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const s of realm.sites) {
    const [x, y] = at(s);
    g.fillStyle = s.mine ? '#d9a441' : SITE_COLORS[s.kind];
    g.beginPath();
    if (s.kind === 'castle' || s.kind === 'fort') g.rect(x - 7, y - 7, 14, 14); else g.arc(x, y, 7, 0, 7);
    g.fill();
    if (s.id === pickedSite) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(x - 10, y - 10, 20, 20); g.lineWidth = 1; }
    g.fillStyle = '#111'; g.fillText(String(s.level), x, y + 0.5);
  }
}

const SIDE_NAMES = { north: 'с севера', east: 'с востока', south: 'с юга', west: 'с запада' };
const UNIT_NAMES = { spearman: 'копейщики', archer: 'лучники', knight: 'рыцари', ram: 'тараны' };
const armyText = (o) => Object.entries(o || {}).filter(([, n]) => n > 0).map(([t, n]) => `${UNIT_NAMES[t]} ${n}`).join(', ') || 'никого';
let replayTimer = null;

async function showBattle(id) {
  const b = await api.battle(id);
  if (!b) return;
  const r = b.record;
  const loot = Object.entries(b.loot || {}).map(([k, n]) => `${castle.resourceNames[k].toLowerCase()} ${n}`).join(', ');
  openBuilding = null;
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>Осада ${b.n + 1}</h1><button class="link" id="close">закрыть</button></div>
    <p>Враг пришёл ${SIDE_NAMES[r.input.side] || ''}: ${armyText(r.input.attackers)}. Защищали: ${armyText(r.input.defenders)}${r.input.hungry ? ' (голодные)' : ''}.</p>
    <canvas id="replay" class="replay"></canvas>
    <div class="row"><button id="play">▶ Смотреть бой</button><span id="replay-step" class="small muted"></span></div>
    <p><b>${esc(RESULT_NAMES_RU[r.result] || r.result)}</b>${r.breached ? ', стена была проломлена' : ''}${b.reach ? `. Враг дошёл до ${Math.round(b.reach * 100)}% запаса` : ''}${b.ruined?.length ? `, разорено зданий: ${b.ruined.length}` : ''}${loot ? `. Унесено: ${loot}` : ''}${b.reward ? `. Награда: ${b.reward} золота` : ''}.
      Пали: ${armyText(r.fallen)}${Object.values(b.wounded || {}).some(Boolean) ? `, из них в лазарет: ${armyText(b.wounded)}` : ''}. Угроза ${b.threat.before} → ${b.threat.after}.</p>
    <p class="small muted">Отпечаток записи: ${r.fingerprint}</p>
    <button id="recheck">Пересчитать бой заново</button> <span id="recheck-out" class="small"></span>
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = () => { clearInterval(replayTimer); closeSheet(); };
  document.getElementById('recheck').onclick = async () => {
    const x = await api.recheck(id);
    document.getElementById('recheck-out').textContent = x.same ? `✓ та же запись (${x.recomputed})` : `✗ запись другая: ${x.recomputed}`;
  };
  const rep = await api.replay(id);
  drawReplay(rep, 0);
  document.getElementById('play').onclick = () => playReplay(rep);
}

const RESULT_NAMES_RU = { repelled: 'Отбили, стена цела', held: 'Отбили после пролома', sacked: 'Главный замок пал', withdrew: 'Враг отступил' };
const STRUCT_COLORS = { keep: '#d9a441', wall: '#9a948a', gate: '#a0703f', tower: '#c9c1b2', warehouse: '#b98a4a', road: '#55503f', moat: '#2f5b78', pit: '#2c3a22' };
const UNIT_COLORS = { a: '#e05a45', d: '#6fb0e8' };

function replayState(rep, upto) {
  const units = new Map(rep.units.map((u) => [u.id, { ...u }]));
  const structs = new Map(rep.structures.map((s) => [s.ref, { ...s }]));
  for (const e of rep.events) {
    if (e[1] > upto) break;
    if (e[0] === 'move') { const u = units.get(e[2]); u.x = e[3]; u.y = e[4]; }
    else if (e[0] === 'hit') {
      if (typeof e[3] === 'string') structs.get(e[3]).hp = e[4];
      else units.get(e[3]).hp = e[4];
    }
  }
  return { units, structs };
}

function drawReplay(rep, step) {
  const cv = document.getElementById('replay');
  if (!cv) return;
  const px = Math.min(cv.clientWidth, 480);
  const dpr = window.devicePixelRatio || 1;
  cv.width = px * dpr; cv.height = px * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  const c = px / rep.land;
  g.fillStyle = '#2c3a22'; g.fillRect(0, 0, px, px);
  const { units, structs } = replayState(rep, step);
  for (const s of structs.values()) {
    g.fillStyle = s.hp <= 0 ? '#3a2a1a' : STRUCT_COLORS[s.type] || '#6b5a45';
    g.fillRect(s.x * c, s.y * c, s.size * c - 0.5, s.size * c - 0.5);
  }
  for (const u of units.values()) {
    if (u.hp <= 0) continue;
    g.fillStyle = UNIT_COLORS[u.team];
    const r = u.type === 'knight' || u.type === 'ram' ? c * 0.55 : c * 0.4;
    g.beginPath(); g.arc((u.x + 0.5) * c, (u.y + 0.5) * c, r, 0, Math.PI * 2); g.fill();
  }
  const out = document.getElementById('replay-step');
  if (out) out.textContent = ` ${Math.round(step * rep.stepSeconds)} с боя`;
}

function playReplay(rep) {
  clearInterval(replayTimer);
  const last = rep.events.length ? rep.events[rep.events.length - 1][1] : 0;
  let step = 0;
  replayTimer = setInterval(() => {
    step += 2;
    drawReplay(rep, step);
    if (step >= last) clearInterval(replayTimer);
  }, 50);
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
    if (o.type === 'tower_order') toast('Приказ башне принят');
    if (o.type === 'collect') toast(castle.log[0]?.text || 'Собрано');
    if (o.type === 'typical') toast(castle.log[0]?.text || 'Готово');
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
