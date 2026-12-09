import test from 'node:test';
import assert from 'node:assert/strict';
import { newCastle, advance, applyOrder, castleView, recheckBattle, assignWorkers, residents, placeBlock, polygon, reachOf, doctrineAt, siegeArmy } from '../src/core/castle.js';
import { keepUpgradeCost, keepUpgradeMinutes, storageMeasure, VALUE, buildingCost, TICKS_PER_HOUR } from '../src/core/config.js';

const H = TICKS_PER_HOUR;
const near = (a, b, tol) => Math.abs(a - b) <= tol;

test('числа примера: ценность ресурсов', () => {
  assert.ok(near(VALUE.wood, 0.167, 0.001));
  assert.ok(near(VALUE.stone, 0.357, 0.001));
  assert.equal(VALUE.bread, 0.5);
});

test('числа примера: лестница замка и склад', () => {
  // Таблица «Темп и лестница замка» описания баланса, с округлением как в нём.
  const want = [[700, 330, 78, 18], [3500, 1600, 390, 45], [13000, 6100, 1500, 113], [44000, 20000, 4900, 282], [140000, 64000, 15000, 703]];
  want.forEach(([w, s, g, m], i) => {
    const c = keepUpgradeCost(i + 1);
    assert.ok(near(c.wood, w, w * 0.03), `дерево ${i + 1}: ${c.wood}`);
    assert.ok(near(c.stone, s, s * 0.03), `камень ${i + 1}: ${c.stone}`);
    assert.ok(near(c.gold, g, g * 0.03), `золото ${i + 1}: ${c.gold}`);
    assert.ok(near(keepUpgradeMinutes(i + 1), m, 1), `минуты ${i + 1}`);
  });
  assert.ok(near(storageMeasure(1) * 1.1, 770, 5));
  assert.ok(near(storageMeasure(2) * 1.1, 3850, 30));
});

test('шкала улучшения здания: четверть этапной цены', () => {
  assert.deepEqual(buildingCost('lumber', 1), { wood: 30, gold: 10 });
  assert.equal(buildingCost('lumber', 2).wood, Math.round(30 * 5 * 0.25));
});

// Первое свободное место под здание, начиная от замка.
function spot(s, type, skip = 0) {
  for (let y = 24; y < 62; y += 2) for (let x = 24; x < 62; x += 2) {
    if (!placeBlock(s, type, x, y) && skip-- <= 0) return [x, y];
  }
  throw new Error('нет места');
}

function place(s, type) {
  const [x, y] = spot(s, type);
  const r = applyOrder(s, { type: 'build', buildingType: type, x, y });
  assert.equal(r.ok, true, `${type}: ${r.error}`);
  advance(s, s.queue.length ? Math.max(...s.queue.map((q) => q.endTick ?? s.tick)) : s.tick);
  while (s.queue.length) advance(s, s.tick + 60);
}

test('хозяйство: налог, лесопилка, цепочка хлеба', () => {
  const s = newCastle('t1', 'Проба');
  s.storage.wood = s.storage.stone = 5000 * 1000;
  place(s, 'farm');
  place(s, 'mill');
  place(s, 'bakery');
  place(s, 'lumber');
  const gold0 = s.storage.gold;
  advance(s, s.tick + H);
  assert.ok(s.storage.gold > gold0, 'налог идёт');
  applyOrder(s, { type: 'collect' });
  const v = castleView(s);
  assert.ok(v.storage.grain > 0 || v.storage.flour > 0, 'зерно и мука собраны');
  advance(s, s.tick + H);
  applyOrder(s, { type: 'collect' });
  assert.ok(castleView(s).storage.wood > 0);
});

test('жители идут сначала в хлеб, ровно сколько нужно', () => {
  const s = newCastle('t2', 'Проба');
  s.storage.wood = s.storage.stone = 5000 * 1000;
  place(s, 'farm');
  place(s, 'mill');
  place(s, 'bakery');
  place(s, 'lumber');
  const { jobs } = assignWorkers(s);
  const lumber = s.buildings.find((b) => b.type === 'lumber');
  // 8 жителей едят 28,8 хлеба в час: на каждой ступени хватит одного работника (120 в час),
  // четверо уходят на лесопилку, последний — снова на ферму, про запас.
  assert.equal(jobs.get(lumber.id), 4);
  const food = ['farm', 'mill', 'bakery'].map((t) => jobs.get(s.buildings.find((b) => b.type === t).id));
  assert.deepEqual(food, [2, 1, 1]);
  assert.equal(residents(s), 8);
});

