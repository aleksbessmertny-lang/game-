// Правила одного замка: хозяйство, стройка, войско, осады.
// Этот код считает игру; сервер вызывает его, а пульт и клиент на ПК только
// показывают то, что он посчитал. Всё зависит только от номера шага и приказов,
// а считается целыми числами, поэтому расчёт повторяем на любом компьютере.
import {
  TICK_SECONDS, TICKS_PER_HOUR, MILLI, RESOURCES, RESOURCE_NAMES, UNCAPPED, BUILDINGS, FIELD,
  TAX_PER_RESIDENT_HOUR, BREAD_PER_RESIDENT_HOUR, RESIDENTS_PER_KEEP_LEVEL, RESIDENTS_PER_HOUSE,
  HOUSES_PER_KEEP_LEVEL, KEEP_MAX_LEVEL, KEEP_NEEDS, STORAGE, BUILDERS, UNITS, TRAIN_QUEUE_PER_BARRACKS,
  HOSPITAL, SIEGE, START, LOG_KEEP, BATTLES_KEEP, VALUE,
  buildingCost, buildingMinutes, storageMeasure, levelFactor, unitValue, keepHours,
} from './config.js';
import { simulateBattle, RESULT_NAMES } from './battle.js';
import { hashString } from './rng.js';

// Меняется, когда устройство замка меняется так, что старые сохранения не годятся.
export const CASTLE_VERSION = 2;

const BUFFER_HOURS = 4; // [задано заново] сколько часов выработки здание держит у себя до сбора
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
    army: { spearman: START.soldiers },
    training: [],
    wounded: 0,
    hungry: { residents: false, army: false },
    acc: { tax: 0, eatRes: 0, eatArmy: 0, heal: 0, healStock: 0 },
    threat: START.threat,
    siege: { n: 0, nextTick: SIEGE.firstAfterHours * TICKS_PER_HOUR, warned: false },
    battles: [],
    log: [],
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
  return b;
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

export function soldiers(state) {
  return state.army.spearman;
}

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
  const army = Object.entries(state.army).reduce((s, [t, n]) => s + UNITS[t].breadPerHour * n, 0);
  return residents(state) * BREAD_PER_RESIDENT_HOUR + army;
}

/** Выработка здания в тысячных долях в час при данном числе работников. */
function outputMilliPerHour(b, workers) {
  const def = BUILDINGS[b.type];
  return Math.round(def.perWorkerHour * workers * levelFactor(b.level) * MILLI);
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
  holder[key] += perHourMilli;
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
  const { jobs } = assignWorkers(state);
  for (const b of state.buildings) {
    const def = BUILDINGS[b.type];
    if (!def.produces || b.level === 0) continue;
    const made = drip(b, 'acc', outputMilliPerHour(b, jobs.get(b.id) || 0));
    if (made === 0) continue;
    const room = bufferCap(b) - b.buffer;
    let amount = Math.min(made, Math.max(0, room));
    if (def.from) amount = Math.min(amount, state.storage[def.from]);
    if (amount <= 0) continue;
    if (def.from) state.storage[def.from] -= amount;
    b.buffer += amount;
  }

  // Еда: сначала жители, потом войско [пример].
  const resNeed = drip(state.acc, 'eatRes', Math.round(residents(state) * BREAD_PER_RESIDENT_HOUR * MILLI));
  const armyRate = Object.entries(state.army).reduce((s, [t, n]) => s + UNITS[t].breadPerHour * n, 0);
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
    if (state.training.length === 0) log(state, events, 'train_done', `Наём закончен: ${UNITS[head.unit].name.toLowerCase()}ов ${soldiers(state)}`);
    if (state.training[0]) state.training[0].endTick = state.tick + trainTicks(state, state.training[0].unit);
  }
  if (state.wounded > 0) {
    state.acc.healStock += drip(state.acc, 'heal', Math.round(HOSPITAL.healPerLevelHour * sumFactor(built(state, 'hospital')) * MILLI));
    const healed = Math.min(state.wounded, Math.floor(state.acc.healStock / MILLI));
    if (healed > 0) {
      state.acc.healStock -= healed * MILLI;
      state.wounded -= healed;
      state.army.spearman += healed;
    }
  }
}

function trainTicks(state, unit) {
  const speed = Math.max(1, sumFactor(built(state, 'barracks')));
  return Math.max(1, Math.round(ticks(UNITS[unit].minutes) / speed));
}

function stepSiege(state, events) {
  const s = state.siege;
  if (!s.warned && state.tick >= s.nextTick - ticks(SIEGE.warnMinutes)) {
    s.warned = true;
    log(state, events, 'raid_warning', 'К замку идёт осада', { raidTick: s.nextTick, attackers: siegeSize(state), threat: state.threat });
  }
  if (state.tick >= s.nextTick) {
    runSiege(state, events);
    s.n += 1;
    s.nextTick = state.tick + SIEGE.everyHours * TICKS_PER_HOUR;
    s.warned = false;
  }
}

