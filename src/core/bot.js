// Эталонный игрок. Играет теми же приказами, что и человек: только applyOrder.
// Нужен, чтобы сторожить темп (шесть уровней замка за 93–111 часов, как в примере) и
// ловить грубые перекосы, а не чтобы доказывать, что игра интересна [пример].
// Его же раскладкой пользуется кнопка «типовая застройка».
import {
  BUILDINGS, FIELD, HOUSES_PER_KEEP_LEVEL, BREAD_PER_RESIDENT_HOUR, REFERENCE_SHARE, KEEP_NEEDS, KEEP_MAX_LEVEL,
  UNITS, LAND, VALUE, BUILDING_LEVEL_BONUS, buildingCost, keepUpgradeCost, MARCH, PATH,
} from './config.js';
import { applyOrder, placeBlock, keepLevel, residents, armyPower, assignWorkers } from './castle.js';
import { terrainOf, GRASS, FOREST, ROCK } from './terrain.js';

const N = FIELD.size;
const LAND_FROM = (FIELD.size - FIELD.landStart) / 2;
const LAND_TO = LAND_FROM + FIELD.landStart;
const NEED = { farm: GRASS, lumber: FOREST, quarry: ROCK };

export const BOT = {
  armyPowerPerResident: 5, // эталонное войско: около 780 мощи при 156 жителях
  warehouses: 2,
  mainPath: 'craft', // главный Путь эталонного игрока
  raidMargin: 2,   // в набег идёт отряд вдвое сильнее стражи
  homeShare: 0.5,  // и только если дома остаётся половина эталонного войска
  paybackHours: 40, // улучшение добычи берём, если оно окупается за столько часов
};

const count = (state, type) => state.buildings.filter((b) => b.type === type).length;
const has = (state, cost) => Object.entries(cost).every(([r, n]) => state.storage[r] >= n * 1000);

/** Сколько каких зданий нужно эталонному замку на его уровне. */
export function wanted(state) {
  const L = keepLevel(state);
  const R = L * (8 + 6 * HOUSES_PER_KEEP_LEVEL); // жителей при всех домах
  const armyBread = Object.entries(state.army).reduce((s, [t, n]) => s + UNITS[t].breadPerHour * n, 0);
  const targetArmyBread = (R * BOT.armyPowerPerResident * UNITS.spearman.breadPerHour) / UNITS.spearman.power;
  const need = R * BREAD_PER_RESIDENT_HOUR + Math.max(armyBread, targetArmyBread);
  const stage = (type) => Math.max(1, Math.ceil((need * 1.2) / (BUILDINGS[type].perWorkerHour * BUILDINGS[type].workers)));
  const w = {
    farm: stage('farm'), mill: stage('mill'), bakery: stage('bakery'),
    house: HOUSES_PER_KEEP_LEVEL * L,
    lumber: Math.max(1, Math.ceil((R * REFERENCE_SHARE.wood) / BUILDINGS.lumber.workers)),
    quarry: Math.max(1, Math.ceil((R * REFERENCE_SHARE.stone) / BUILDINGS.quarry.workers)),
    warehouse: BOT.warehouses,
    barracks: 1,
  };
  if (L >= 2) { w.academy = 1; w.hospital = 1; }
  if (L >= 2) w.tower = Math.min(4, L - 1);
  return w;
}

// Типовая раскладка: вокруг замка кольцо стен с четырьмя воротами, внутри — склады, казармы,
// академия, лазарет и башни; хозяйство и дома — снаружи, у своих угодий.
const RING = 5; // от стены замка до кольца стен, клеток
const INNER = ['warehouse', 'barracks', 'academy', 'hospital', 'tower', 'guildyard', 'tiltyard'];

function ringOf(state) {
  const k = state.buildings.find((b) => b.type === 'keep');
  const ks = BUILDINGS.keep.size;
  return { x0: k.x - RING, y0: k.y - RING, x1: k.x + ks - 1 + RING, y1: k.y + ks - 1 + RING, k, ks };
}

/** Клетки кольца: стены и ворота посередине каждой стороны. */
export function wallPlan(state) {
  const { x0, y0, x1, y1, k } = ringOf(state);
  const cells = [];
  const gx = k.x + 1, gy = k.y + 1;
  for (let x = x0; x <= x1; x++) for (const y of [y0, y1]) cells.push({ type: x === gx ? 'gate' : 'wall', x, y });
  for (let y = y0 + 1; y < y1; y++) for (const x of [x0, x1]) cells.push({ type: y === gy ? 'gate' : 'wall', x, y });
  return cells;
}

function innerSlots(state) {
  const { x0, y0, x1, y1 } = ringOf(state);
  const xs = [x0 + 1, x0 + 3, x1 - 4, x1 - 2], ys = [y0 + 1, y1 - 2];
  const out = [];
  for (const y of ys) for (const x of xs) out.push([x, y]);
  return out;
}

