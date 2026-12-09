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

// ---------- главный экран: замок на весь экран ----------
const RES_ICONS = { gold: '🪙', wood: '🪵', stone: '🪨', grain: '🌾', flour: '🥣', bread: '🍞', silver: '⚪', ore: '⛰️', iron: '🔩', tools: '🔨', weapons: '🗡️' };
const TOP_RES = ['gold', 'wood', 'stone', 'bread'];
const SHOP = [
  ['Хозяйство', ['farm', 'mill', 'bakery', 'house', 'lumber', 'quarry', 'warehouse', 'mine', 'smelter', 'toolshop', 'armory', 'silvermine']],
  ['Войско и город', ['barracks', 'academy', 'hospital', 'tavern', 'guildyard', 'tiltyard']],
  ['Оборона', ['wall', 'gate', 'tower', 'moat', 'pit', 'road']],
];
const ABOUT = {
  farm: 'Растит зерно. Ставьте на открытой земле', mill: 'Мелет зерно в муку', bakery: 'Печёт хлеб из муки: им кормятся жители и войско',
  house: 'Шесть жителей: налог и рабочие руки', lumber: 'Дерево. Ставьте у леса', quarry: 'Камень. Ставьте у скал',
  warehouse: 'Больше места и укрытый запас', barracks: 'Наём войска', academy: 'Нужна замку со 2-го уровня; прибавляет добычу',
  hospital: 'Лечит раненых', tower: 'Стреляет по врагу', wall: 'Задерживает врага', gate: 'Проход в стене для своих',
  moat: 'Замедляет врага, не пускает тараны', pit: 'Ловушка, срабатывает один раз', road: 'Ускоряет подвоз',
  mine: 'Руда. Ставьте у скал', smelter: 'Плавит железо из руды и дерева', toolshop: 'Инструменты из железа', armory: 'Оружие из железа',
  guildyard: 'Сердце Пути «Ремесло»', tiltyard: 'Сердце Пути «Ратное дело»', tavern: 'Благо для горожан', silvermine: 'Серебро',
};
let cellPx = 0;
let selectedId = null;
let placing = null; // { type, x, y }
let shownRes = false;

function ensureStage() {
  if (document.getElementById('stage')) return;
  document.body.classList.add('game');
  cellPx = Math.max(16, Math.min(30, Math.floor(Math.min(window.innerWidth, 700) / 20)));
  $app.innerHTML = `
    <div id="stage"><div class="plan" id="plan"><canvas id="terrain"></canvas><div id="tiles"></div></div></div>
    <div class="hud" id="hud"></div>
    <div class="chips" id="chips"></div>
    <div class="zoom"><button id="z-in">+</button><button id="z-out">−</button></div>
    <button class="fab left" id="f-realm"><b>🗺️</b><span>Карта</span></button>
    <button class="fab left2" id="f-menu"><b>📜</b><span>Дела</span></button>
    <button class="fab right" id="f-shop"><b>🔨</b><span>Строить</span></button>
    <div class="actionbar hidden" id="actionbar"></div>`;
  const $stage = document.getElementById('stage');
  const $plan = document.getElementById('plan');
  document.getElementById('f-realm').onclick = () => showRealm();
  document.getElementById('f-menu').onclick = showMenu;
  document.getElementById('f-shop').onclick = showShop;
  const zoom = (k) => {
    const cx = ($stage.scrollLeft + $stage.clientWidth / 2) / cellPx, cy = ($stage.scrollTop + $stage.clientHeight / 2) / cellPx;
    cellPx = Math.max(10, Math.min(44, Math.round(cellPx * k)));
    render();
    $stage.scrollLeft = cx * cellPx - $stage.clientWidth / 2;
    $stage.scrollTop = cy * cellPx - $stage.clientHeight / 2;
  };
  document.getElementById('z-in').onclick = () => zoom(1.25);
  document.getElementById('z-out').onclick = () => zoom(0.8);
  $plan.onclick = (ev) => {
    const land = castle.field.land;
    const bubble = ev.target.closest('[data-collect]');
    if (bubble) return order({ type: 'collect' });
    const r = $plan.getBoundingClientRect();
    const cx = land.from + Math.floor((ev.clientX - r.left) / cellPx), cy = land.from + Math.floor((ev.clientY - r.top) / cellPx);
    if (placing) {
      const size = castle.buildable.find((t) => t.type === placing.type)?.size || 1;
      placing.x = Math.max(land.from, Math.min(land.to - size, cx - (size > 1 ? 1 : 0)));
      placing.y = Math.max(land.from, Math.min(land.to - size, cy - (size > 1 ? 1 : 0)));
      if (size === 1) return placeNow(); // стены и дороги ставятся касанием, одна за другой
      return render();
    }
    const el = ev.target.closest('[data-b]');
    selectedId = el ? el.dataset.b : null;
    render();
  };
  // Первый показ: замок по центру экрана.
  requestAnimationFrame(() => {
    const keep = castle.buildings.find((b) => b.type === 'keep');
    const land = castle.field.land;
    $stage.scrollLeft = (keep.x + 2 - land.from) * cellPx - $stage.clientWidth / 2;
    $stage.scrollTop = (keep.y + 2 - land.from) * cellPx - $stage.clientHeight / 2;
  });
}

