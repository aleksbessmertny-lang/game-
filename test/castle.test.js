import test from 'node:test';
import assert from 'node:assert/strict';
import { newCastle, advance, applyOrder, castleView, recheckBattle, assignWorkers, residents } from '../src/core/castle.js';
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

function place(s, type, x, y) {
  const r = applyOrder(s, { type: 'build', buildingType: type, x, y });
  assert.equal(r.ok, true, `${type}: ${r.error}`);
  advance(s, s.queue.length ? Math.max(...s.queue.map((q) => q.endTick ?? s.tick)) : s.tick);
  while (s.queue.length) advance(s, s.tick + 60);
}

test('хозяйство: налог, лесопилка, цепочка хлеба', () => {
  const s = newCastle('t1', 'Проба');
  s.storage.wood = s.storage.stone = 5000 * 1000;
  place(s, 'farm', 30, 30);
  place(s, 'mill', 32, 30);
  place(s, 'bakery', 34, 30);
  place(s, 'lumber', 36, 30);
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
  place(s, 'farm', 30, 30);
  place(s, 'mill', 32, 30);
  place(s, 'bakery', 34, 30);
  place(s, 'lumber', 36, 30);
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
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'academy', x: 30, y: 30 }).ok, false, 'академия с 2-го уровня');
  for (let i = 0; i < 3; i++) assert.equal(applyOrder(s, { type: 'build', buildingType: 'lumber', x: 24 + i * 2, y: 24 }).ok, true);
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'lumber', x: 34, y: 24 }).error, 'Очередь стройки полна');
  assert.equal(s.queue.filter((q) => q.endTick !== null).length, 1, 'один строитель');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'wall', x: 24, y: 30 }).ok, true, 'стена ставится сразу');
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
  place(s, 'warehouse', 30, 30);
  place(s, 'barracks', 32, 30);
  assert.equal(applyOrder(s, { type: 'upgrade', buildingId: keep.id }).ok, true);
  advance(s, s.tick + H);
  assert.equal(keep.level, 2);
  assert.equal(residents(s), 16);
});

test('наём и содержание войска', () => {
  const s = newCastle('t5', 'Проба');
  s.storage.wood = s.storage.stone = s.storage.gold = 5000 * 1000;
  assert.equal(applyOrder(s, { type: 'train', count: 2 }).ok, false, 'без казарм нельзя');
  place(s, 'barracks', 30, 30);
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
    applyOrder(s, { type: 'build', buildingType: 'farm', x: 30, y: 30 });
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
  place(s, 'barracks', 30, 30);
  assert.match(applyOrder(s, { type: 'train', unit: 'knight' }).error, /замок 2-го уровня/);
  assert.equal(applyOrder(s, { type: 'train', unit: 'archer', count: 3 }).ok, true);
  // Состав осады растёт с угрозой; тараны появляются с 4-й.
  assert.equal(siegeArmy(1).ram, 0);
  assert.equal(siegeArmy(8).ram, 2);
  assert.ok(siegeArmy(5).knight > 0);
});
