// Правила одного замка: хозяйство, стройка, войско, осады.
// Этот код считает игру; сервер вызывает его, а пульт и клиент на ПК только
// показывают то, что он посчитал. Всё зависит только от номера шага и приказов,
// а считается целыми числами, поэтому расчёт повторяем на любом компьютере.
import {
  TICK_SECONDS, TICKS_PER_HOUR, MILLI, RESOURCES, RESOURCE_NAMES, UNCAPPED, BUILDINGS, FIELD,
  TAX_PER_RESIDENT_HOUR, BREAD_PER_RESIDENT_HOUR, RESIDENTS_PER_KEEP_LEVEL, RESIDENTS_PER_HOUSE,
  HOUSES_PER_KEEP_LEVEL, KEEP_MAX_LEVEL, KEEP_NEEDS, BUILDING_LEVEL_BONUS, STORAGE, BUILDERS, UNITS, TRAIN_QUEUE_PER_BARRACKS,
  HOSPITAL, ACADEMY, SIEGE, START, MARCH, PVP, CLAN, PATH, pathEffect, LOG_KEEP, BATTLES_KEEP, VALUE, LOOT, DEFENSE, DOCTRINE, REBUILD_HOLD_HOURS, REBUILD_HOLD_TYPES,
  buildingCost, buildingMinutes, storageMeasure, levelFactor, unitValue, keepHours, defenseBudget, defensePoints10,
} from './config.js';
import { terrainOf, landAndHaul, landRows, GRASS, FOREST } from './terrain.js';
import { simulateBattle, RESULT_NAMES, SIDES } from './battle.js';
import { UNIT_TYPES } from './units.js';
import { hashString } from './rng.js';
import { typicalBuild } from './bot.js';

// Меняется, когда устройство замка меняется так, что старые сохранения не годятся.
export const CASTLE_VERSION = 6;

const BUFFER_HOURS = 12; // [задано заново] сколько часов выработки здание держит у себя до сбора: ночь сна не должна ничего стоить
const LAND_FROM = (FIELD.size - FIELD.landStart) / 2;
const LAND_TO = LAND_FROM + FIELD.landStart; // не включительно
const ticks = (minutes) => Math.round((minutes * 60) / TICK_SECONDS);
const units = (m) => Math.floor(m / MILLI);

// ---------- создание ----------

export function newCastle(id, name) {
  const state = {
    version: CASTLE_VERSION,
    id,
    name,
    tick: 0,
    seq: 0,
    storage: {},
    buildings: [],
    builders: BUILDERS.start,
    queue: [],
    army: { ...START.army },
    training: [],
    wounded: Object.fromEntries(UNIT_TYPES.map((t) => [t, 0])),
    hungry: { residents: false, army: false },
    acc: { tax: 0, eatRes: 0, eatArmy: 0, heal: 0, healStock: 0 },
    threat: START.threat,
    siege: { n: 0, nextTick: SIEGE.firstAfterHours * TICKS_PER_HOUR, warned: false },
    battles: [],
    log: [],
    layoutRev: 1,
    effRev: 0,
    eff: {},
    holdPending: false,
    drafts: [null, null, null],
    away: Object.fromEntries(UNIT_TYPES.map((t) => [t, 0])), // войско в походах
    shieldUntil: PVP.newcomerShieldHours * TICKS_PER_HOUR, // новичок под щитом сутки
    hits: [], shieldFrom: {}, shameUntil: 0, attacksN: 0,
    paths: { main: null, side: null, changedTick: null },
  };
  for (const r of RESOURCES) state.storage[r] = (START.storage[r] || 0) * MILLI;
  const c = FIELD.size / 2 - 2;
  addBuilding(state, 'keep', 1, c, c);
  return state;
}

function nextId(state, prefix) {
  state.seq += 1;
  return `${prefix}${state.seq}`;
}

function addBuilding(state, type, level, x, y) {
  const b = { id: nextId(state, 'b'), type, level, x, y, buffer: 0, acc: 0 };
  state.buildings.push(b);
  touchLayout(state, type);
  return b;
}

// Планировка изменилась: угодья и подвоз пересчитаются при следующем обращении.
function touchLayout(state, type) {
  state.layoutRev += 1;
  if (REBUILD_HOLD_TYPES.has(type)) state.holdPending = true;
}

/**
 * Множители угодий и подвоза по зданиям. После перестройки стен, ворот, дорог и складов
 * восемь часов действует худшее из старого и нового значения — держать «мирную» и
 * «осадную» раскладки по таймеру бессмысленно.
 */
function ensureEff(state) {
  if (state.effRev === state.layoutRev) return;
  const fresh = landAndHaul(state.id, state.buildings);
  const next = {};
  for (const [id, e] of fresh) {
    const pct = Math.floor((e.land * e.haul) / 100);
    const prev = state.eff[id];
    const entry = { land: e.land, haul: e.haul, steps: e.steps, pct };
    if (prev) {
      const prevHold = prev.hold && prev.hold.until > state.tick ? prev.hold : null;
      const prevEff = prevHold ? Math.min(prev.pct, prevHold.pct) : prev.pct;
      if (state.holdPending && pct > prevEff) entry.hold = { pct: prevEff, until: state.tick + REBUILD_HOLD_HOURS * TICKS_PER_HOUR };
      else if (prevHold && prevHold.pct < pct) entry.hold = prevHold;
    }
    next[id] = entry;
  }
  state.eff = next;
  state.effRev = state.layoutRev;
  state.holdPending = false;
}

/** Доля выработки здания в процентах: угодья × подвоз, с учётом задержки и простоя. */
function effPct(state, b) {
  if (b.idleUntil && b.idleUntil > state.tick) return 0;
  const e = state.eff[b.id];
  if (!e) return 100;
  return e.hold && e.hold.until > state.tick ? Math.min(e.pct, e.hold.pct) : e.pct;
}

// ---------- величины замка ----------

const keepOf = (state) => state.buildings.find((b) => b.type === 'keep');
export const keepLevel = (state) => keepOf(state).level;
const built = (state, type) => state.buildings.filter((b) => b.type === type && b.level > 0);
const sumFactor = (list) => list.reduce((s, b) => s + levelFactor(b.level), 0);

export function residents(state) {
  return keepLevel(state) * RESIDENTS_PER_KEEP_LEVEL + built(state, 'house').length * RESIDENTS_PER_HOUSE;
}

export function storageCap(state) {
  const share = STORAGE.baseShare + STORAGE.perWarehouse * sumFactor(built(state, 'warehouse'));
  return Math.floor(storageMeasure(keepLevel(state)) * share) * MILLI;
}

export function protectedAmount(state) {
  return Math.floor(storageMeasure(keepLevel(state)) * STORAGE.protectedPerWarehouse * sumFactor(built(state, 'warehouse'))) * MILLI;
}

/** Укрыто от грабежа: товаров вдвое больше, чем сырья [дизайн]. */
export function protectedOf(state, r) {
  return protectedAmount(state) * (r === 'tools' || r === 'weapons' ? PATH.goodsShelter : 1);
}

// ---------- Пути ----------

/** Действующий эффект Пути (0, если Путь не выбран или сердце квартала не стоит). */
export function pathPower(state, path) {
  const slot = state.paths.main === path ? 'main' : state.paths.side === path ? 'side' : null;
  if (!slot || !built(state, PATH.list[path].heart).length) return 0;
  return pathEffect(path, slot);
}

/** Награда за осады и набеги с прибавкой Ратного дела. */
export function rewardFactor(state) {
  const e = pathPower(state, 'war');
  return 1 + (e ? (PATH.list.war.rewardMain * e) / pathEffect('war', 'main') : 0);
}

/** Цена стройки или улучшения для этого замка: прибавка Ремесла и рост цены замка с Путями. */
export function costFor(state, type, toLevel) {
  const cost = buildingCost(type, toLevel);
  let k = 1 - pathPower(state, 'craft');
  if (type === 'keep') for (const [from, boost] of Object.entries(PATH.keepBoost)) if (toLevel - 1 >= Number(from)) k = (1 - pathPower(state, 'craft')) * boost;
  if (k === 1) return cost;
  for (const r of Object.keys(cost)) cost[r] = Math.max(1, Math.round(cost[r] * k));
  return cost;
}

