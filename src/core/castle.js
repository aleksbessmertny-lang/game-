// Правила одного замка. Этот код считает игру; сервер вызывает его,
// а пульт и клиент на ПК только показывают то, что он посчитал.
// Здесь нет ни времени компьютера, ни случайности со стороны: всё зависит
// только от номера шага и приказов, поэтому расчёт повторяем.
import {
  TICK_SECONDS, MILLI, RESOURCES, RESOURCE_NAMES, START, GRID, SURROUNDINGS_PER_HOUR,
  BUILDINGS, WAREHOUSE_PER_LEVEL, BUILD_QUEUE_MAX, ARMY, RAIDS, LOG_KEEP, BATTLES_KEEP,
  upgradeCost, upgradeMinutes,
} from './config.js';
import { simulateBattle, RESULT_NAMES } from './battle.js';
import { hashString } from './rng.js';

const perTick = (perHour) => Math.floor((perHour * MILLI) / 60);

export function newCastle(id, name) {
  const state = {
    id,
    name,
    tick: 0,
    seq: 0,
    storage: {},
    buildings: [],
    soldiers: START.soldiers,
    trainProgress: 0,
    hungry: false,
    queue: [],
    raid: { n: 0, nextTick: RAIDS.firstAtMinute, warned: false },
    battles: [],
    log: [],
  };
  for (const r of RESOURCES) state.storage[r] = (START.storage[r] || 0) * MILLI;
  for (const b of START.buildings) addBuilding(state, b.type, 1, b.x, b.y);
  addBuilding(state, 'wall', 1, null, null);
  addBuilding(state, 'gate', 1, null, null);
  return state;
}

function nextId(state, prefix) {
  state.seq += 1;
  return `${prefix}${state.seq}`;
}

function addBuilding(state, type, level, x, y) {
  const b = { id: nextId(state, 'b'), type, level, x, y, buffer: 0 };
  state.buildings.push(b);
  return b;
}

function levelsOf(state, type) {
  return state.buildings.filter((b) => b.type === type).reduce((s, b) => s + b.level, 0);
}

export function storageCap(state) {
  return levelsOf(state, 'warehouse') * WAREHOUSE_PER_LEVEL * MILLI;
}

export function armyCap(state) {
  return ARMY.baseCap + ARMY.capPerHouseLevel * levelsOf(state, 'house');
}

function bufferCap(b) {
  const def = BUILDINGS[b.type];
  const rate = def.produces?.perHour ?? def.converts?.perHour ?? 0;
  return rate * b.level * (def.bufferHours || 0) * MILLI;
}

function addToStorage(state, res, amount) {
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
    stepArmy(state);
    stepRaid(state, events);
  }
  return events;
}

function stepBuild(state, events) {
  const head = state.queue[0];
  if (!head || state.tick < head.endTick) return;
  const b = state.buildings.find((x) => x.id === head.buildingId);
  b.level = head.toLevel;
  state.queue.shift();
  log(state, events, 'build_done', `${BUILDINGS[b.type].name}: готов ${b.level}-й уровень`, { buildingId: b.id });
  if (state.queue[0]) state.queue[0].endTick = state.tick + state.queue[0].minutes;
}

function stepEconomy(state) {
  for (const [r, perHour] of Object.entries(SURROUNDINGS_PER_HOUR)) addToStorage(state, r, perTick(perHour));
  for (const b of state.buildings) {
    if (b.level === 0) continue;
    const def = BUILDINGS[b.type];
    const cap = bufferCap(b);
    if (def.produces) {
      b.buffer = Math.min(cap, b.buffer + perTick(def.produces.perHour) * b.level);
    } else if (def.converts) {
      const take = Math.min(perTick(def.converts.perHour) * b.level, state.storage[def.converts.from], cap - b.buffer);
      if (take > 0) {
        state.storage[def.converts.from] -= take;
        b.buffer += take;
      }
    }
  }
}

function stepArmy(state) {
  const need = Math.floor((state.soldiers * ARMY.breadPerSoldierHour * MILLI) / 60);
  if (state.storage.bread >= need) {
    state.storage.bread -= need;
    state.hungry = false;
  } else {
    state.storage.bread = 0;
    state.hungry = state.soldiers > 0;
  }
  const barracks = levelsOf(state, 'barracks');
  if (barracks === 0 || state.hungry || state.soldiers >= armyCap(state)) return;
  state.trainProgress = Math.min(ARMY.trainMinutes, state.trainProgress + barracks);
  if (state.trainProgress >= ARMY.trainMinutes && canPay(state, ARMY.trainCost)) {
    pay(state, ARMY.trainCost);
    state.soldiers += 1;
    state.trainProgress = 0;
  }
}