async function placeNow() {
  const p = placing;
  if (!p) return;
  try {
    setCastle(await api.order({ type: 'build', buildingType: p.type, x: p.x, y: p.y }));
    const size = castle.buildable.find((t) => t.type === p.type)?.size || 1;
    if (size > 1) placing = null; // большое здание ставится один раз
    render();
  } catch (e) {
    if (e.castle) setCastle(e.castle);
    toast(e.message, true);
  }
}

/** Что делать дальше: одна строка совета для новичка. */
function hint(c) {
  const n = (t) => c.buildings.filter((b) => b.type === t).length;
  const ready = c.buildings.some((b) => b.ready && b.ready.amount >= 1 && b.ready.amount >= b.ready.cap * 0.2);
  const keepB = c.buildings.find((b) => b.type === 'keep');
  if (!n('farm') || !n('mill') || !n('bakery')) return ['Постройте ферму, мельницу и пекарню: без хлеба жители голодают', true];
  if (c.people.houses < c.people.housesMax) return ['Постройте дома: больше жителей, больше золота и рабочих рук', true];
  if (!n('lumber') || !n('quarry')) return ['Нужны лесопилка у леса и каменоломня у скал', true];
  if (ready) return ['Нажмите значок над зданием, чтобы собрать добытое', false];
  if (n('warehouse') < 2) return ['Постройте два склада: без них не накопить на улучшение замка', true];
  if (!n('barracks')) return ['Постройте казармы, чтобы нанять войско', true];
  if (!c.army.soldiers && !c.army.training) return ['Нажмите на казармы и наймите воинов: скоро осада', false];
  if (!n('wall')) return ['Окружите замок стеной: «Строить», раздел «Оборона»', true];
  if (keepB?.nextUpgrade && !keepB.nextUpgrade.blockedBy && enough(keepB.nextUpgrade.cost)) return ['Хватает на улучшение замка: нажмите на главный замок', false];
  if (keepB?.nextUpgrade?.blockedBy) return [keepB.nextUpgrade.blockedBy, false];
  if (c.keep.level >= 3 && !c.paths.main) return ['Выберите Путь: нажмите на главный замок, «Подробнее»', false];
  return ['Копите на улучшение замка. Войско может сходить в набег: кнопка «Карта»', false];
}