/** Та же цена, но часть дерева и камня заменена инструментами со склада (до 20% по ценности). */
function withTools(state, cost) {
  const have = Math.floor(state.storage.tools / MILLI);
  const raw = (cost.wood || 0) * VALUE.wood + (cost.stone || 0) * VALUE.stone;
  const n = Math.min(have, Math.floor((raw * PATH.toolsShare) / VALUE.tools));
  if (n <= 0 || raw <= 0) return cost;
  const k = 1 - (n * VALUE.tools) / raw;
  const out = { ...cost, tools: n };
  for (const r of ['wood', 'stone']) if (out[r]) out[r] = Math.max(0, Math.round(out[r] * k));
  return out;
}

/** Цена найма: оружие со склада заменяет золото по ценности [дизайн]. */
function trainCost(state, unit, count) {
  const total = {};
  for (const [r, n] of Object.entries(UNITS[unit].cost)) total[r] = n * count;
  const n = Math.min(Math.floor(state.storage.weapons / MILLI), Math.floor((total.gold || 0) / VALUE.weapons));
  if (n > 0) { total.gold -= Math.round(n * VALUE.weapons); total.weapons = n; }
  return total;
}

const armyBreadPerHour = (state) => UNIT_TYPES.reduce((s, t) => s + UNITS[t].breadPerHour * (state.army[t] + state.away[t]), 0) * (1 - pathPower(state, 'war'));

export function soldiers(state) {
  return Object.values(state.army).reduce((a, b) => a + b, 0);
}

const totalWounded = (state) => Object.values(state.wounded).reduce((a, b) => a + b, 0);

export function armyPower(state) {
  return Object.entries(state.army).reduce((s, [t, n]) => s + UNITS[t].power * n, 0);
}

function hospitalPlaces(state) {
  return Math.floor(HOSPITAL.placesPerLevel * sumFactor(built(state, 'hospital')));
}

function threatCap(state) {
  return SIEGE.threatPerKeep * keepLevel(state);
}

/**
 * Кто где работает. Жители сначала идут в здания, которые кормят замок, и ровно
 * столько, сколько нужно, чтобы хлеба хватало всем [пример]; затем в остальные
 * в порядке постройки; оставшиеся руки — снова в хлебную цепочку, про запас.
 */
const FOOD_MARGIN = 1.2; // [задано заново] запас хлебной цепочки сверх потребления

export function assignWorkers(state) {
  let free = residents(state);
  const jobs = new Map();
  const workplaces = state.buildings.filter((b) => b.level > 0 && BUILDINGS[b.type].workers);
  const give = (b, n) => {
    const room = BUILDINGS[b.type].workers - (jobs.get(b.id) || 0);
    const k = Math.max(0, Math.min(free, room, n));
    jobs.set(b.id, (jobs.get(b.id) || 0) + k);
    free -= k;
  };
  const need = breadNeedPerHour(state) * FOOD_MARGIN;
  for (const stage of ['farm', 'mill', 'bakery']) {
    let made = 0;
    for (const b of workplaces.filter((x) => x.type === stage)) {
      const per = BUILDINGS[stage].perWorkerHour * levelFactor(b.level);
      while (made < need && free > 0 && (jobs.get(b.id) || 0) < BUILDINGS[stage].workers) {
        give(b, 1);
        made += per;
      }
    }
  }
  for (const b of workplaces.filter((x) => !BUILDINGS[x.type].feeds)) give(b, Infinity);
  for (const b of workplaces.filter((x) => BUILDINGS[x.type].feeds)) give(b, Infinity);
  return { jobs, idle: free };
}

function breadNeedPerHour(state) {
  const army = armyBreadPerHour(state);
  return residents(state) * BREAD_PER_RESIDENT_HOUR + army;
}

/** Надбавка академии к добыче, в процентах от обычной выработки (100 — без надбавки). */
export function learnPct(state, b) {
  if (b && !ACADEMY.produces.includes(BUILDINGS[b.type].produces)) return 100;
  const level = Math.max(0, ...state.buildings.filter((x) => x.type === 'academy').map((x) => x.level));
  return 100 + ACADEMY.outputPctPerLevel * Math.max(0, level - 1);
}

/** Выработка здания в тысячных долях в час при данном числе работников. */
function outputMilliPerHour(b, workers, pct = 100) {
  const def = BUILDINGS[b.type];
  return Math.round((def.perWorkerHour * workers * levelFactor(b.level + (b.equipOn ? 1 : 0)) * MILLI * pct) / 100);
}

/** Сколько инструментов в час съедает оснастка: половина ценности её прибавки. */
function equipToolsMilliPerHour(b, workers) {
  const def = BUILDINGS[b.type];
  const gain = def.perWorkerHour * workers * BUILDING_LEVEL_BONUS * (VALUE[def.produces] || 0);
  return Math.round(((gain * PATH.equipCostShare) / VALUE.tools) * MILLI);
}

/** Оборонные очки: занято и бюджет, в десятых долях. */
export function defenseUsed10(state) {
  return state.buildings.reduce((s, b) => s + defensePoints10(b.type, Math.max(1, b.level)), 0);
}

function bufferCap(b) {
  return outputMilliPerHour(b, BUILDINGS[b.type].workers) * BUFFER_HOURS;
}

function addToStorage(state, res, amount) {
  if (UNCAPPED.has(res)) {
    state.storage[res] += amount;
    return amount;
  }
  const room = Math.max(0, storageCap(state) - state.storage[res]);
  const put = Math.min(room, amount);
  state.storage[res] += put;
  return put;
}

function canPay(state, cost) {
  return Object.entries(cost).every(([r, n]) => state.storage[r] >= n * MILLI);
}

function pay(state, cost, sign = 1) {
  for (const [r, n] of Object.entries(cost)) state.storage[r] -= sign * n * MILLI;
}

// Равномерное начисление: из часовой нормы на каждом шаге выходит целая доля, остаток копится.
function drip(holder, key, perHourMilli) {
  holder[key] = (holder[key] || 0) + perHourMilli;
  const out = Math.floor(holder[key] / TICKS_PER_HOUR);
  holder[key] -= out * TICKS_PER_HOUR;
  return out;
}

function log(state, events, type, text, extra = {}) {
  const e = { tick: state.tick, type, text, ...extra };
  state.log.push(e);
  if (state.log.length > LOG_KEEP) state.log.splice(0, state.log.length - LOG_KEEP);
  events.push(e);
  return e;
}

// ---------- ход времени ----------

/** Продвинуть замок до шага toTick. Возвращает события, случившиеся по пути. */
export function advance(state, toTick) {
  const events = [];
  while (state.tick < toTick) {
    state.tick += 1;
    stepBuild(state, events);
    stepEconomy(state);
    stepArmy(state, events);
    stepSiege(state, events);
  }
  return events;
}

function stepBuild(state, events) {
  for (let i = 0; i < state.queue.length; i++) {
    const q = state.queue[i];
    if (q.endTick === null || state.tick < q.endTick) continue;
    const b = state.buildings.find((x) => x.id === q.buildingId);
    b.level = q.toLevel;
    touchLayout(state, b.type);
    state.queue.splice(i, 1);
    i -= 1;
    const what = b.type === 'keep' ? `Главный замок: ${b.level}-й уровень` : q.toLevel === 1
      ? `${BUILDINGS[b.type].name}: построено` : `${BUILDINGS[b.type].name}: готов ${b.level}-й уровень`;
    log(state, events, 'build_done', what, { buildingId: b.id });
  }
  startWaiting(state);
}

function startWaiting(state) {
  let busy = state.queue.filter((q) => q.endTick !== null).length;
  for (const q of state.queue) {
    if (busy >= state.builders) break;
    if (q.endTick === null) {
      q.endTick = state.tick + Math.max(1, ticks(q.minutes));
      busy += 1;
    }
  }
}