function stepRaid(state, events) {
  const raid = state.raid;
  if (!raid.warned && state.tick >= raid.nextTick - RAIDS.warnMinutes) {
    raid.warned = true;
    log(state, events, 'raid_warning', 'К замку идёт набег', { raidTick: raid.nextTick, attackers: raidSize(raid.n) });
  }
  if (state.tick >= raid.nextTick) {
    runRaid(state, events);
    raid.n += 1;
    raid.nextTick = state.tick + RAIDS.everyMinutes;
    raid.warned = false;
  }
}

function raidSize(n) {
  return RAIDS.baseAttackers + RAIDS.attackersPerRaid * n;
}

function runRaid(state, events) {
  const n = state.raid.n;
  const record = simulateBattle({
    seed: hashString(`${state.id}:${n}`),
    attackers: raidSize(n),
    defenders: state.soldiers,
    wallLevel: levelsOf(state, 'wall'),
    gateLevel: levelsOf(state, 'gate'),
    hungry: state.hungry,
  });
  state.soldiers = record.survivors.defenders;
  const loot = {};
  if (record.result === 'sacked') {
    for (const r of RESOURCES) {
      const lost = Math.floor((state.storage[r] * RAIDS.lootPercent) / 100);
      state.storage[r] -= lost;
      if (lost > 0) loot[r] = Math.floor(lost / MILLI);
    }
  }
  const battle = { id: `${state.id}-${n}`, n, tick: state.tick, loot, record };
  state.battles.push(battle);
  if (state.battles.length > BATTLES_KEEP) state.battles.splice(0, state.battles.length - BATTLES_KEEP);
  log(state, events, 'battle', `Набег: ${RESULT_NAMES[record.result].toLowerCase()}`, { battleId: battle.id, result: record.result });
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

const ORDERS = {
  // Собрать: всё, что накопили постройки, — на склад.
  collect(state, _order, events) {
    const got = {};
    for (const b of state.buildings) {
      const def = BUILDINGS[b.type];
      const res = def.produces?.res ?? def.converts?.to;
      if (!res || b.buffer === 0) continue;
      const put = addToStorage(state, res, b.buffer);
      b.buffer -= put;
      got[res] = (got[res] || 0) + put;
    }
    const parts = Object.entries(got)
      .filter(([, n]) => n >= MILLI)
      .map(([r, n]) => `${RESOURCE_NAMES[r].toLowerCase()} ${Math.floor(n / MILLI)}`);
    if (parts.length === 0) return 'Собирать пока нечего или склад полон';
    log(state, events, 'collected', `Собрано: ${parts.join(', ')}`);
    return null;
  },

  // Поставить улучшение постройки в очередь.
  upgrade(state, order, events) {
    const b = state.buildings.find((x) => x.id === order.buildingId);
    if (!b) return 'Нет такой постройки';
    const def = BUILDINGS[b.type];
    const queued = state.queue.filter((q) => q.buildingId === b.id).length;
    const from = b.level + queued;
    if (from >= def.maxLevel) return `${def.name}: это уже наибольший уровень`;
    return enqueue(state, b, from, events);
  },

  // Заложить новую постройку на пустой клетке (для клиента на ПК).
  build(state, order, events) {
    const def = BUILDINGS[order.buildingType];
    if (!def || def.fixed) return 'Такую постройку заложить нельзя';
    const { x, y } = order;
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= GRID.width || y >= GRID.height) {
      return 'Клетка вне поля';
    }
    if (state.buildings.some((b) => b.x === x && b.y === y)) return 'Клетка занята';
    if (state.queue.length >= BUILD_QUEUE_MAX) return 'Очередь стройки полна';
    const cost = upgradeCost(order.buildingType, 0);
    if (!canPay(state, cost)) return 'Не хватает ресурсов';
    const b = addBuilding(state, order.buildingType, 0, x, y);
    return enqueue(state, b, 0, events);
  },

  // Отменить стройку из очереди; ресурсы возвращаются.
  cancel(state, order, events) {
    const i = state.queue.findIndex((q) => q.id === order.queueId);
    if (i < 0) return 'Нет такой стройки в очереди';
    const q = state.queue[i];
    // Отменять можно только последнюю стройку этой постройки, иначе уровни перепутаются.
    const later = state.queue.slice(i + 1).some((x) => x.buildingId === q.buildingId);
    if (later) return 'Сначала отмените более поздние улучшения этой постройки';
    state.queue.splice(i, 1);
    pay(state, q.cost, -1);
    const b = state.buildings.find((x) => x.id === q.buildingId);
    if (b.level === 0 && !state.queue.some((x) => x.buildingId === b.id)) {
      state.buildings.splice(state.buildings.indexOf(b), 1);
    }
    if (i === 0 && state.queue[0]) state.queue[0].endTick = state.tick + state.queue[0].minutes;
    log(state, events, 'build_cancelled', `${BUILDINGS[b.type].name}: стройка отменена, ресурсы возвращены`);
    return null;
  },

  // Пробный набег: для проверки среза враг приходит через полчаса игрового времени.
  call_raid(state, _order, events) {
    const raid = state.raid;
    if (raid.nextTick - state.tick <= RAIDS.warnMinutes) return 'Набег и так уже близко';
    raid.nextTick = state.tick + RAIDS.warnMinutes;
    raid.warned = true;
    log(state, events, 'raid_warning', 'К замку идёт набег', { raidTick: raid.nextTick, attackers: raidSize(raid.n) });
    return null;
  },
};