test('стройка: место, своя земля, строитель и очередь', () => {
  const s = newCastle('t3', 'Проба');
  s.storage.wood = s.storage.stone = s.storage.gold = 5000 * 1000;
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'lumber', x: 43, y: 43 }).ok, false, 'занято замком');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'lumber', x: 2, y: 2 }).ok, false, 'чужая земля');
  const [ax, ay] = spot(s, 'lumber');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'academy', x: ax, y: ay }).ok, false, 'академия с 2-го уровня');
  for (let i = 0; i < 3; i++) {
    const [x, y] = spot(s, 'lumber');
    assert.equal(applyOrder(s, { type: 'build', buildingType: 'lumber', x, y }).ok, true);
  }
  const [bx, by] = spot(s, 'lumber');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'lumber', x: bx, y: by }).error, 'Очередь стройки полна');
  assert.equal(s.queue.filter((q) => q.endTick !== null).length, 1, 'один строитель');
  const [wx, wy] = spot(s, 'wall');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'wall', x: wx, y: wy }).ok, true, 'стена ставится сразу');
  const lumber = s.buildings.find((b) => b.type === 'lumber');
  advance(s, s.tick + H);
  assert.equal(lumber.level, 1);
  assert.match(applyOrder(s, { type: 'upgrade', buildingId: lumber.id }).error, /выше уровня замка/);
});

test('замок растёт только при опорных зданиях', () => {
  const s = newCastle('t4', 'Проба');
  s.storage.wood = s.storage.stone = s.storage.gold = 5000 * 1000;
  const keep = s.buildings.find((b) => b.type === 'keep');
  assert.match(applyOrder(s, { type: 'upgrade', buildingId: keep.id }).error, /Склад/);
  place(s, 'warehouse');
  place(s, 'barracks');
  assert.equal(applyOrder(s, { type: 'upgrade', buildingId: keep.id }).ok, true);
  advance(s, s.tick + H);
  assert.equal(keep.level, 2);
  assert.equal(residents(s), 16);
});

test('наём и содержание войска', () => {
  const s = newCastle('t5', 'Проба');
  s.storage.wood = s.storage.stone = s.storage.gold = 5000 * 1000;
  assert.equal(applyOrder(s, { type: 'train', count: 2 }).ok, false, 'без казарм нельзя');
  place(s, 'barracks');
  assert.equal(applyOrder(s, { type: 'train', count: 2 }).ok, true);
  advance(s, s.tick + H);
  assert.equal(s.army.spearman, 2);
  s.storage.bread = 0;
  advance(s, s.tick + 10);
  assert.equal(s.hungry.army, true);
});

test('осада: предупреждение, бой, угроза, пересчёт записи', () => {
  const s = newCastle('t6', 'Проба');
  const events = advance(s, 2 * H + 1);
  const warn = events.find((e) => e.type === 'raid_warning');
  const battle = events.find((e) => e.type === 'battle');
  assert.ok(warn && battle && warn.tick < battle.tick);
  assert.equal(recheckBattle(s, battle.battleId).same, true);
  assert.equal(s.threat, 1, 'угроза не ниже единицы');
});

test('пробная осада приходит через полчаса', () => {
  const s = newCastle('t7', 'Проба');
  advance(s, 10);
  assert.equal(applyOrder(s, { type: 'call_raid' }).ok, true);
  const ev = advance(s, 10 + H / 2 + 1);
  assert.ok(ev.some((e) => e.type === 'battle'));
});

test('весь замок повторяем: те же приказы в те же шаги дают то же состояние', () => {
  const play = () => {
    const s = newCastle('same', 'Проба');
    advance(s, 50);
    const [x, y] = spot(s, 'farm');
    applyOrder(s, { type: 'build', buildingType: 'farm', x, y });
    advance(s, 400);
    applyOrder(s, { type: 'collect' });
    advance(s, 3000);
    return JSON.stringify(s);
  };
  assert.equal(play(), play());
});