function stepEconomy(state) {
  // Налог со всех жителей.
  addToStorage(state, 'gold', drip(state.acc, 'tax', residents(state) * TAX_PER_RESIDENT_HOUR * MILLI));

  // Производство.
  ensureEff(state);
  const { jobs } = assignWorkers(state);
  for (const b of state.buildings) {
    const def = BUILDINGS[b.type];
    if (!def.produces || b.level === 0) continue;
    const workers = jobs.get(b.id) || 0;
    // Оснастка: здание, получающее инструменты потоком, работает как на уровень выше [дизайн].
    b.equipOn = false;
    if (b.equipped && workers > 0) {
      const need = drip(b, 'toolAcc', equipToolsMilliPerHour(b, workers));
      if (state.storage.tools >= need) { state.storage.tools -= need; b.equipOn = true; }
    }
    const made = drip(b, 'acc', outputMilliPerHour(b, workers, (effPct(state, b) * learnPct(state, b)) / 100));
    if (made === 0) continue;
    if (def.feeds) {
      // Хлебная цепочка работает сама: зерно, мука и хлеб идут прямо на склад, собирать их не надо.
      // Иначе замок голодал бы каждую ночь, пока хозяин спит [задано заново: бот показал 11% голода].
      const want = def.from ? Math.min(made, state.storage[def.from]) : made;
      const put = want > 0 ? addToStorage(state, def.produces, want) : 0;
      if (def.from) state.storage[def.from] -= put;
      continue;
    }
    const room = bufferCap(b) - b.buffer;
    let amount = Math.min(made, Math.max(0, room));
    if (def.from) amount = Math.min(amount, state.storage[def.from]);
    for (const [r, q] of Object.entries(def.also || {})) amount = Math.min(amount, Math.floor(state.storage[r] / q));
    if (amount <= 0) continue;
    if (def.from) state.storage[def.from] -= amount;
    for (const [r, q] of Object.entries(def.also || {})) state.storage[r] -= Math.round(amount * q);
    b.buffer += amount;
  }

  // Еда: сначала жители, потом войско [пример].
  const resNeed = drip(state.acc, 'eatRes', Math.round(residents(state) * BREAD_PER_RESIDENT_HOUR * MILLI));
  const armyRate = armyBreadPerHour(state); // войско в походе ест дома; Ратное дело снижает содержание
  const armyNeed = drip(state.acc, 'eatArmy', Math.round(armyRate * MILLI));
  const resGot = Math.min(resNeed, state.storage.bread);
  state.storage.bread -= resGot;
  if (resNeed > 0) state.hungry.residents = resGot < resNeed;
  const armyGot = Math.min(armyNeed, state.storage.bread);
  state.storage.bread -= armyGot;
  if (armyNeed > 0) state.hungry.army = armyGot < armyNeed;
  if (armyRate === 0) state.hungry.army = false;
}

function stepArmy(state, events) {
  const head = state.training[0];
  if (head && state.tick >= head.endTick) {
    state.training.shift();
    state.army[head.unit] += 1;
    if (!state.training.some((t) => t.unit === head.unit)) {
      log(state, events, 'train_done', `Наём закончен: ${UNITS[head.unit].plural} ${state.army[head.unit]}`);
    }
    if (state.training[0]) state.training[0].endTick = state.tick + trainTicks(state, state.training[0].unit);
  }
  if (totalWounded(state) > 0) {
    state.acc.healStock += drip(state.acc, 'heal', Math.round(HOSPITAL.healPerLevelHour * sumFactor(built(state, 'hospital')) * MILLI));
    let healed = Math.floor(state.acc.healStock / MILLI);
    state.acc.healStock -= healed * MILLI;
    for (const t of UNIT_TYPES) {
      const n = Math.min(healed, state.wounded[t]);
      state.wounded[t] -= n;
      state.army[t] += n;
      healed -= n;
    }
  } else {
    state.acc.healStock = 0;
  }
}

function trainTicks(state, unit) {
  const speed = Math.max(1, sumFactor(built(state, 'barracks')));
  return Math.max(1, Math.round(ticks(UNITS[unit].minutes) / speed));
}

function stepSiege(state, events) {
  const s = state.siege;
  if (!s.warned && state.tick >= s.nextTick - ticks(SIEGE.warnMinutes)) warnSiege(state, events);
  if (state.tick >= s.nextTick) {
    runSiege(state, events);
    s.n += 1;
    s.nextTick = state.tick + SIEGE.everyHours * TICKS_PER_HOUR;
    s.warned = false;
    s.layout = null;
  }
}

// Предупреждение об осаде. Оборона, изменённая после него, вступит в силу после боя:
// бой идёт по планировке, какой она была в этот миг. Приказы башен можно менять всегда.
function warnSiege(state, events) {
  const s = state.siege;
  s.warned = true;
  s.layout = battleLayout(state);
  const d = doctrineAt(state.tick);
  log(state, events, 'raid_warning', `К замку идёт осада: ${d.name.toLowerCase()}`, {
    raidTick: s.nextTick, attackers: siegeSize(state), threat: state.threat, doctrine: d.key, side: d.side,
  });
}

export function siegePower(state) {
  return state.threat * SIEGE.powerPerThreat;
}

/** Доктрина осад на данный шаг: состав и сторона удара из расписания по зерну. */
export function doctrineAt(tick) {
  const n = Math.floor(tick / (DOCTRINE.days * 24 * TICKS_PER_HOUR));
  const h = hashString(`doctrine:${n}`);
  const d = DOCTRINE.list[h % DOCTRINE.list.length];
  return { ...d, n, side: SIDES[(h >>> 8) % 4] };
}

/** Состав осады из угрозы и доктрины. Сила от доктрины не зависит, меняются только доли. */
export function siegeArmy(threat, doctrine = DOCTRINE.list[0]) {
  const power = threat * SIEGE.powerPerThreat;
  const army = { spearman: 0, archer: 0, knight: 0, ram: 0 };
  let left = power;
  if (threat >= SIEGE.ramEveryThreat) {
    const maxRams = Math.floor((power * 0.4) / UNITS.ram.power);
    army.ram = Math.min(maxRams, Math.floor(threat / SIEGE.ramEveryThreat) * doctrine.rams);
    left -= army.ram * UNITS.ram.power;
  }
  let mix = doctrine.mix;
  if (threat < SIEGE.knightsFromThreat) mix = { spearman: mix.spearman + mix.knight, archer: mix.archer };
  for (const [t, share] of Object.entries(mix)) army[t] = Math.floor((left * share) / UNITS[t].power);
  if (army.spearman + army.archer + army.knight === 0) army.spearman = 1;
  return army;
}

function siegeSize(state) {
  return Object.values(siegeArmy(state.threat, doctrineAt(state.tick))).reduce((a, b) => a + b, 0);
}

/** Снимок своей земли для боя: постройки с координатами от края своей земли. */
export function battleLayout(state) {
  return state.buildings
    .filter((b) => b.level > 0)
    .map((b) => {
      const o = { id: b.id, type: b.type, x: b.x - LAND_FROM, y: b.y - LAND_FROM, size: BUILDINGS[b.type].size, level: b.level };
      if (b.type === 'tower' && b.order) o.order = { ...b.order };
      return o;
    });
}

// Приказы башен берутся свежие, даже если планировка снята раньше.
function withLiveOrders(state, layout) {
  return layout.map((s) => {
    if (s.type !== 'tower') return s;
    const b = state.buildings.find((x) => x.id === s.id);
    return b?.order ? { ...s, order: { ...b.order } } : s;
  });
}

/**
 * Глубина пролома G: какая доля запаса лежала в точках, до которых дошёл враг.
 * 40% запаса в главном замке, остальное в складах по их вместимости.
 */
export function reachOf(structures, destroyedIds) {
  const gone = new Set(destroyedIds);
  const stores = structures.filter((s) => s.type === 'warehouse');
  const total = stores.reduce((a, s) => a + levelFactor(s.level), 0);
  const keep = structures.find((s) => s.type === 'keep');
  let g = 0;
  if (gone.has(keep.id)) g += stores.length ? LOOT.keepShare : 1;
  for (const s of stores) if (gone.has(s.id)) g += ((1 - LOOT.keepShare) * levelFactor(s.level)) / total;
  return Math.round(g * 100) / 100;
}