function render() {
  if (!castle) return;
  ensureStage();
  const c = castle;
  const land = c.field.land;
  const side = land.to - land.from;
  const busySet = new Set(c.queue.map((q) => q.buildingId));
  const $plan = document.getElementById('plan');
  $plan.style.width = $plan.style.height = `${side * cellPx}px`;
  $plan.style.backgroundSize = `${cellPx * 2}px ${cellPx * 2}px`;
  const box = (x, y, size) => `left:${(x - land.from) * cellPx}px;top:${(y - land.from) * cellPx}px;width:${size * cellPx}px;height:${size * cellPx}px`;
  let tiles = c.buildings.map((b) => {
    const q = c.queue.find((x) => x.buildingId === b.id && x.started);
    const ready = b.ready && b.ready.amount >= 1 && b.ready.amount >= b.ready.cap * 0.05;
    return `<div class="pb ${b.type} ${busySet.has(b.id) ? 'busy' : ''} ${b.building ? 'ghost' : ''} ${b.id === selectedId ? 'sel' : ''}" data-b="${b.id}" style="${box(b.x, b.y, b.size)}">
      ${b.size > 1 ? `<span style="font-size:${Math.round(b.size * cellPx * 0.55)}px">${ICONS[b.type] || '🏗️'}</span>` : ''}
      ${b.size > 1 && b.level ? `<i>${b.level}</i>` : ''}
      ${q ? `<em data-left="${q.secondsLeft}">${left(q.secondsLeft)}</em>` : ''}
      ${ready && !b.building ? `<u data-collect="1">${RES_ICONS[b.ready.res] || '•'}</u>` : ''}</div>`;
  }).join('');
  if (placing) {
    const t = c.buildable.find((x) => x.type === placing.type);
    tiles += `<div class="pb placing" style="${box(placing.x, placing.y, t.size)}">${t.size > 1 ? `<span style="font-size:${Math.round(t.size * cellPx * 0.55)}px">${ICONS[t.type] || ''}</span>` : ''}</div>`;
  }
  document.getElementById('tiles').innerHTML = tiles;
  drawTerrain(c);

  // Верхняя полоса: имя, строители, ресурсы.
  const resList = shownRes ? RES_ORDER.filter((r) => !RARE.has(r) || c.storage[r] > 0 || c.perHour[r]) : TOP_RES;
  document.getElementById('hud').innerHTML = `
    <div class="who"><b>${esc(c.name)}</b><span>ур. ${c.keep.level} · 🔨${c.queue.length}/${c.queueMax} · ⚔️${c.army.power}${c.shield?.secondsLeft ? ' 🛡️' : ''}</span></div>
    <div class="pills ${shownRes ? 'all' : ''}" id="pills">${resList.map((r) => `<div class="${r !== 'silver' && c.storage[r] >= c.storageCap ? 'full' : ''}"><i>${RES_ICONS[r]}</i><b>${fmt(c.storage[r])}</b>${shownRes ? `<small class="${c.perHour[r] < 0 ? 'neg' : ''}">${esc(c.resourceNames[r])} ${c.perHour[r] > 0 ? '+' : ''}${fmt(c.perHour[r])}/ч</small>` : ''}</div>`).join('')}</div>`;
  document.getElementById('pills').onclick = () => { shownRes = !shownRes; render(); };

  // Плашки: осада и совет.
  const raid = c.raid;
  const [tip, canAuto] = hint(c);
  document.getElementById('chips').innerHTML = `
    <div class="chip ${raid.warned ? 'alarm' : ''}" id="chip-raid">⚔️ Осада через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span> · сила ${raid.power}${c.people.hungry ? ' · 🍞 голод!' : ''}</div>
    <div class="chip tip"><span>💡 ${esc(tip)}</span>${canAuto ? '<button id="tip-auto">Сделать</button>' : ''}</div>`;
  document.getElementById('chip-raid').onclick = showMenu;
  document.getElementById('tip-auto')?.addEventListener('click', () => order({ type: 'typical' }));

  // Нижняя панель: установка здания или действия с выбранным.
  const $bar = document.getElementById('actionbar');
  const sel = c.buildings.find((b) => b.id === selectedId);
  if (placing) {
    const t = c.buildable.find((x) => x.type === placing.type);
    const small = t.size === 1;
    $bar.innerHTML = `<div class="title">${ICONS[t.type] || ''} ${esc(t.name)} <small>${costText(t.cost)}</small></div>
      <div class="small muted">${small ? 'Касайтесь клеток: каждая ставится сразу.' : 'Нажмите на поле, куда поставить. Двигать карту можно пальцем.'}</div>
      <div class="row">${small ? '' : '<button class="primary" id="p-ok">✔ Поставить здесь</button>'}<button id="p-cancel">${small ? 'Готово' : '✖ Отмена'}</button></div>`;
    $bar.classList.remove('hidden');
    document.getElementById('p-ok')?.addEventListener('click', placeNow);
    document.getElementById('p-cancel').onclick = () => { placing = null; render(); };
  } else if (sel) {
    const up = sel.nextUpgrade;
    const queueFull = c.queue.length >= c.queueMax;
    const why = !up ? null : up.blockedBy || (queueFull ? 'Очередь стройки полна' : !enough(up.cost) ? 'Не хватает ресурсов' : null);
    $bar.innerHTML = `<div class="title">${ICONS[sel.type] || ''} ${esc(sel.name)}${sel.level ? `, уровень ${sel.level}` : ''} <small>${sel.building ? 'строится' : sel.ready ? `${RES_ICONS[sel.ready.res] || ''} ${fmt(sel.ready.perHour)} в час` : ''}</small></div>
      ${up && !sel.building ? `<div class="small muted">Улучшение: ${costText(up.cost)} · ${mins(up.minutes)}${why ? ` · <b class="bad">${esc(why)}</b>` : ''}</div>` : ''}
      <div class="row">
        ${up && !sel.building ? `<button class="primary" id="a-up" ${why ? 'disabled' : ''}>⬆ Улучшить</button>` : ''}
        ${sel.type === 'barracks' && !sel.building ? '<button class="primary" id="a-info2">⚔️ Нанять</button>' : ''}
        <button id="a-info">ℹ Подробнее</button><button id="a-x">✖</button></div>`;
    $bar.classList.remove('hidden');
    document.getElementById('a-up')?.addEventListener('click', () => order({ type: 'upgrade', buildingId: sel.id }));
    document.getElementById('a-info').onclick = () => showBuilding(sel.id);
    document.getElementById('a-info2')?.addEventListener('click', () => showBuilding(sel.id));
    document.getElementById('a-x').onclick = () => { selectedId = null; render(); };
  } else {
    $bar.classList.add('hidden');
  }
  document.body.classList.toggle('bar-open', !$bar.classList.contains('hidden'));
  if (openBuilding) showBuilding(openBuilding);
  tickClocks();
}

