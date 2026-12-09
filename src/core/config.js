import { UNITS } from './units.js';

// Числа основы. Источник — описания баланса игры-примера (19.11.2026):
// «краткий обзор» и «Баланс: анализ и модель». Кода примера нет, поэтому
// опорные числа восстановлены обратным счётом и сверены с таблицами описаний.
//
// Пометки у чисел:
//   [пример]        — число прямо из описаний примера;
//   [выведено]      — считается из других чисел так же, как в примере;
//   [задано заново] — в описаниях его нет, задано здесь и подлежит сверке ботом.

// ---------- время ----------

// Шаг расчёта — 10 игровых секунд [пример]; дольше недели не досчитывается [пример].
export const TICK_SECONDS = 10;
export const TICKS_PER_HOUR = 3600 / TICK_SECONDS;
export const MAX_CATCH_UP_TICKS = 7 * 24 * TICKS_PER_HOUR;

// Ресурсы хранятся в тысячных долях, чтобы считать только целыми числами.
export const MILLI = 1000;

// ---------- ресурсы ----------

export const RESOURCES = ['gold', 'wood', 'stone', 'grain', 'flour', 'bread', 'silver'];
export const RESOURCE_NAMES = {
  gold: 'Золото',
  wood: 'Дерево',
  stone: 'Камень',
  grain: 'Зерно',
  flour: 'Мука',
  bread: 'Хлеб',
  silver: 'Серебро',
};
// Серебро не лежит на складе и грабителям не достаётся [пример].
export const UNCAPPED = new Set(['silver']);

// ---------- жители и доход ----------

export const TAX_PER_RESIDENT_HOUR = 3;        // [выведено] золото с каждого жителя в час
export const BREAD_PER_RESIDENT_HOUR = 3.6;    // [выведено] столько ест житель
export const RESIDENTS_PER_KEEP_LEVEL = 8;     // [пример]
export const RESIDENTS_PER_HOUSE = 6;          // [пример]
export const HOUSES_PER_KEEP_LEVEL = 3;        // [пример]

// Эталонный замок: какая доля жителей чем занята [пример].
// При этих долях четыре потока (золото, дерево, камень, хлеб) приносят одинаковую ценность.
export const REFERENCE_SHARE = { wood: 0.3, stone: 0.4, bread: 0.15 };

// ---------- темп ----------

export const PACE = {
  hours: 2,        // [пример] часов на первом уровне замка
  growth: 2.5,     // [пример] во сколько раз дольше каждый следующий
  keepShare: 0.5,  // [пример] доля дохода за срок уровня, уходящая на замок
  buildShare: 0.15, // [пример] стройка улучшения замка — 15% срока уровня
};
export const KEEP_MAX_LEVEL = 6; // [пример]
// Из чего платится улучшение замка, по ценности [выведено]: 3/8 деревом, 3/8 камнем, 1/4 золотом.
export const KEEP_COST_SPLIT = { wood: 3 / 8, stone: 3 / 8, gold: 1 / 4 };