function runSiege(state, events) {
  const n = state.siege.n;
  const doctrine = doctrineAt(state.tick);
  const enemy = siegeArmy(state.threat, doctrine);
  const enemyPower = siegePower(state);
  const structures = withLiveOrders(state, state.siege.layout || battleLayout(state));
  const defensePower = structures.reduce((a, s) => a + defensePoints10(s.type, s.level), 0) / 10;
  const garrisonPower = armyPower(state) + DEFENSE.structureCredit * defensePower;
  const record = simulateBattle({
    seed: hashString(`${state.id}:${n}`),
    side: doctrine.side,
    land: FIELD.landStart,
    structures,
    attackers: enemy,
    defenders: { ...state.army },
    hungry: state.hungry.army,
  });
  // Павшие: 60% попадают в лазарет, если есть места [пример]. Таран в замке не воюет.
  let places = Math.max(0, hospitalPlaces(state) - totalWounded(state));
  const woundedNow = {};
  for (const [t, lost] of Object.entries(record.fallen)) {
    state.army[t] -= lost;
    const w = Math.min(places, Math.floor(lost * HOSPITAL.woundedShare));
    places -= w;
    state.wounded[t] += w;
    if (w) woundedNow[t] = w;
  }

  // Добыча по глубине пролома: враг уносит только из тех складов, до которых дошёл.
  const reach = LOOT.byReach ? reachOf(structures, record.destroyed) : record.result === 'sacked' ? 1 : 0;
  const loot = {};
  if (reach > 0) {
    const prot = protectedAmount(state);
    for (const r of RESOURCES) {
      if (UNCAPPED.has(r)) continue;
      const lost = Math.floor(Math.max(0, state.storage[r] - prot * (r === 'tools' || r === 'weapons' ? PATH.goodsShelter : 1)) * SIEGE.sackLoss * reach);
      state.storage[r] -= lost;
      if (lost >= MILLI) loot[r] = units(lost);
    }
  }
  // Разорённое здание простаивает час и чинится само.
  const ruined = [];
  for (const id of record.destroyed) {
    const b = state.buildings.find((x) => x.id === id);
    if (!b || !BUILDINGS[b.type].produces) continue;
    b.idleUntil = state.tick + LOOT.ruinHours * TICKS_PER_HOUR;
    ruined.push(b.id);
  }
  // Сработавшие волчьи ямы одноразовые.
  for (const id of record.spentPits) {
    const i = state.buildings.findIndex((x) => x.id === id);
    if (i >= 0) { state.buildings.splice(i, 1); touchLayout(state, 'pit'); }
  }

  let reward = 0;
  const before = state.threat;
  if (reach >= LOOT.shieldReach) {
    state.threat = Math.max(1, state.threat - 1);
  } else {
    // Награда — 15% ценности разбитого войска [пример].
    for (const [t, k] of Object.entries(record.killed)) reward += k * unitValue(t);
    reward = Math.floor(reward * SIEGE.rewardShare * rewardFactor(state));
    addToStorage(state, 'gold', reward * MILLI);
    // Угрозу растит войско: враг не проломил стену, а гарнизон вместе с 30% оборонной мощи
    // построек не слабее 65% силы врага.
    if (record.result === 'repelled' && garrisonPower >= SIEGE.armyShare * enemyPower) {
      state.threat = Math.min(threatCap(state), state.threat + 1);
    }
  }
  // Здания после боя восстанавливаются сразу [пример]; стены и ворота пока тоже [задано заново].
  const battle = {
    id: `${state.id}-${n}`, n, tick: state.tick, doctrine: doctrine.key, reach, loot, reward, ruined,
    wounded: woundedNow, threat: { before, after: state.threat }, record,
  };
  state.battles.push(battle);
  if (state.battles.length > BATTLES_KEEP) state.battles.splice(0, state.battles.length - BATTLES_KEEP);
  const text = reach > 0 && record.result !== 'sacked' ? 'враг добрался до запасов' : RESULT_NAMES[record.result].toLowerCase();
  log(state, events, 'battle', `Осада: ${text}`, { battleId: battle.id, result: record.result, reach });
}

/**
 * Полигон: пробный штурм любого состава на свою планировку или на черновик.
 * Ничего не тратит и ничего не меняет.
 */
export function polygon(state, opts = {}) {
  const draft = Number.isInteger(opts.draft) ? state.drafts[opts.draft] : null;
  const structures = withLiveOrders(state, draft ? draft.structures : battleLayout(state));
  if (!structures.some((s) => s.type === 'keep')) return null;
  const attackers = {};
  for (const t of UNIT_TYPES) attackers[t] = Math.max(0, Math.min(500, opts.attackers?.[t] | 0));
  if (!Object.values(attackers).some(Boolean)) Object.assign(attackers, siegeArmy(state.threat, doctrineAt(state.tick)));
  const input = {
    seed: Number.isInteger(opts.seed) ? opts.seed : hashString(`polygon:${state.id}:${state.tick}`),
    side: SIDES.includes(opts.side) ? opts.side : doctrineAt(state.tick).side,
    land: FIELD.landStart,
    structures,
    attackers,
    defenders: { ...state.army },
    hungry: state.hungry.army,
  };
  const rec = simulateBattle(input, { replay: true });
  return {
    result: rec.result, resultName: RESULT_NAMES[rec.result], reach: reachOf(structures, rec.destroyed), breached: rec.breached,
    attackers, side: rec.input.side, survivors: rec.survivors, fallen: rec.fallen, killed: rec.killed,
    fingerprint: rec.fingerprint, land: input.land, ...rec.replay,
  };
}

// Проверка чертежа: типы известны, клетки на своей земле, постройки не пересекаются.
function cleanStructures(list) {
  if (!Array.isArray(list) || list.length > 800) return null;
  const N = FIELD.landStart;
  const occ = new Uint8Array(N * N);
  const out = [];
  let keeps = 0;
  for (const [i, raw] of list.entries()) {
    const def = BUILDINGS[raw?.type];
    if (!def) return null;
    const { x, y } = raw;
    const size = def.size;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x + size > N || y + size > N) return null;
    for (let dy = 0; dy < size; dy++) for (let dx = 0; dx < size; dx++) {
      if (occ[(y + dy) * N + x + dx]) return null;
      occ[(y + dy) * N + x + dx] = 1;
    }
    if (raw.type === 'keep') keeps++;
    const level = Math.max(1, Math.min(KEEP_MAX_LEVEL, raw.level | 0 || 1));
    out.push({ id: `d${i}`, type: raw.type, x, y, size, level });
  }
  return keeps === 1 ? out : null;
}

const encodeDraft = (structures) => structures.map((s) => `${s.type}:${s.x}:${s.y}:${s.level}`).join(';');
const decodeDraft = (code) => String(code).split(';').filter(Boolean).map((p) => {
  const [type, x, y, level] = p.split(':');
  return { type, x: Number(x), y: Number(y), level: Number(level) };
});

// ---------- приказы ----------

/**
 * Приказ применяется на текущем шаге замка (сервер перед этим продвигает время).
 * Возвращает { ok: true, events } или { ok: false, error }.
 */
export function applyOrder(state, order) {
  const events = [];
  const handler = ORDERS[order?.type];
  if (!handler) return { ok: false, error: 'Неизвестный приказ' };
  const error = handler(state, order, events);
  if (error) return { ok: false, error };
  return { ok: true, events };
}

function queueLimit(state) {
  return state.builders * (1 + BUILDERS.queuePerBuilder);
}

function pendingLevel(state, b) {
  return state.queue.filter((q) => q.buildingId === b.id).reduce((m, q) => Math.max(m, q.toLevel), b.level);
}

/** Можно ли улучшить здание; возвращает причину отказа или null. */
function upgradeBlock(state, b) {
  const def = BUILDINGS[b.type];
  if (def.upgradable === false) return `${def.name} не улучшается`;
  const from = pendingLevel(state, b);
  if (b.type === 'keep') {
    if (from >= KEEP_MAX_LEVEL) return 'Это наибольший уровень замка';
    if (from !== b.level) return 'Замок уже улучшается';
    for (const [type, since] of Object.entries(KEEP_NEEDS)) {
      if (since > b.level) continue;
      if (!state.buildings.some((x) => x.type === type && x.level >= b.level)) {
        return `Сначала нужно здание «${BUILDINGS[type].name}» ${b.level}-го уровня`;
      }
    }
    return null;
  }
  if (b.level === 0) return 'Здание ещё строится';
  if (from >= keepLevel(state)) return 'Здание не может быть выше уровня замка';
  return null;
}