// Магазин построек.
function showShop() {
  openBuilding = null;
  const c = castle;
  const queueFull = c.queue.length >= c.queueMax;
  const card = (type) => {
    const t = c.buildable.find((x) => x.type === type);
    if (!t) return '';
    const instant = t.minutes === 0;
    const why = t.blockedBy || (!enough(t.cost) ? 'не хватает ресурсов' : !instant && queueFull ? 'очередь стройки полна' : '');
    const have = c.buildings.filter((b) => b.type === type).length;
    return `<button class="shopcard ${why ? 'off' : ''}" data-shop="${type}" ${t.blockedBy ? 'disabled' : ''}>
      <b>${ICONS[type] || '▫️'}</b><span>${esc(t.name)}${have && t.size > 1 ? ` · ${have}` : ''}</span>
      <small>${costText(t.cost)}${instant ? '' : ` · ${mins(t.minutes)}`}</small>
      <small class="muted">${esc(why || ABOUT[type] || '')}</small></button>`;
  };
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>Строить</h1><button class="link" id="close">закрыть</button></div>
    <p><button class="primary big" id="s-auto">✨ Построить нужное за меня</button></p>
    ${SHOP.map(([title, types]) => `<h2>${title}</h2><div class="shop">${types.map(card).join('')}</div>`).join('')}
    <p class="small muted">Очки обороны: ${fmt(c.defense.used)} из ${c.defense.budget}. Стены, башни, рвы и ямы делят один запас.</p>
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('s-auto').onclick = () => { closeSheet(); order({ type: 'typical' }); };
  $sheet.querySelectorAll('[data-shop]').forEach((el) => (el.onclick = () => {
    const $stage = document.getElementById('stage');
    const land = c.field.land;
    const t = c.buildable.find((x) => x.type === el.dataset.shop);
    // Заготовка встаёт в середине того, что сейчас видно.
    const x = land.from + Math.round(($stage.scrollLeft + $stage.clientWidth / 2) / cellPx) - (t.size > 1 ? 1 : 0);
    const y = land.from + Math.round(($stage.scrollTop + $stage.clientHeight * 0.4) / cellPx) - (t.size > 1 ? 1 : 0);
    placing = { type: t.type, x: Math.max(land.from, Math.min(land.to - t.size, x)), y: Math.max(land.from, Math.min(land.to - t.size, y)) };
    selectedId = null;
    closeSheet();
    render();
  }));
}