test('вид для клиента: цена закладки у каждого здания', () => {
  const v = castleView(newCastle('t8', 'x'));
  const lumber = v.buildable.find((b) => b.type === 'lumber');
  assert.deepEqual(lumber.cost, { wood: 30, gold: 10 });
  assert.equal(lumber.size, 2);
  assert.ok(v.buildable.every((b) => b.type !== 'keep'));
});

test('неизвестный приказ отклоняется', () => {
  assert.equal(applyOrder(newCastle('t9', 'x'), { type: 'cheat' }).ok, false);
});

test('рыцарь нанимается только с замком и казармами 2-го уровня', async () => {
  const { siegeArmy } = await import('../src/core/castle.js');
  const s = newCastle('t10', 'Проба');
  s.storage.wood = s.storage.stone = s.storage.gold = 5000 * 1000;
  place(s, 'barracks');
  assert.match(applyOrder(s, { type: 'train', unit: 'knight' }).error, /замок 2-го уровня/);
  assert.equal(applyOrder(s, { type: 'train', unit: 'archer', count: 3 }).ok, true);
  // Состав осады растёт с угрозой; тараны появляются с 4-й.
  assert.equal(siegeArmy(1).ram, 0);
  assert.equal(siegeArmy(8).ram, 2);
  assert.ok(siegeArmy(5).knight > 0);
});

// ---------- четыре системы ядра ----------

function rich(id) {
  const s = newCastle(id, 'Проба');
  for (const r of ['wood', 'stone', 'gold', 'bread']) s.storage[r] = 50000 * 1000;
  return s;
}
const wallAt = (s, x, y, type = 'wall') => applyOrder(s, { type: 'build', buildingType: type, x, y });

test('местность: лес и скалы есть, строить на них нельзя', () => {
  const s = rich('land1');
  const rows = castleView(s).terrain;
  assert.equal(rows.length, 44);
  const all = rows.join('');
  assert.ok(all.includes('f') && all.includes('r') && all.includes('.'));
  const y = rows.findIndex((r) => r.includes('f'));
  const x = rows[y].indexOf('f');
  assert.match(applyOrder(s, { type: 'build', buildingType: 'house', x: 22 + x, y: 22 + y }).error, /лес|скал|занято/i);
});

test('угодья: ферме нужна открытая земля, а стена её отрезает', () => {
  const s = rich('land2');
  place(s, 'farm');
  const farm = s.buildings.find((b) => b.type === 'farm');
  const before = castleView(s).buildings.find((b) => b.id === farm.id).eff;
  assert.ok(before.land >= 50 && before.land <= 100);
  // Обносим ферму стеной вплотную: поле за стеной больше не считается.
  for (let d = -1; d <= 2; d++) for (const [x, y] of [[farm.x + d, farm.y - 1], [farm.x + d, farm.y + 2], [farm.x - 1, farm.y + d], [farm.x + 2, farm.y + d]]) wallAt(s, x, y);
  const after = castleView(s).buildings.find((b) => b.id === farm.id).eff;
  assert.equal(after.land, 50, 'за сплошной стеной угодий нет: остаётся половина');
  assert.equal(after.haul, 80, 'и телеге до склада не проехать');
  assert.ok(after.now <= before.now);
});

test('перестройка: восемь часов действует худшее из старого и нового', () => {
  const s = rich('land3');
  place(s, 'farm');
  const farm = s.buildings.find((b) => b.type === 'farm');
  const walls = [];
  for (let d = -1; d <= 2; d++) for (const [x, y] of [[farm.x + d, farm.y - 1], [farm.x + d, farm.y + 2], [farm.x - 1, farm.y + d], [farm.x + 2, farm.y + d]]) {
    if (wallAt(s, x, y).ok) walls.push(s.buildings[s.buildings.length - 1].id);
  }
  const low = castleView(s).buildings.find((b) => b.id === farm.id).eff.now;
  for (const id of walls) applyOrder(s, { type: 'demolish', buildingId: id });
  const eff = castleView(s).buildings.find((b) => b.id === farm.id).eff;
  assert.equal(eff.now, low, 'стену снесли, но прежнее худшее значение ещё действует');
  assert.ok(eff.holdSeconds > 0);
  advance(s, s.tick + 8 * H + 1);
  assert.ok(castleView(s).buildings.find((b) => b.id === farm.id).eff.now > low);
});