/** Где и что можно поставить; возвращает причину отказа или null. */
export function placeBlock(state, type, x, y) {
  const def = BUILDINGS[type];
  if (!def || def.unique) return 'Такое здание поставить нельзя';
  if ((def.needsKeep || 1) > keepLevel(state)) return `${def.name} открывается на ${def.needsKeep}-м уровне замка`;
  if (def.needsPath && state.paths.main !== def.needsPath && state.paths.side !== def.needsPath) return `${def.name}: нужен Путь «${PATH.list[def.needsPath].name}»`;
  if (def.single && state.buildings.some((b) => b.type === type)) return `${def.name} в замке один`;
  if (type === 'house' && state.buildings.filter((b) => b.type === 'house').length >= HOUSES_PER_KEEP_LEVEL * keepLevel(state)) {
    return `Домов не больше ${HOUSES_PER_KEEP_LEVEL} на уровень замка`;
  }
  if (!Number.isInteger(x) || !Number.isInteger(y)) return 'Не указана клетка';
  const s = def.size;
  if (x < LAND_FROM || y < LAND_FROM || x + s > LAND_TO || y + s > LAND_TO) return 'Эта земля ещё не ваша';
  for (const b of state.buildings) {
    const bs = BUILDINGS[b.type].size;
    if (x < b.x + bs && b.x < x + s && y < b.y + bs && b.y < y + s) return 'Место занято';
  }
  const terrain = terrainOf(state.id);
  for (let dy = 0; dy < s; dy++) {
    for (let dx = 0; dx < s; dx++) {
      const t = terrain[(y + dy) * FIELD.size + x + dx];
      if (t !== GRASS) return t === FOREST ? 'Здесь лес: строить можно только на открытой земле' : 'Здесь скалы: строить можно только на открытой земле';
    }
  }
  if (def.defense && defenseUsed10(state) + defensePoints10(type) > defenseBudget(keepLevel(state)) * 10) {
    return 'Не хватает очков обороны: стены, башни, рвы и ямы делят один бюджет';
  }
  return null;
}

const ORDERS = {
  // Собрать: всё, что накопили здания, — на склад.
  collect(state, _order, events) {
    const got = {};
    for (const b of state.buildings) {
      const res = BUILDINGS[b.type].produces;
      if (!res || b.buffer === 0) continue;
      const put = addToStorage(state, res, b.buffer);
      b.buffer -= put;
      got[res] = (got[res] || 0) + put;
    }
    const parts = Object.entries(got).filter(([, n]) => n >= MILLI).map(([r, n]) => `${RESOURCE_NAMES[r].toLowerCase()} ${units(n)}`);
    if (parts.length === 0) return 'Собирать пока нечего или склад полон';
    log(state, events, 'collected', `Собрано: ${parts.join(', ')}`);
    return null;
  },

  // Поставить улучшение здания в очередь.
  upgrade(state, order, events) {
    const b = state.buildings.find((x) => x.id === order.buildingId);
    if (!b) return 'Нет такого здания';
    const block = upgradeBlock(state, b);
    if (block) return block;
    return enqueue(state, b, pendingLevel(state, b) + 1, events);
  },

  // Поставить здание на клетку (левый верхний угол).
  build(state, order, events) {
    const type = order.buildingType;
    const block = placeBlock(state, type, order.x, order.y);
    if (block) return block;
    const def = BUILDINGS[type];
    const cost = withTools(state, costFor(state, type, 1));
    if (!canPay(state, cost)) return 'Не хватает ресурсов';
    // Стена и ворота ставятся сразу и строителя не занимают [пример].
    if (def.minutes === 0) {
      pay(state, cost);
      addBuilding(state, type, 1, order.x, order.y);
      return null;
    }
    if (state.queue.length >= queueLimit(state)) return 'Очередь стройки полна';
    const b = addBuilding(state, type, 0, order.x, order.y);
    return enqueue(state, b, 1, events);
  },

  // Снести здание (стену, ворота или пустое здание). Возвращается половина цены [пример: доля исходной цены].
  demolish(state, order, events) {
    const b = state.buildings.find((x) => x.id === order.buildingId);
    if (!b || b.type === 'keep') return 'Это здание снести нельзя';
    if (state.queue.some((q) => q.buildingId === b.id)) return 'Сначала отмените стройку';
    const cost = buildingCost(b.type, 1);
    for (const [r, n] of Object.entries(cost)) addToStorage(state, r, Math.floor(n / 2) * MILLI);
    state.buildings.splice(state.buildings.indexOf(b), 1);
    delete state.eff[b.id];
    touchLayout(state, b.type);
    log(state, events, 'demolished', `${BUILDINGS[b.type].name}: снесено`);
    return null;
  },

  // Отменить заказ стройки; ресурсы возвращаются.
  cancel(state, order, events) {
    const i = state.queue.findIndex((q) => q.id === order.queueId);
    if (i < 0) return 'Нет такого заказа';
    const q = state.queue[i];
    if (state.queue.slice(i + 1).some((x) => x.buildingId === q.buildingId)) {
      return 'Сначала отмените более поздние заказы этого здания';
    }
    state.queue.splice(i, 1);
    pay(state, q.cost, -1);
    const b = state.buildings.find((x) => x.id === q.buildingId);
    if (b.level === 0) {
      state.buildings.splice(state.buildings.indexOf(b), 1);
      touchLayout(state, b.type);
    }
    startWaiting(state);
    log(state, events, 'build_cancelled', `${BUILDINGS[b.type].name}: заказ отменён, ресурсы возвращены`);
    return null;
  },

  // Нанять воинов в казармах.
  train(state, order, events) {
    const unit = order.unit || 'spearman';
    const def = UNITS[unit];
    if (!def) return 'Нет такого рода войск';
    const barracks = built(state, 'barracks');
    if (barracks.length === 0) return 'Нужны казармы';
    if (def.needs) {
      if (keepLevel(state) < def.needs.keep) return `${def.name}: нужен замок ${def.needs.keep}-го уровня`;
      if (!barracks.some((b) => b.level >= def.needs.barracks)) return `${def.name}: нужны казармы ${def.needs.barracks}-го уровня`;
    }
    const room = TRAIN_QUEUE_PER_BARRACKS * barracks.length - state.training.length;
    if (room <= 0) return 'Очередь найма полна';
    const count = Math.max(1, Math.min(order.count | 0 || 1, room));
    const total = trainCost(state, unit, count);
    if (!canPay(state, total)) return 'Не хватает ресурсов';
    pay(state, total);
    for (let i = 0; i < count; i++) state.training.push({ unit, endTick: null });
    if (state.training[0].endTick === null) state.training[0].endTick = state.tick + trainTicks(state, state.training[0].unit);
    log(state, events, 'train_queued', `Наём: ${def.plural} ${count}`);
    return null;
  },

  // Вылечить раненых сразу, за хлеб: 40% их ценности [пример].
  heal(state, _order, events) {
    const n = totalWounded(state);
    if (n === 0) return 'Раненых нет';
    const value = Object.entries(state.wounded).reduce((s, [t, k]) => s + k * unitValue(t), 0);
    const bread = Math.ceil((value * HOSPITAL.instantShare) / VALUE.bread);
    if (!canPay(state, { bread })) return `Нужно хлеба: ${bread}`;
    pay(state, { bread });
    for (const t of UNIT_TYPES) {
      state.army[t] += state.wounded[t];
      state.wounded[t] = 0;
    }
    log(state, events, 'healed', `Вылечено раненых: ${n}, хлеба ${bread}`);
    return null;
  },

  // Приказ башне: кого бить, когда открывать огонь и какое навершие. Менять можно всегда.
  tower_order(state, order) {
    const b = state.buildings.find((x) => x.id === order.buildingId && x.type === 'tower');
    if (!b) return 'Нет такой башни';
    const target = ['nearest', 'rams', 'strongest'].includes(order.target) ? order.target : 'nearest';
    const top = ['far', 'fast'].includes(order.top) ? order.top : 'far';
    const hold = Math.max(0, Math.min(8, order.hold | 0));
    b.order = { target, top, hold };
    return null;
  },

  // Сохранить черновик планировки: нынешнюю или присланную. Черновиков три.
  draft_save(state, order, events) {
    const slot = order.slot | 0;
    if (slot < 0 || slot > 2) return 'Черновиков три';
    const structures = order.structures ? cleanStructures(order.structures)
      : battleLayout(state).map(({ id, type, x, y, size, level }) => ({ id, type, x, y, size, level }));
    if (!structures) return 'Чертёж не годится';
    state.drafts[slot] = { name: String(order.name || `Черновик ${slot + 1}`).slice(0, 40), structures };
    log(state, events, 'draft_saved', `Черновик ${slot + 1} сохранён`);
    return null;
  },

  // Принять чужой чертёж по коду.
  draft_import(state, order, events) {
    const slot = order.slot | 0;
    if (slot < 0 || slot > 2) return 'Черновиков три';
    const structures = cleanStructures(decodeDraft(order.code));
    if (!structures) return 'Код чертежа не годится';
    state.drafts[slot] = { name: String(order.name || `Чертёж ${slot + 1}`).slice(0, 40), structures };
    log(state, events, 'draft_saved', `Чертёж принят в черновик ${slot + 1}`);
    return null;
  },

  // Пробная осада: для проверки враг приходит через полчаса игрового времени.
  // Выбрать Путь: главный с 3-го уровня замка, побочный с 5-го; смена не чаще раза в 7 суток.
  path_choose(state, order, events) {
    const path = order.path, slot = order.slot === 'side' ? 'side' : 'main';
    if (!PATH.list[path]) return 'Такого Пути нет';
    const need = slot === 'main' ? PATH.mainKeep : PATH.sideKeep;
    if (keepLevel(state) < need) return `${slot === 'main' ? 'Главный' : 'Побочный'} Путь выбирается на ${need}-м уровне замка`;
    const other = slot === 'main' ? 'side' : 'main';
    if (state.paths[slot] === path) return 'Этот Путь уже выбран';
    if (state.paths[other] === path) return 'Этот Путь уже выбран вторым';
    const old = state.paths[slot];
    if (old) {
      const since = state.paths.changedTick;
      if (since != null && state.tick - since < PATH.changeDays * 24 * TICKS_PER_HOUR) return `Путь меняется не чаще раза в ${PATH.changeDays} суток`;
      // Квартал перестраивается за половину его цены: сердце и мастерская меняют вид.
      const swap = { [PATH.list[old].heart]: PATH.list[path].heart, [PATH.list[old].workshop]: PATH.list[path].workshop };
      const mine = state.buildings.filter((b) => swap[b.type]);
      const cost = {};
      for (const b of mine) for (const [r, n] of Object.entries(buildingCost(b.type, 1))) cost[r] = (cost[r] || 0) + Math.round(n * PATH.changeCostShare);
      if (!canPay(state, cost)) return `Перестройка квартала стоит ${Object.entries(cost).map(([r, n]) => `${RESOURCE_NAMES[r].toLowerCase()} ${n}`).join(', ')}`;
      pay(state, cost);
      for (const b of mine) { b.type = swap[b.type]; b.buffer = 0; }
      state.paths.changedTick = state.tick;
    } else if (state.paths.changedTick == null && slot === 'main') {
      state.paths.changedTick = null; // первый выбор сменой не считается
    }
    state.paths[slot] = path;
    log(state, events, 'path', `${slot === 'main' ? 'Главный' : 'Побочный'} Путь: ${PATH.list[path].name}`);
    return null;
  },

  // Оснастка: здание получает инструменты потоком и работает как на уровень выше.
  equip(state, order) {
    const b = state.buildings.find((x) => x.id === order.buildingId);
    if (!b || !BUILDINGS[b.type].produces) return 'Оснастить можно только добывающее здание или мастерскую';
    if (BUILDINGS[b.type].produces === 'tools') return 'Мастерская инструментов сама себя не оснащает';
    b.equipped = !!order.on;
    return null;
  },

  // «Типовая застройка»: сервер сам ставит то, что поставил бы эталонный игрок, на что хватает ресурсов.
  typical(state, _order, events) {
    const done = typicalBuild(state);
    if (!done) return 'Типовой застройке сейчас нечего добавить: не хватает ресурсов или занята очередь стройки';
    log(state, events, 'typical', `Типовая застройка: принято заказов ${done}`);
    return null;
  },

  call_raid(state, _order, events) {
    const s = state.siege;
    const warn = ticks(SIEGE.warnMinutes);
    if (s.nextTick - state.tick <= warn) return 'Осада и так уже близко';
    s.nextTick = state.tick + warn;
    warnSiege(state, events);
    return null;
  },
};