// ---------- здания ----------
// size — сторона в клетках; workers — рабочих мест на 1-м уровне;
// perWorkerHour — выработка на работника в час; feeds — здание кормит замок
// (туда жители идут в первую очередь [пример]).
// cost и minutes — цена и время постройки 1-го уровня [задано заново].
// needsKeep — с какого уровня замка открывается [пример].
export const BUILDINGS = {
  keep: {
    name: 'Главный замок', size: 4, unique: true, maxLevel: KEEP_MAX_LEVEL,
  },
  house: {
    name: 'Дом', size: 2, cost: { wood: 40, gold: 10 }, minutes: 1, upgradable: false,
  },
  lumber: {
    name: 'Лесопилка', size: 2, cost: { wood: 30, gold: 10 }, minutes: 2,
    workers: 4, produces: 'wood', perWorkerHour: 60, // выработка [выведено]
  },
  quarry: {
    name: 'Каменоломня', size: 2, cost: { wood: 60, gold: 10 }, minutes: 2,
    workers: 4, produces: 'stone', perWorkerHour: 21, // [выведено]
  },
  farm: {
    name: 'Ферма', size: 2, cost: { wood: 40 }, minutes: 2,
    workers: 2, produces: 'grain', perWorkerHour: 120, feeds: true, // цепочка даёт 40 хлеба на работника [выведено]
  },
  mill: {
    name: 'Мельница', size: 2, cost: { wood: 60, stone: 20 }, minutes: 3,
    workers: 2, produces: 'flour', from: 'grain', perWorkerHour: 120, feeds: true,
  },
  bakery: {
    name: 'Пекарня', size: 2, cost: { wood: 60, stone: 30 }, minutes: 3,
    workers: 2, produces: 'bread', from: 'flour', perWorkerHour: 120, feeds: true,
  },
  warehouse: {
    name: 'Склад', size: 2, cost: { wood: 80, stone: 40 }, minutes: 3,
  },
  barracks: {
    name: 'Казармы', size: 2, cost: { wood: 100, stone: 60, gold: 20 }, minutes: 4,
  },
  academy: {
    name: 'Академия', size: 2, cost: { wood: 200, stone: 200, gold: 60 }, minutes: 8, needsKeep: 2,
  },
  tower: {
    name: 'Башня', size: 2, cost: { wood: 40, stone: 160 }, minutes: 5, needsKeep: 2,
  },
  hospital: {
    name: 'Лазарет', size: 2, cost: { wood: 160, stone: 100, gold: 40 }, minutes: 6, needsKeep: 2,
  },
  tavern: {
    name: 'Таверна', size: 2, cost: { wood: 300, stone: 150, gold: 100 }, minutes: 8, needsKeep: 3, upgradable: false,
  },
  silvermine: {
    name: 'Серебряный рудник', size: 2, cost: { wood: 300, stone: 300, gold: 100 }, minutes: 10, needsKeep: 3,
    workers: 2, produces: 'silver', perWorkerHour: 5.5, // 11 серебра в час с рудника [пример]
  },
  wall: {
    name: 'Стена', size: 1, cost: { stone: 2 }, minutes: 0, upgradable: false, // клетка стены 2 камня [пример]
  },
  gate: {
    name: 'Ворота', size: 1, cost: { wood: 20, stone: 10 }, minutes: 0, upgradable: false,
  },
};

// Здания улучшаются не выше уровня замка, +10% к главному свойству за уровень [пример].
export const BUILDING_LEVEL_BONUS = 0.1;
// Улучшение здания до уровня N: исходная цена × шкала этапа N × 0,25 [пример];
// первое улучшение длится как стройка, каждое следующее вдвое дольше [пример].
export const BUILDING_COST_SHARE = 0.25;
export const BUILDING_TIME_GROWTH = 2;

// Замок улучшается, только когда опорные здания доросли до его уровня [пример].
// Ключ — уровень замка, с которого правило действует.
export const KEEP_NEEDS = { warehouse: 1, barracks: 1, academy: 2, hospital: 4, tower: 5 };

// ---------- склад ----------
// Складская мера — сколько самого объёмного ресурса нужно на следующее улучшение замка.
// Без складов помещается половина меры, каждый склад добавляет 30% [пример].
export const STORAGE = {
  baseShare: 0.5,
  perWarehouse: 0.3,
  protectedPerWarehouse: 0.1, // [задано заново] доля меры, укрытая от грабежа, за каждый склад
};

// ---------- строители ----------
export const BUILDERS = { start: 1, max: 4, queuePerBuilder: 2 }; // [пример]

// ---------- поле ----------
export const FIELD = { size: 88, landStart: 44 }; // [пример]

// ---------- войско ----------
// Роды войск и их числа — в units.js.
export { UNITS };
export const TRAIN_QUEUE_PER_BARRACKS = 10; // [пример]
export const HOSPITAL = {
  woundedShare: 0.6,         // [пример] доля павших, попадающих в лазарет
  placesPerLevel: 10,        // [задано заново]
  healPerLevelHour: 6,       // [задано заново] сколько раненых сами встают за час
  instantShare: 0.4,         // [пример] мгновенное лечение — 40% ценности раненых, хлебом
};