export function siegePower(state) {
  return state.threat * SIEGE.powerPerThreat;
}

function siegeSize(state) {
  return Math.max(1, Math.round(siegePower(state) / UNITS.spearman.power));
}

function runSiege(state, events) {
  const n = state.siege.n;
  const enemyPower = siegePower(state);
  const attackers = siegeSize(state);
  const garrisonPower = armyPower(state);
  const hasWall = state.buildings.some((b) => b.type === 'wall' && b.level > 0);
  const hasGate = state.buildings.some((b) => b.type === 'gate' && b.level > 0);
  const record = simulateBattle({
    seed: hashString(`${state.id}:${n}`),
    attackers,
    defenders: soldiers(state),
    wallLevel: hasWall ? 1 : 0,
    gateLevel: hasGate ? 1 : 0,
    hungry: state.hungry.army,
  });
  const fallen = soldiers(state) - record.survivors.defenders;
  const toHospital = Math.min(Math.floor(fallen * HOSPITAL.woundedShare), Math.max(0, hospitalPlaces(state) - state.wounded));
  state.army.spearman = record.survivors.defenders;
  state.wounded += toHospital;

  const loot = {};
  let reward = 0;
  const before = state.threat;
  if (record.result === 'sacked') {
    const prot = protectedAmount(state);
    for (const r of RESOURCES) {
      if (UNCAPPED.has(r)) continue;
      const lost = Math.floor((Math.max(0, state.storage[r] - prot) * SIEGE.sackLoss));
      state.storage[r] -= lost;
      if (lost >= MILLI) loot[r] = units(lost);
    }
    state.threat = Math.max(1, state.threat - 1);
  } else {
    const killed = attackers - record.survivors.attackers;
    reward = Math.floor(killed * unitValue('spearman') * SIEGE.rewardShare);
    addToStorage(state, 'gold', reward * MILLI);
    // Угрозу растит только войско: враг не дошёл, а гарнизон не слабее 65% его силы [пример].
    if (record.result === 'repelled' && garrisonPower >= SIEGE.armyShare * enemyPower) {
      state.threat = Math.min(threatCap(state), state.threat + 1);
    }
  }
  const battle = { id: `${state.id}-${n}`, n, tick: state.tick, loot, reward, wounded: toHospital, threat: { before, after: state.threat }, record };
  state.battles.push(battle);
  if (state.battles.length > BATTLES_KEEP) state.battles.splice(0, state.battles.length - BATTLES_KEEP);
  log(state, events, 'battle', `Осада: ${RESULT_NAMES[record.result].toLowerCase()}`, { battleId: battle.id, result: record.result });
}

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
function placeBlock(state, type, x, y) {
  const def = BUILDINGS[type];
  if (!def || def.unique) return 'Такое здание поставить нельзя';
  if ((def.needsKeep || 1) > keepLevel(state)) return `${def.name} открывается на ${def.needsKeep}-м уровне замка`;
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
    const cost = buildingCost(type, 1);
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
    if (b.level === 0) state.buildings.splice(state.buildings.indexOf(b), 1);
    startWaiting(state);
    log(state, events, 'build_cancelled', `${BUILDINGS[b.type].name}: заказ отменён, ресурсы возвращены`);
    return null;
  },

  // Нанять воинов в казармах.
  train(state, order, events) {
    const unit = order.unit || 'spearman';
    const def = UNITS[unit];
    if (!def) return 'Нет такого рода войск';
    const barracks = built(state, 'barracks').length;
    if (barracks === 0) return 'Нужны казармы';
    const count = Math.max(1, Math.min(order.count | 0 || 1, TRAIN_QUEUE_PER_BARRACKS * barracks - state.training.length));
    if (state.training.length >= TRAIN_QUEUE_PER_BARRACKS * barracks) return 'Очередь найма полна';
    const total = {};
    for (const [r, n] of Object.entries(def.cost)) total[r] = n * count;
    if (!canPay(state, total)) return 'Не хватает ресурсов';
    pay(state, total);
    for (let i = 0; i < count; i++) state.training.push({ unit, endTick: null });
    if (state.training[0].endTick === null) state.training[0].endTick = state.tick + trainTicks(state, unit);
    log(state, events, 'train_queued', `Наём: ${def.name.toLowerCase()}ов ${count}`);
    return null;
  },

  // Вылечить раненых сразу, за хлеб [пример].
  heal(state, _order, events) {
    if (state.wounded === 0) return 'Раненых нет';
    const bread = Math.ceil((state.wounded * unitValue('spearman') * HOSPITAL.instantShare) / VALUE.bread);
    if (!canPay(state, { bread })) return `Нужно хлеба: ${bread}`;
    pay(state, { bread });
    state.army.spearman += state.wounded;
    log(state, events, 'healed', `Вылечено раненых: ${state.wounded}, хлеба ${bread}`);
    state.wounded = 0;
    return null;
  },

  // Пробная осада: для проверки враг приходит через полчаса игрового времени.
  call_raid(state, _order, events) {
    const s = state.siege;
    const warn = ticks(SIEGE.warnMinutes);
    if (s.nextTick - state.tick <= warn) return 'Осада и так уже близко';
    s.nextTick = state.tick + warn;
    s.warned = true;
    log(state, events, 'raid_warning', 'К замку идёт осада', { raidTick: s.nextTick, attackers: siegeSize(state), threat: state.threat });
    return null;
  },
};