function enqueue(state, b, toLevel, events) {
  if (state.queue.length >= queueLimit(state)) return 'Очередь стройки полна';
  const cost = withTools(state, costFor(state, b.type, toLevel));
  if (!canPay(state, cost)) {
    if (b.level === 0) state.buildings.splice(state.buildings.indexOf(b), 1);
    return 'Не хватает ресурсов';
  }
  pay(state, cost);
  const minutes = buildingMinutes(b.type, toLevel);
  state.queue.push({ id: nextId(state, 'q'), buildingId: b.id, toLevel, cost, minutes, endTick: null });
  startWaiting(state);
  const name = BUILDINGS[b.type].name;
  log(state, events, 'build_queued', toLevel === 1 ? `${name}: заложено` : `${name}: заказан ${toLevel}-й уровень`);
  return null;
}

// ---------- походы и нападения игроков (зовёт карта государства) ----------

const powerOf = (army) => UNIT_TYPES.reduce((s, t) => s + UNITS[t].power * (army[t] || 0), 0);

/** Сила игрока целиком: войско дома и в походах. По ней ставится метка позора. */
export function might(state) {
  return powerOf(state.army) + powerOf(state.away);
}

export const marchesMax = (state) => MARCH.base + Math.floor(keepLevel(state) / MARCH.perKeepLevels);
export const hasShield = (state) => state.shieldUntil > state.tick;

/** Вывести отряд из замка в поход. Возвращает причину отказа или null. */
export function sendArmy(state, army) {
  const out = {};
  let total = 0;
  for (const t of UNIT_TYPES) {
    const n = army?.[t] ?? 0;
    if (!Number.isInteger(n) || n < 0) return 'Состав отряда указан неверно';
    if (n > state.army[t]) return `Столько воинов нет дома: ${UNITS[t].name.toLowerCase()}`;
    out[t] = n;
    total += n;
  }
  if (!total) return 'В отряде никого нет';
  for (const t of UNIT_TYPES) { state.army[t] -= out[t]; state.away[t] += out[t]; }
  return null;
}

/** Отряд вернулся: уцелевшие домой, часть павших в лазарет, добыча на склад (сколько влезет). */
export function returnArmy(state, sent, survivors, loot, text) {
  const events = [];
  let places = Math.max(0, hospitalPlaces(state) - totalWounded(state));
  for (const t of UNIT_TYPES) {
    const went = sent[t] || 0, back = Math.min(went, survivors[t] || 0);
    state.away[t] = Math.max(0, state.away[t] - went);
    state.army[t] += back;
    const w = Math.min(places, Math.floor((went - back) * HOSPITAL.woundedShare));
    places -= w;
    state.wounded[t] += w;
  }
  const got = {};
  for (const [r, n] of Object.entries(loot || {})) {
    const put = addToStorage(state, r, Math.round(n * MILLI));
    if (put >= MILLI) got[r] = units(put);
  }
  const parts = Object.entries(got).map(([r, n]) => `${RESOURCE_NAMES[r].toLowerCase()} ${n}`);
  log(state, events, 'march_back', `${text}${parts.length ? `. Добыча: ${parts.join(', ')}` : ''}`, { loot: got });
  return events;
}

/**
 * На замок напал игрок. Бой идёт по той же планировке, что и осада; потеря — ставка PVP.lossRate
 * от незащищённого на глубину пролома, но не больше, чем отряд унесёт.
 */