function enqueue(state, b, fromLevel, events) {
  if (state.queue.length >= BUILD_QUEUE_MAX) return 'Очередь стройки полна';
  const cost = upgradeCost(b.type, fromLevel);
  if (!canPay(state, cost)) return 'Не хватает ресурсов';
  pay(state, cost);
  const minutes = upgradeMinutes(b.type, fromLevel);
  const q = { id: nextId(state, 'q'), buildingId: b.id, toLevel: fromLevel + 1, cost, minutes, endTick: null };
  state.queue.push(q);
  if (state.queue.length === 1) q.endTick = state.tick + minutes;
  log(state, events, 'build_queued', `${BUILDINGS[b.type].name}: в очереди ${q.toLevel}-й уровень`);
  return null;
}

// ---------- что видят пульт и клиент ----------

/**
 * Готовый к показу вид замка. secondsPerTick переводит игровые шаги в секунды
 * настоящего времени, чтобы пульт мог показывать обратный отсчёт.
 */
export function castleView(state, secondsPerTick = TICK_SECONDS) {
  const units = (m) => Math.floor(m / MILLI);
  const secs = (tick) => (tick == null ? null : Math.max(0, Math.round((tick - state.tick) * secondsPerTick)));
  const storage = {};
  for (const r of RESOURCES) storage[r] = units(state.storage[r]);
  const buildings = state.buildings.map((b) => {
    const def = BUILDINGS[b.type];
    const queued = state.queue.filter((q) => q.buildingId === b.id).length;
    const nextFrom = b.level + queued;
    const canUpgrade = nextFrom < def.maxLevel;
    return {
      id: b.id,
      type: b.type,
      name: def.name,
      level: b.level,
      maxLevel: def.maxLevel,
      x: b.x,
      y: b.y,
      fixed: !!def.fixed,
      ready: def.produces || def.converts
        ? { res: def.produces?.res ?? def.converts.to, amount: units(b.buffer), cap: units(bufferCap(b)) }
        : null,
      nextUpgrade: canUpgrade
        ? { toLevel: nextFrom + 1, cost: upgradeCost(b.type, nextFrom), minutes: upgradeMinutes(b.type, nextFrom) }
        : null,
    };
  });
  return {
    id: state.id,
    name: state.name,
    tick: state.tick,
    secondsPerTick,
    grid: GRID,
    storage,
    storageCap: units(storageCap(state)),
    resourceNames: RESOURCE_NAMES,
    buildings,
    queue: state.queue.map((q) => {
      const b = state.buildings.find((x) => x.id === q.buildingId);
      return {
        id: q.id,
        buildingId: q.buildingId,
        name: BUILDINGS[b.type].name,
        toLevel: q.toLevel,
        secondsLeft: secs(q.endTick),
        totalSeconds: Math.round(q.minutes * secondsPerTick),
      };
    }),
    queueMax: BUILD_QUEUE_MAX,
    army: { soldiers: state.soldiers, cap: armyCap(state), hungry: state.hungry },
    raid: {
      number: state.raid.n + 1,
      attackers: raidSize(state.raid.n),
      warned: state.raid.warned,
      secondsLeft: secs(state.raid.nextTick),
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