// ---------- осады ----------
export const SIEGE = {
  firstAfterHours: 2,   // [пример]
  everyHours: 4,        // [пример]
  warnMinutes: 30,      // [задано заново] предупреждение заранее
  threatPerKeep: 4,     // [пример] потолок угрозы на уровень замка
  powerPerThreat: 43,   // [выведено] сила врага на единицу угрозы (из «около 670 на потолке 6-го уровня»)
  // Состав осады по угрозе [задано заново]: доли мощи по родам войск; рыцари с 3-й угрозы, тараны с 4-й.
  mix: { spearman: 0.5, archer: 0.3, knight: 0.2 },
  knightsFromThreat: 3,
  ramEveryThreat: 4,
  armyShare: 0.65,      // [пример] гарнизон не слабее этой доли силы врага, чтобы угроза росла
  rewardShare: 0.15,    // [пример] награда — доля ценности разбитого войска
  sackLoss: 0.3,        // [пример] доля незащищённого, теряемая при падении замка
};
// Цена единицы мощи воина в золоте ценности [пример].
export const PRICE_PER_POWER = 1.6;

// ---------- старт ----------
export const START = {
  storage: { gold: 120, wood: 340, stone: 150, grain: 0, flour: 0, bread: 250, silver: 0 }, // хлеб 250 [пример], прочее [задано заново]
  army: { spearman: 0, archer: 0, knight: 0, ram: 0 },
  threat: 1,
};

// Сколько записей держать.
export const LOG_KEEP = 50;
export const BATTLES_KEEP = 10;

// ================= выведенные величины =================

/** Ценность ресурсов в золоте, выведенная из труда на добычу [выведено]. */
export function resourceValues() {
  const g = TAX_PER_RESIDENT_HOUR;
  const wood = g / (REFERENCE_SHARE.wood * BUILDINGS.lumber.perWorkerHour);
  const stone = g / (REFERENCE_SHARE.stone * BUILDINGS.quarry.perWorkerHour);
  // Цепочка хлеба: три работника на 120 хлеба, то есть 40 хлеба на работника.
  const breadPerWorker = BUILDINGS.bakery.perWorkerHour / 3;
  const bread = g / (REFERENCE_SHARE.bread * breadPerWorker);
  return { gold: 1, wood, stone, grain: bread / 3, flour: (bread * 2) / 3, bread, silver: 0 };
}
export const VALUE = resourceValues();

/** Доход эталонного замка в золоте ценности на жителя в час: четыре равных потока. */
export const INCOME_PER_RESIDENT_HOUR = 4 * TAX_PER_RESIDENT_HOUR;

export function keepHours(level) {
  return PACE.hours * PACE.growth ** (level - 1);
}

export function maxResidents(keepLevel) {
  return keepLevel * (RESIDENTS_PER_KEEP_LEVEL + RESIDENTS_PER_HOUSE * HOUSES_PER_KEEP_LEVEL);
}

/** Шкала этапа: во сколько раз цена этапа N больше цены этапа 1 (1, 5, 19, 63, 195, 586). */
export function stageScale(level) {
  return level * PACE.growth ** (level - 1);
}

/** Цена улучшения замка с уровня level на level + 1 [выведено]. */
export function keepUpgradeCost(level) {
  const value = PACE.keepShare * maxResidents(level) * INCOME_PER_RESIDENT_HOUR * keepHours(level);
  const out = {};
  for (const [r, share] of Object.entries(KEEP_COST_SPLIT)) out[r] = Math.round((value * share) / VALUE[r]);
  return out;
}

export function keepUpgradeMinutes(level) {
  return Math.round(keepHours(level) * PACE.buildShare * 60);
}

/** Цена улучшения здания до уровня toLevel (для toLevel = 1 — цена постройки). */
export function buildingCost(type, toLevel) {
  if (type === 'keep') return keepUpgradeCost(toLevel - 1);
  const base = BUILDINGS[type].cost;
  if (toLevel === 1) return { ...base };
  const k = stageScale(toLevel) * BUILDING_COST_SHARE;
  const out = {};
  for (const [r, n] of Object.entries(base)) out[r] = Math.round(n * k);
  return out;
}

export function buildingMinutes(type, toLevel) {
  if (type === 'keep') return keepUpgradeMinutes(toLevel - 1);
  const m = BUILDINGS[type].minutes;
  return toLevel <= 2 ? m : m * BUILDING_TIME_GROWTH ** (toLevel - 2);
}

/** Складская мера для уровня замка: самая большая статья следующего улучшения. */
export function storageMeasure(keepLevel) {
  return Math.max(...Object.values(keepUpgradeCost(keepLevel)));
}

/** Множитель здания от уровня: +10% за уровень. */
export function levelFactor(level) {
  return 1 + BUILDING_LEVEL_BONUS * (level - 1);
}

export function unitValue(type) {
  return UNITS[type].power * PRICE_PER_POWER;
}