export function sufferAttack(state, { attackers, seed, side, by, carryValue }) {
  const events = [];
  const structures = battleLayout(state);
  const record = simulateBattle({
    seed, side, land: FIELD.landStart, structures, attackers, defenders: { ...state.army }, hungry: state.hungry.army,
  });
  let places = Math.max(0, hospitalPlaces(state) - totalWounded(state));
  const woundedNow = {};
  for (const [t, lost] of Object.entries(record.fallen)) {
    state.army[t] -= lost;
    const w = Math.min(places, Math.floor(lost * HOSPITAL.woundedShare));
    places -= w;
    state.wounded[t] += w;
    if (w) woundedNow[t] = w;
  }
  const reach = reachOf(structures, record.destroyed);
  const prot = protectedAmount(state);
  const want = {};
  let value = 0;
  for (const r of RESOURCES) {
    if (UNCAPPED.has(r)) continue;
    const lost = Math.floor(Math.max(0, state.storage[r] - prot * (r === 'tools' || r === 'weapons' ? PATH.goodsShelter : 1)) * PVP.lossRate * reach);
    if (lost <= 0) continue;
    want[r] = lost;
    value += (lost / MILLI) * VALUE[r];
  }
  const k = value > carryValue ? carryValue / value : 1;
  const loot = {};
  let taken = 0;
  for (const [r, lost] of Object.entries(want)) {
    const n = Math.floor(lost * k);
    state.storage[r] -= n;
    taken += (n / MILLI) * VALUE[r];
    if (n >= MILLI) loot[r] = units(n);
  }
  const ruined = [];
  for (const id of record.destroyed) {
    const b = state.buildings.find((x) => x.id === id);
    if (!b || !BUILDINGS[b.type].produces) continue;
    b.idleUntil = state.tick + LOOT.ruinHours * TICKS_PER_HOUR;
    ruined.push(b.id);
  }
  for (const id of record.spentPits) {
    const i = state.buildings.findIndex((x) => x.id === id);
    if (i >= 0) { state.buildings.splice(i, 1); touchLayout(state, 'pit'); }
  }
  // Щит: за последние 8 часов взято не меньше половины запасов и не меньше часа дохода;
  // от одного и того же нападающего — не чаще раза в 7 суток.
  const before = state.threat;
  const windowTicks = PVP.shieldWindowHours * TICKS_PER_HOUR;
  state.hits = state.hits.filter((h) => h.tick > state.tick - windowTicks);
  state.hits.push({ tick: state.tick, g: reach, value: taken, by: by.id });
  const sumG = state.hits.reduce((a, h) => a + h.g, 0);
  const sumValue = state.hits.reduce((a, h) => a + h.value, 0);
  const hourIncome = Object.entries(hourly(state)).reduce((a, [r, n]) => a + Math.max(0, n) * VALUE[r], 0);
  const last = state.shieldFrom[by.id];
  const fresh = last == null || state.tick - last >= PVP.sameAttackerDays * 24 * TICKS_PER_HOUR;
  let shield = false;
  if (sumG >= PVP.shieldReach && sumValue >= hourIncome && fresh) {
    state.shieldUntil = state.tick + PVP.shieldHours * TICKS_PER_HOUR;
    state.shieldFrom[by.id] = state.tick;
    state.threat = Math.max(1, state.threat - 1);
    state.hits = [];
    shield = true;
  }
  const n = state.attacksN++;
  const battle = {
    id: `${state.id}-a${n}`, n, kind: 'attack', by: { id: by.id, name: by.name }, tick: state.tick, doctrine: null,
    reach, loot, reward: 0, ruined, wounded: woundedNow, threat: { before, after: state.threat }, record,
  };
  state.battles.push(battle);
  if (state.battles.length > BATTLES_KEEP) state.battles.splice(0, state.battles.length - BATTLES_KEEP);
  const text = reach > 0 ? `${by.name} добрался до запасов${shield ? '; замок под щитом на 8 часов' : ''}` : `${by.name} отбит`;
  log(state, events, 'battle', `Нападение: ${text}`, { battleId: battle.id, result: record.result, reach });
  return { record, reach, loot, battleId: battle.id, shield, events };
}

/** Записать нападающему его бой, чтобы он мог посмотреть повтор. */
export function keepBattle(state, battle) {
  state.battles.push({ ...battle, tick: state.tick });
  if (state.battles.length > BATTLES_KEEP) state.battles.splice(0, state.battles.length - BATTLES_KEEP);
}

/** Помощь клана: срезает время стройки. Возвращает false, если помогать нечему. */
export function helpQueue(state, queueId, helperId) {
  const q = state.queue.find((x) => x.id === queueId);
  if (!q || q.endTick == null) return false;
  q.helpers ||= [];
  if (q.helpers.includes(helperId) || q.helpers.length >= CLAN.helpsMax) return false;
  q.helpers.push(helperId);
  const cut = Math.max(CLAN.helpMinMinutes, (q.minutes * CLAN.helpPct) / 100) * 60 / TICK_SECONDS;
  q.endTick = Math.max(state.tick + 1, Math.round(q.endTick - cut));
  return true;
}

/** Снять золото (создание клана, разведка). */
export function payGold(state, gold) {
  if (state.storage.gold < gold * MILLI) return false;
  state.storage.gold -= gold * MILLI;
  return true;
}

export function note(state, type, text, extra = {}) {
  const events = [];
  log(state, events, type, text, extra);
  return events;
}

// ---------- что видят пульт и клиент ----------

/** Доход и расход за час по каждому ресурсу при нынешней расстановке жителей. */
function hourly(state) {
  const { jobs } = assignWorkers(state);
  const net = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  net.gold += residents(state) * TAX_PER_RESIDENT_HOUR;
  for (const b of state.buildings) {
    const def = BUILDINGS[b.type];
    if (!def.produces || b.level === 0) continue;
    const out = outputMilliPerHour(b, jobs.get(b.id) || 0, (effPct(state, b) * learnPct(state, b)) / 100) / MILLI;
    net[def.produces] += out;
    if (def.from) net[def.from] -= out;
    for (const [r, q] of Object.entries(def.also || {})) net[r] -= out * q;
  }
  net.bread -= residents(state) * BREAD_PER_RESIDENT_HOUR;
  net.bread -= armyBreadPerHour(state);
  for (const r of RESOURCES) net[r] = Math.round(net[r] * 10) / 10;
  return net;
}

/** Готовый к показу вид замка. secondsPerTick переводит шаги в секунды настоящего времени. */
const count = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);