function enqueue(state, b, toLevel, events) {
  if (state.queue.length >= queueLimit(state)) return 'Очередь стройки полна';
  const cost = buildingCost(b.type, toLevel);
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

// ---------- что видят пульт и клиент ----------

/** Доход и расход за час по каждому ресурсу при нынешней расстановке жителей. */
function hourly(state) {
  const { jobs } = assignWorkers(state);
  const net = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  net.gold += residents(state) * TAX_PER_RESIDENT_HOUR;
  for (const b of state.buildings) {
    const def = BUILDINGS[b.type];
    if (!def.produces || b.level === 0) continue;
    const out = outputMilliPerHour(b, jobs.get(b.id) || 0) / MILLI;
    net[def.produces] += out;
    if (def.from) net[def.from] -= out;
  }
  net.bread -= residents(state) * BREAD_PER_RESIDENT_HOUR;
  for (const [t, n] of Object.entries(state.army)) net.bread -= UNITS[t].breadPerHour * n;
  for (const r of RESOURCES) net[r] = Math.round(net[r] * 10) / 10;
  return net;
}

/** Готовый к показу вид замка. secondsPerTick переводит шаги в секунды настоящего времени. */
export function castleView(state, secondsPerTick = TICK_SECONDS) {
  const secs = (tick) => (tick == null ? null : Math.max(0, Math.round((tick - state.tick) * secondsPerTick)));
  const realMinutes = (m) => Math.round(((m * 60) / TICK_SECONDS) * secondsPerTick / 60 * 10) / 10;
  const { jobs, idle } = assignWorkers(state);
  const keep = keepOf(state);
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
      workers: def.workers ? { busy: jobs.get(b.id) || 0, places: def.workers } : null,
      ready: def.produces
        ? { res: def.produces, amount: units(b.buffer), cap: units(bufferCap(b)), perHour: outputMilliPerHour(b, jobs.get(b.id) || 0) / MILLI }
        : null,
      nextUpgrade: def.upgradable === false || toLevel > KEEP_MAX_LEVEL ? null : {
        toLevel,
        cost: buildingCost(b.type, toLevel),
        minutes: realMinutes(buildingMinutes(b.type, toLevel)),
        blockedBy: block,
      },
    };
  });

  const buildable = Object.entries(BUILDINGS)
    .filter(([, d]) => !d.unique)
    .map(([type, d]) => {
      let blockedBy = (d.needsKeep || 1) > keep.level ? `открывается на ${d.needsKeep}-м уровне замка` : null;
      if (!blockedBy && type === 'house' && state.buildings.filter((b) => b.type === 'house').length >= HOUSES_PER_KEEP_LEVEL * keep.level) {
        blockedBy = `домов не больше ${HOUSES_PER_KEEP_LEVEL} на уровень замка`;
      }
      return { type, name: d.name, size: d.size, cost: buildingCost(type, 1), minutes: realMinutes(d.minutes), blockedBy };
    });

  return {
    id: state.id,
    name: state.name,
    tick: state.tick,
    secondsPerTick,
    field: { size: FIELD.size, land: { from: LAND_FROM, to: LAND_TO } },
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
      power: armyPower(state),
      hungry: state.hungry.army,
      training: state.training.length,
      trainSecondsLeft: secs(state.training[0]?.endTick),
      trainMax: TRAIN_QUEUE_PER_BARRACKS * built(state, 'barracks').length,
      wounded: state.wounded,
      hospitalPlaces: hospitalPlaces(state),
      unit: { ...UNITS.spearman, type: 'spearman', minutes: realMinutes(UNITS.spearman.minutes) },
    },
    raid: {
      number: state.siege.n + 1,
      attackers: siegeSize(state),
      power: siegePower(state),
      threat: state.threat,
      threatCap: threatCap(state),
      warned: state.siege.warned,
      secondsLeft: secs(state.siege.nextTick),
    },
    battles: state.battles.slice().reverse().map((b) => ({
      id: b.id,
      n: b.n + 1,
      secondsAgo: Math.round((state.tick - b.tick) * secondsPerTick),
      result: b.record.result,
      resultName: RESULT_NAMES[b.record.result],
      attackers: b.record.input.attackers,
      defenders: b.record.input.defenders,
      survivors: b.record.survivors,
      loot: b.loot,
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
