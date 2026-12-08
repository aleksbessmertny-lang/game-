// Числа среза. Все они временные: код игры-примера не подключён, поэтому
// прежние замеры баланса сюда ещё не перенесены. Менять числа можно только здесь.

// Один шаг расчёта — одна игровая минута.
export const TICK_SECONDS = 60;

// Ресурсы хранятся в тысячных долях единицы, чтобы считать только целыми числами:
// так расчёт одинаков на сервере, в браузере и на любом компьютере.
export const MILLI = 1000;

export const RESOURCES = ['wood', 'stone', 'grain', 'flour', 'bread'];
export const RESOURCE_NAMES = {
  wood: 'Дерево',
  stone: 'Камень',
  grain: 'Зерно',
  flour: 'Мука',
  bread: 'Хлеб',
};

// С чего начинается замок.
export const START = {
  storage: { wood: 400, stone: 250, grain: 60, flour: 20, bread: 80 },
  soldiers: 10,
  buildings: [
    { type: 'farm', x: 0, y: 0 },
    { type: 'mill', x: 1, y: 0 },
    { type: 'bakery', x: 2, y: 0 },
    { type: 'warehouse', x: 0, y: 1 },
    { type: 'house', x: 1, y: 1 },
    { type: 'barracks', x: 2, y: 1 },
  ],
};

// Поле замка по клеткам.
export const GRID = { width: 6, height: 6 };

// Что окрестности приносят на склад сами, за игровой час.
export const SURROUNDINGS_PER_HOUR = { wood: 30, stone: 15 };

// Постройки. cost и minutes — цена и время улучшения с 1-го на 2-й уровень;
// каждый следующий уровень дороже в 8/5 раза и дольше в 3/2 раза.
export const BUILDINGS = {
  farm: {
    name: 'Ферма', maxLevel: 5, cost: { wood: 50, stone: 10 }, minutes: 12,
    produces: { res: 'grain', perHour: 60 }, bufferHours: 4,
  },
  mill: {
    name: 'Мельница', maxLevel: 5, cost: { wood: 70, stone: 30 }, minutes: 15,
    converts: { from: 'grain', to: 'flour', perHour: 40 }, bufferHours: 4,
  },
  bakery: {
    name: 'Пекарня', maxLevel: 5, cost: { wood: 70, stone: 40 }, minutes: 18,
    converts: { from: 'flour', to: 'bread', perHour: 40 }, bufferHours: 4,
  },
  warehouse: { name: 'Склад', maxLevel: 5, cost: { wood: 80, stone: 60 }, minutes: 20 },
  house: { name: 'Дом', maxLevel: 5, cost: { wood: 60, stone: 20 }, minutes: 15 },
  barracks: { name: 'Казарма', maxLevel: 5, cost: { wood: 90, stone: 60 }, minutes: 25 },
  wall: { name: 'Стена', maxLevel: 5, cost: { wood: 120, stone: 120 }, minutes: 30, fixed: true },
  gate: { name: 'Ворота', maxLevel: 5, cost: { wood: 100, stone: 80 }, minutes: 25, fixed: true },
};

// Склад: сколько каждого ресурса помещается на уровень.
export const WAREHOUSE_PER_LEVEL = 1000;

// Очередь стройки: одна стройка идёт, ещё две ждут.
export const BUILD_QUEUE_MAX = 3;

// Войско.
export const ARMY = {
  baseCap: 10,            // мест в замке без домов
  capPerHouseLevel: 10,   // мест за каждый уровень каждого дома
  trainCost: { bread: 8, wood: 4 },
  trainMinutes: 10,       // на казарме 1-го уровня; на N-м уровне в N раз быстрее
  breadPerSoldierHour: 1, // сколько хлеба воин съедает за час
};

// Набеги на замок. Замок игрока нельзя захватить или разрушить
// (решение 8): успешный набег уносит часть склада, и только.
export const RAIDS = {
  firstAtMinute: 120,  // первый набег через два игровых часа
  everyMinutes: 360,   // затем каждые шесть
  warnMinutes: 30,     // уведомление за полчаса
  baseAttackers: 6,
  attackersPerRaid: 4,
  lootPercent: 20,
};

// Сколько записей держать в журнале и боёв в памяти замка.
export const LOG_KEEP = 50;
export const BATTLES_KEEP = 10;

// Цена и время улучшения с уровня level на level + 1, только целыми числами.
export function upgradeCost(type, level) {
  const def = BUILDINGS[type];
  const out = {};
  for (const [res, base] of Object.entries(def.cost)) {
    let c = base;
    for (let i = 1; i < level; i++) c = Math.floor((c * 8) / 5);
    out[res] = c;
  }
  return out;
}

export function upgradeMinutes(type, level) {
  let m = BUILDINGS[type].minutes;
  for (let i = 1; i < level; i++) m = Math.floor((m * 3) / 2);
  return m;
}