/** Лучшее место под здание по типовой раскладке. */
export function typicalSpot(state, type) {
  const size = BUILDINGS[type].size;
  if (INNER.includes(type)) {
    for (const [x, y] of innerSlots(state)) if (!placeBlock(state, type, x, y)) return [x, y];
  }
  const terrain = terrainOf(state.id);
  const ring = ringOf(state);
  const cx = ring.k.x + ring.ks / 2, cy = ring.k.y + ring.ks / 2;
  let best = null, bestScore = -1e9;
  // Снаружи здания встают по сетке через клетку, чтобы между ними оставались проезды.
  for (let y = LAND_FROM + 1; y + size <= LAND_TO - 1; y += 3) {
    for (let x = LAND_FROM + 1; x + size <= LAND_TO - 1; x += 3) {
      // Полоса у кольца стен остаётся свободной.
      if (x + size > ring.x0 - 1 && x <= ring.x1 + 1 && y + size > ring.y0 - 1 && y <= ring.y1 + 1) continue;
      if (placeBlock(state, type, x, y)) continue;
      const dist = Math.abs(x + size / 2 - cx) + Math.abs(y + size / 2 - cy);
      let score = -dist; // по умолчанию — ближе к замку
      if (type in NEED) {
        const R = LAND.radius;
        let n = 0, total = 0;
        for (let yy = y - R; yy < y + size + R; yy++) {
          for (let xx = x - R; xx < x + size + R; xx++) {
            if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
            total++;
            if (terrain[yy * N + xx] === NEED[type]) n++;
          }
        }
        const land = Math.max(LAND.min, Math.min(100, (100 * n) / (total * LAND.fill)));
        score = land * 100 - dist; // угодья важнее, при равных — ближе
      }
      if (score > bestScore) { bestScore = score; best = [x, y]; }
    }
  }
  return best;
}

function buildWalls(state) {
  const todo = wallPlan(state).filter((c) => !state.buildings.some((b) => b.x === c.x && b.y === c.y));
  if (!todo.length) return 0;
  // Кольцо ставится целиком: недостроенная стена не защищает, а подвоз после перестройки
  // привыкает восемь часов.
  const cost = {};
  for (const c of todo) for (const [r, n] of Object.entries(BUILDINGS[c.type].cost)) cost[r] = (cost[r] || 0) + n;
  if (!has(state, cost)) return 0;
  let done = 0;
  for (const c of todo) if (applyOrder(state, { type: 'build', buildingType: c.type, x: c.x, y: c.y }).ok) done++;
  return done;
}

/**
 * Что эталонный игрок построил бы сейчас. Ставит здания, пока есть ресурсы и место в очереди.
 * Возвращает число принятых приказов.
 */
export function typicalBuild(state, { walls = true } = {}) {
  const w = wanted(state);
  // Порядок: сначала хлеб, потом дома (жители и налог), добыча, склады, опорные здания.
  const order = ['farm', 'mill', 'bakery', 'house', 'lumber', 'quarry', 'warehouse', 'barracks', 'academy', 'hospital', 'tower'];
  let done = 0;
  for (let guard = 0; guard < 12; guard++) {
    // Чего не хватает сильнее всего, в долях от нужного.
    let pick = null, worst = 1;
    for (const type of order) {
      const need = w[type] || 0;
      if (!need) continue;
      const share = count(state, type) / need;
      if (share < worst - 1e-9) { worst = share; pick = type; }
    }
    if (!pick || !has(state, buildingCost(pick, 1))) break;
    const spot = typicalSpot(state, pick);
    if (!spot) break;
    const r = applyOrder(state, { type: 'build', buildingType: pick, x: spot[0], y: spot[1] });
    if (!r.ok) break;
    done++;
  }
  if (walls && count(state, 'barracks') && count(state, 'quarry')) done += buildWalls(state);
  return done;
}