export function castleView(state, secondsPerTick = TICK_SECONDS) {
  const secs = (tick) => (tick == null ? null : Math.max(0, Math.round((tick - state.tick) * secondsPerTick)));
  const realMinutes = (m) => Math.round(((m * 60) / TICK_SECONDS) * secondsPerTick / 60 * 10) / 10;
  ensureEff(state);
  const { jobs, idle } = assignWorkers(state);
  const keep = keepOf(state);
  const doctrineNow = doctrineAt(state.tick);
  const doctrineTicks = DOCTRINE.days * 24 * TICKS_PER_HOUR;
  const doctrineEnds = (doctrineNow.n + 1) * doctrineTicks;
  const doctrineNext = doctrineEnds - state.tick <= DOCTRINE.showAheadDays * 24 * TICKS_PER_HOUR ? doctrineAt(doctrineEnds) : null;
  const storage = {};
  for (const r of RESOURCES) storage[r] = units(state.storage[r]);

  const buildings = state.buildings.map((b) => {
    const def = BUILDINGS[b.type];
    const block = upgradeBlock(state, b);
    const toLevel = pendingLevel(state, b) + 1;
    return {
      id: b.id,
      type: b.type,
      name: def.name,
      level: b.level,
      x: b.x,
      y: b.y,
      size: def.size,
      building: b.level === 0,
      equipped: !!b.equipped,
      equipOn: !!b.equipOn,
      workers: def.workers ? { busy: jobs.get(b.id) || 0, places: def.workers } : null,
      ready: def.produces
        ? { res: def.produces, amount: units(b.buffer), cap: units(bufferCap(b)), perHour: outputMilliPerHour(b, jobs.get(b.id) || 0, (effPct(state, b) * learnPct(state, b)) / 100) / MILLI }
        : null,
      // Угодья и подвоз, в процентах; steps — шагов телеги до склада; holdSeconds — сколько ещё
      // действует худшее значение после перестройки; idleSeconds — простой после разорения.
      eff: state.eff[b.id] ? {
        land: state.eff[b.id].land,
        haul: state.eff[b.id].haul,
        steps: state.eff[b.id].steps,
        now: effPct(state, b),
        holdSeconds: state.eff[b.id].hold && state.eff[b.id].hold.until > state.tick ? secs(state.eff[b.id].hold.until) : 0,
        idleSeconds: b.idleUntil && b.idleUntil > state.tick ? secs(b.idleUntil) : 0,
      } : null,
      order: b.type === 'tower' ? (b.order || { target: 'nearest', top: 'far', hold: 0 }) : undefined,
      defense: defensePoints10(b.type, Math.max(1, b.level)) / 10,
      nextUpgrade: def.upgradable === false || toLevel > KEEP_MAX_LEVEL ? null : {
        toLevel,
        cost: costFor(state, b.type, toLevel),
        minutes: realMinutes(buildingMinutes(b.type, toLevel)),
        blockedBy: block,
      },
    };
  });

  const buildable = Object.entries(BUILDINGS)
    .filter(([, d]) => !d.unique)
    .map(([type, d]) => {
      let blockedBy = (d.needsKeep || 1) > keep.level ? `открывается на ${d.needsKeep}-м уровне замка` : null;
      if (!blockedBy && d.needsPath && state.paths.main !== d.needsPath && state.paths.side !== d.needsPath) blockedBy = `нужен Путь «${PATH.list[d.needsPath].name}»`;
      if (!blockedBy && d.single && state.buildings.some((b) => b.type === type)) blockedBy = 'уже построено';
      if (!blockedBy && type === 'house' && state.buildings.filter((b) => b.type === 'house').length >= HOUSES_PER_KEEP_LEVEL * keep.level) {
        blockedBy = `домов не больше ${HOUSES_PER_KEEP_LEVEL} на уровень замка`;
      }
      return { type, name: d.name, size: d.size, cost: costFor(state, type, 1), minutes: realMinutes(d.minutes), defense: defensePoints10(type) / 10, blockedBy };
    });

  return {
    id: state.id,
    name: state.name,
    tick: state.tick,
    secondsPerTick,
    field: { size: FIELD.size, land: { from: LAND_FROM, to: LAND_TO } },
    // Местность своей земли построчно: '.' открытая земля, 'f' лес, 'r' скалы.
    terrain: landRows(state.id, LAND_FROM, LAND_TO),
    defense: { used: defenseUsed10(state) / 10, budget: defenseBudget(keep.level) },
    academy: { outputPct: learnPct(state, null) - 100 },
    shield: { secondsLeft: Math.max(0, secs(state.shieldUntil)) },
    paths: {
      main: state.paths.main, side: state.paths.side,
      canMain: keep.level >= PATH.mainKeep, canSide: keep.level >= PATH.sideKeep,
      changeSecondsLeft: state.paths.changedTick == null ? 0 : Math.max(0, secs(state.paths.changedTick + PATH.changeDays * 24 * TICKS_PER_HOUR)),
      list: Object.entries(PATH.list).map(([key, d]) => ({
        key, name: d.name, text: d.text, heart: d.heart, heartName: BUILDINGS[d.heart].name, workshop: d.workshop, good: d.good,
        slot: state.paths.main === key ? 'main' : state.paths.side === key ? 'side' : null,
        heartBuilt: built(state, d.heart).length > 0,
        effectPct: { main: Math.round(pathEffect(key, 'main') * 100), side: Math.round(pathEffect(key, 'side') * 100), now: Math.round(pathPower(state, key) * 100) },
      })),
    },
    shamed: state.shameUntil > state.tick,
    doctrine: {
      now: { key: doctrineNow.key, name: doctrineNow.name, side: doctrineNow.side, secondsLeft: secs(doctrineEnds) },
      next: doctrineNext ? { key: doctrineNext.key, name: doctrineNext.name, side: doctrineNext.side } : null,
    },
    drafts: state.drafts.map((d, i) => (d ? { slot: i, name: d.name, count: d.structures.length, code: encodeDraft(d.structures) } : null)),
    keep: { level: keep.level, maxLevel: KEEP_MAX_LEVEL, plannedHours: keepHours(keep.level) },
    storage,
    storageCap: units(storageCap(state)),
    protected: units(protectedAmount(state)),
    perHour: hourly(state),
    resourceNames: RESOURCE_NAMES,
    people: {
      residents: residents(state),
      idle,
      houses: state.buildings.filter((b) => b.type === 'house').length,
      housesMax: HOUSES_PER_KEEP_LEVEL * keep.level,
      hungry: state.hungry.residents,
    },
    buildings,
    buildable,
    builders: state.builders,
    queue: state.queue.map((q) => {
      const b = state.buildings.find((x) => x.id === q.buildingId);
      return {
        id: q.id,
        buildingId: q.buildingId,
        name: BUILDINGS[b.type].name,
        toLevel: q.toLevel,
        started: q.endTick !== null,
        secondsLeft: secs(q.endTick),
        totalSeconds: Math.round(Math.max(1, ticks(q.minutes)) * secondsPerTick),
      };
    }),
    queueMax: queueLimit(state),
    army: {
      soldiers: soldiers(state),
      byType: { ...state.army },
      power: armyPower(state),
      hungry: state.hungry.army,
      training: state.training.length,
      trainSecondsLeft: secs(state.training[0]?.endTick),
      trainMax: TRAIN_QUEUE_PER_BARRACKS * built(state, 'barracks').length,
      away: { ...state.away },
      marchesMax: marchesMax(state),
      wounded: totalWounded(state),
      woundedByType: { ...state.wounded },
      hospitalPlaces: hospitalPlaces(state),
      units: UNIT_TYPES.map((t) => {
        const u = UNITS[t];
        let blockedBy = null;
        if (u.needs && keepLevel(state) < u.needs.keep) blockedBy = `нужен замок ${u.needs.keep}-го уровня`;
        else if (u.needs && !built(state, 'barracks').some((b) => b.level >= u.needs.barracks)) blockedBy = `нужны казармы ${u.needs.barracks}-го уровня`;
        return { type: t, name: u.name, power: u.power, cost: u.cost, minutes: realMinutes(u.minutes), breadPerHour: u.breadPerHour, blockedBy };
      }),
    },
    raid: {
      number: state.siege.n + 1,
      attackers: siegeSize(state),
      army: siegeArmy(state.threat, doctrineNow),
      side: doctrineNow.side,
      layoutFrozen: !!state.siege.layout,
      power: siegePower(state),
      threat: state.threat,
      threatCap: threatCap(state),
      warned: state.siege.warned,
      secondsLeft: secs(state.siege.nextTick),
    },
    battles: state.battles.slice().reverse().map((b) => ({
      id: b.id,
      n: b.n + 1,
      kind: b.kind || 'siege',
      by: b.by || null,
      target: b.target || null,
      secondsAgo: Math.round((state.tick - b.tick) * secondsPerTick),
      result: b.record.result,
      resultName: RESULT_NAMES[b.record.result],
      side: b.record.input.side,
      attackers: count(b.record.input.attackers),
      defenders: count(b.record.input.defenders),
      survivors: { attackers: count(b.record.survivors.attackers), defenders: count(b.record.survivors.defenders) },
      breached: b.record.breached,
      loot: b.loot,
      reach: b.reach,
      doctrine: b.doctrine,
      reward: b.reward,
      wounded: b.wounded,
      threat: b.threat,
      fingerprint: b.record.fingerprint,
    })),
    log: state.log.slice(-15).reverse().map((e) => ({ ...e, secondsAgo: Math.round((state.tick - e.tick) * secondsPerTick) })),
  };
}

/** Перепроверка: пересчитать сохранённый бой заново и сравнить отпечатки. */
export function recheckBattle(state, battleId) {
  const b = state.battles.find((x) => x.id === battleId);
  if (!b) return null;
  const again = simulateBattle(b.record.input);
  return { stored: b.record.fingerprint, recomputed: again.fingerprint, same: again.fingerprint === b.record.fingerprint };
}

/** Повтор боя: тот же бой, пересчитанный заново, с расстановкой и действиями по шагам. */
export function battleReplay(state, battleId) {
  const b = state.battles.find((x) => x.id === battleId);
  if (!b) return null;
  const again = simulateBattle(b.record.input, { replay: true });
  return { id: b.id, result: again.result, fingerprint: again.fingerprint, land: b.record.input.land, ...again.replay };
}