// «Дела»: стройка, осады, журнал и прочее.
function showMenu() {
  openBuilding = null;
  const c = castle;
  const raid = c.raid;
  $sheet.innerHTML = `<div class="inner">
    <div class="row spread"><h1>Дела замка</h1><button class="link" id="close">закрыть</button></div>
    ${api.mode === 'demo' ? '<div class="demo">Пробный пульт: замок живёт в этом браузере. Время ускорено в 20 раз.</div>' : ''}
    <p class="small muted">Склад: по ${fmt(c.storageCap)} каждого, укрыто ${fmt(c.protected)}. Жителей ${c.people.residents}, без дела ${c.people.idle}, домов ${c.people.houses} из ${c.people.housesMax}${c.people.hungry ? ' · <b class="bad">жителям не хватает хлеба</b>' : ''}.
      Войско: ${armyText(c.army.byType)}, мощь ${c.army.power}${c.army.training ? ` (+${c.army.training} в найме)` : ''}${c.army.wounded ? `, раненых ${c.army.wounded}` : ''}${c.army.hungry ? ' · <b class="bad">войско голодает</b>' : ''}.</p>
    <div class="card raid ${raid.warned ? 'alarm' : ''}">
      ${raid.warned
        ? `<b>⚔️ Осада через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span></b><div class="small">${esc(c.doctrine.now.name)}, удар ${SIDE_NAMES[raid.side]}. Идут: ${armyText(raid.army)} (мощь ${raid.power}). Ваше войско: мощь ${c.army.power}.</div>`
        : `<div class="small muted">Осада через <span data-left="${raid.secondsLeft}">${left(raid.secondsLeft)}</span>: угроза ${raid.threat} из ${raid.threatCap}, сила ${raid.power}. «${esc(c.doctrine.now.name)}», удар ${SIDE_NAMES[raid.side]}.</div>`}
      <div class="row"><button id="polygon">Пробный штурм</button>${raid.warned ? '' : '<button id="call-raid">Позвать осаду сейчас</button>'}</div>
    </div>
    <h2>Стройка ${c.queue.length}/${c.queueMax}</h2>
    <div class="card">${c.queue.length ? c.queue.map((q) => `
      <div class="q"><div class="row spread"><span>${esc(q.name)} → ${q.toLevel === 1 ? 'стройка' : q.toLevel}</span>
        <span class="small muted">${q.started ? `<span data-left="${q.secondsLeft}">${left(q.secondsLeft)}</span>` : 'ждёт'}</span>
        <button class="link" data-cancel="${q.id}">отменить</button></div></div>`).join('') : '<span class="muted small">Пусто.</span>'}</div>
    <h2>Бои</h2>
    <div class="card list">${c.battles.length ? c.battles.map((b) => `
      <div data-battle="${b.id}" style="cursor:pointer"><div class="row spread"><b>${battleTitle(b)}</b><span class="small muted">${ago(b.secondsAgo)}</span></div>
      <div class="small">${esc(b.resultName)} · пришло ${b.attackers}, защищали ${b.defenders}${b.reward ? ` · награда ${b.reward} золота` : ''} · нажмите, чтобы посмотреть</div></div>`).join('')
      : '<span class="muted small">Боёв ещё не было.</span>'}</div>
    <h2>Журнал</h2>
    <div class="card list small">${c.log.length ? c.log.map((e) => `<div><span class="muted">${ago(e.secondsAgo)}</span> · ${esc(e.text)}</div>`).join('') : '<span class="muted">Пока тихо.</span>'}</div>
    <p class="center">${'Notification' in window && Notification.permission === 'default' && api.mode !== 'demo' ? '<button id="notify">Уведомления об осадах</button> ' : ''}<button class="link" id="logout">выйти из игры</button></p>
  </div>`;
  $sheet.classList.remove('hidden');
  document.getElementById('close').onclick = closeSheet;
  document.getElementById('polygon').onclick = showPolygon;
  document.getElementById('call-raid')?.addEventListener('click', () => { closeSheet(); order({ type: 'call_raid' }); });
  $sheet.querySelectorAll('[data-cancel]').forEach((el) => (el.onclick = async () => { await order({ type: 'cancel', queueId: el.dataset.cancel }); showMenu(); }));
  $sheet.querySelectorAll('[data-battle]').forEach((el) => (el.onclick = () => showBattle(el.dataset.battle)));
  document.getElementById('logout').onclick = () => { api.logout(); unsubscribe?.(); castle = null; document.body.classList.remove('game'); closeSheet(); renderLogin(); };
  document.getElementById('notify')?.addEventListener('click', () => Notification.requestPermission().then(showMenu));
  tickClocks();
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