/** Один заход эталонного игрока. style: 'active' | 'calm' | 'rush'. */
export function botVisit(state, style = 'active') {
  applyOrder(state, { type: 'collect' });
  const L = keepLevel(state);
  const keep = state.buildings.find((b) => b.type === 'keep');

  // Замок — главное: если можно улучшить, улучшаем.
  if (L < KEEP_MAX_LEVEL) applyOrder(state, { type: 'upgrade', buildingId: keep.id });
  const keepQueued = state.queue.some((q) => q.buildingId === keep.id);

  typicalBuild(state);

  // Пути: главный на 3-м уровне замка, побочный на 5-м; сердце квартала ставится сразу.
  if (L >= PATH.mainKeep && !state.paths.main) applyOrder(state, { type: 'path_choose', path: style === 'rush' ? 'craft' : BOT.mainPath, slot: 'main' });
  if (L >= PATH.sideKeep && state.paths.main && !state.paths.side) {
    applyOrder(state, { type: 'path_choose', path: state.paths.main === 'craft' ? 'war' : 'craft', slot: 'side' });
  }
  for (const slot of ['main', 'side']) {
    const heart = state.paths[slot] && PATH.list[state.paths[slot]].heart;
    if (heart && !count(state, heart) && has(state, buildingCost(heart, 1))) {
      const spot = typicalSpot(state, heart);
      if (spot) applyOrder(state, { type: 'build', buildingType: heart, x: spot[0], y: spot[1] });
    }
  }

  // Опорные здания: по одному каждого вида должно дорасти до уровня замка, иначе замок не улучшить.
  for (const type of Object.keys(KEEP_NEEDS)) {
    if (KEEP_NEEDS[type] > L) continue;
    const best = state.buildings.filter((b) => b.type === type && b.level > 0).sort((a, b) => b.level - a.level)[0];
    if (best && best.level < L && !state.queue.some((q) => q.buildingId === best.id)) applyOrder(state, { type: 'upgrade', buildingId: best.id });
  }

  // Войско: держим эталонную мощь, пока хлеба хватает.
  if (style !== 'rush' || L >= 2) {
    const target = residents(state) * BOT.armyPowerPerResident * (style === 'rush' ? 0.6 : 1);
    const inTraining = state.training.reduce((s, t) => s + UNITS[t.unit].power, 0);
    const lack = target - armyPower(state) - inTraining;
    if (lack > 0 && state.storage.bread > 100 * 1000 && !state.hungry.army) {
      const unit = state.army.archer * 2 < state.army.spearman ? 'archer' : 'spearman';
      applyOrder(state, { type: 'train', unit, count: Math.min(5, Math.ceil(lack / UNITS[unit].power)) });
    }
  }

  // Добывающие здания. Узкое место — ресурс, которого на замок ждать дольше всего:
  // его добычу улучшаем до уровня замка, остальное — пока окупается за BOT.paybackHours.
  const tight = bottleneck(state);
  const list = state.buildings
    .filter((b) => BUILDINGS[b.type].produces && !BUILDINGS[b.type].feeds && b.level > 0 && b.level < keepLevel(state))
    .filter((b) => !state.queue.some((q) => q.buildingId === b.id))
    .sort((a, b) => a.level - b.level);
  for (const b of list) {
    const def = BUILDINGS[b.type];
    const cost = buildingCost(b.type, b.level + 1);
    const price = Object.entries(cost).reduce((sum, [r, n]) => sum + n * VALUE[r], 0);
    const gain = def.perWorkerHour * def.workers * BUILDING_LEVEL_BONUS * VALUE[def.produces];
    const wanted = def.produces === tight && !(tight in cost);
    if (!wanted && price / gain > BOT.paybackHours) continue;
    if (!applyOrder(state, { type: 'upgrade', buildingId: b.id }).ok) break;
  }
  // Свободные руки — в добычу узкого места.
  const type = { wood: 'lumber', stone: 'quarry' }[tight];
  if (type && assignWorkers(state).idle >= BUILDINGS[type].workers && has(state, buildingCost(type, 1))) {
    const spot = typicalSpot(state, type);
    if (spot) applyOrder(state, { type: 'build', buildingType: type, x: spot[0], y: spot[1] });
  }
}

/** Какого ресурса на следующий уровень замка ждать дольше всего (null, если всего хватает). */
function bottleneck(state) {
  const L = keepLevel(state);
  if (L >= KEEP_MAX_LEVEL) return null;
  const cost = keepUpgradeCost(L);
  const rate = { wood: 0, stone: 0, gold: residents(state) * 3 };
  const { jobs } = assignWorkers(state);
  for (const b of state.buildings) {
    const def = BUILDINGS[b.type];
    if (def.produces in rate && b.level > 0) rate[def.produces] += def.perWorkerHour * (jobs.get(b.id) || 0) * (1 + BUILDING_LEVEL_BONUS * (b.level - 1));
  }
  let worst = null, wait = 0;
  for (const [r, n] of Object.entries(cost)) {
    const w = Math.max(0, n - state.storage[r] / 1000) / Math.max(1, rate[r]);
    if (w > wait) { wait = w; worst = r; }
  }
  return worst;
}

/**
 * Набеги эталонного игрока: на самый богатый лагерь, который отряд берёт с запасом,
 * и только если дома остаётся войско под ближайшую осаду.
 * world — мир (game.js), потому что поход — приказ карты.
 */
export function botRaid(world, id) {
  const view = world.realmView(id);
  const state = world.data.castles[id].state;
  if (!view || view.marches.length >= MARCH.base + Math.floor(keepLevel(state) / MARCH.perKeepLevels)) return false;
  const home = armyPower(state);
  const camps = view.sites.filter((s) => s.kind === 'camp').sort((a, b) => b.level - a.level || a.travelSeconds - b.travelSeconds);
  for (const camp of camps) {
    const need = camp.power * BOT.raidMargin;
    if (home - need < BOT.homeShare * residents(state) * BOT.armyPowerPerResident) continue;
    // Отряд того же состава, что и войско, нужной силы.
    const k = need / home;
    const army = {};
    for (const t of ['spearman', 'archer', 'knight']) army[t] = Math.min(state.army[t], Math.ceil(state.army[t] * k));
    if (world.order(id, { type: 'march', target: camp.id, army }).ok) return true;
  }
  return false;
}