test('очки обороны: стены, башни, рвы и ямы делят один бюджет', () => {
  const s = rich('def1');
  const v = castleView(s);
  assert.equal(v.defense.budget, 130);
  let placed = 0;
  let last = null;
  for (let i = 0; i < 60 && (!last || last.ok); i++) {
    const [x, y] = spot(s, 'road');
    last = wallAt(s, x, y, 'pit');
    if (last.ok) placed++;
  }
  assert.match(last.error, /очков обороны/);
  assert.ok(placed >= 28 && placed <= 31, `ям поместилось ${placed}`);
});

test('глубина пролома: 40% в замке, остальное в складах по вместимости', () => {
  const st = [
    { id: 'k', type: 'keep', level: 1 }, { id: 'w1', type: 'warehouse', level: 1 }, { id: 'w2', type: 'warehouse', level: 1 },
  ];
  assert.equal(reachOf(st, ['w1']), 0.3);
  assert.equal(reachOf(st, ['w1', 'w2']), 0.6);
  assert.equal(reachOf(st, ['k', 'w1', 'w2']), 1);
  assert.equal(reachOf([st[0]], ['k']), 1, 'без складов весь запас в замке');
});

test('осада уносит только из тех складов, до которых дошла', () => {
  const s = rich('loot1');
  place(s, 'warehouse');
  place(s, 'warehouse');
  s.threat = 4;
  advance(s, 2 * H + 1);
  const b = s.battles[0];
  assert.ok(b.reach > 0, 'без войска и стен враг до чего-то дошёл');
  const share = b.loot.wood / 50000;
  assert.ok(share <= 0.3 * b.reach + 0.01, `унесено ${share} при глубине ${b.reach}`);
});

test('доктрины: состав меняется, сила остаётся', () => {
  const seen = new Set();
  for (let d = 0; d < 60; d++) seen.add(doctrineAt(d * 3 * 24 * H).key);
  assert.ok(seen.size >= 4, 'за полгода приходят разные доктрины');
  const a = siegeArmy(10, { mix: { spearman: 0.7, archer: 0.2, knight: 0.1 }, rams: 1 });
  const b = siegeArmy(10, { mix: { spearman: 0.3, archer: 0.6, knight: 0.1 }, rams: 1 });
  assert.ok(a.spearman > b.spearman && a.archer < b.archer);
});

test('полигон: пробный штурм ничего не меняет', () => {
  const s = rich('poly1');
  place(s, 'warehouse');
  const before = JSON.stringify(s);
  const r = polygon(s, { attackers: { spearman: 20, ram: 2 }, side: 'north', seed: 5 });
  assert.equal(JSON.stringify(s), before);
  assert.ok(r.events.length > 0 && r.units.length === 22);
  assert.equal(polygon(s, { attackers: { spearman: 20, ram: 2 }, side: 'north', seed: 5 }).fingerprint, r.fingerprint);
});

test('черновики и код чертежа', () => {
  const s = rich('draft1');
  place(s, 'warehouse');
  assert.equal(applyOrder(s, { type: 'draft_save', slot: 0 }).ok, true);
  const code = castleView(s).drafts[0].code;
  const other = rich('draft2');
  assert.equal(applyOrder(other, { type: 'draft_import', slot: 1, code }).ok, true);
  assert.equal(castleView(other).drafts[1].count, 2);
  assert.equal(applyOrder(other, { type: 'draft_import', slot: 1, code: 'keep:0:0:1;keep:10:10:1' }).ok, false);
  assert.ok(polygon(other, { draft: 1, attackers: { spearman: 5 } }));
});

test('приказ башне сохраняется и идёт в бой', () => {
  const s = rich('tow1');
  s.buildings.find((b) => b.type === 'keep').level = 2;
  place(s, 'tower');
  const tower = s.buildings.find((b) => b.type === 'tower');
  assert.equal(applyOrder(s, { type: 'tower_order', buildingId: tower.id, target: 'rams', top: 'fast', hold: 3 }).ok, true);
  assert.deepEqual(castleView(s).buildings.find((b) => b.id === tower.id).order, { target: 'rams', top: 'fast', hold: 3 });
});

test('оборона, изменённая после предупреждения, вступает в силу после боя', () => {
  const s = rich('frozen1');
  advance(s, 2 * H - 100);
  assert.equal(s.siege.warned, true);
  const [x, y] = spot(s, 'wall');
  wallAt(s, x, y);
  assert.ok(!s.siege.layout.some((b) => b.type === 'wall'));
});
