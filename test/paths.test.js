// Пути Ремесло и Ратное дело, ремёсла, оснастка.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newCastle, applyOrder, advance, castleView, placeBlock, costFor, pathPower, rewardFactor } from '../src/core/castle.js';
import { PATH, VALUE, pathEffect, buildingCost, keepUpgradeCost, TICKS_PER_HOUR } from '../src/core/config.js';

function castle(id, level = 3) {
  const s = newCastle(id, 'Проба');
  s.buildings.find((b) => b.type === 'keep').level = level;
  for (const r of ['gold', 'wood', 'stone', 'bread']) s.storage[r] = 50000 * 1000;
  return s;
}
function put(s, type) {
  for (let y = 24; y < 62; y += 2) for (let x = 24; x < 62; x += 2) {
    if (!placeBlock(s, type, x, y)) { s.buildings.push({ id: `t${s.buildings.length}`, type, level: 1, x, y, buffer: 0, acc: 0 }); return s.buildings.at(-1); }
  }
  throw new Error('нет места: ' + type);
}

test('размер эффекта: одна отдача, разные проценты', () => {
  assert.ok(Math.abs(pathEffect('craft', 'main') - 0.06 / 0.65) < 1e-9); // около 9%
  assert.equal(pathEffect('war', 'main'), 0.4);
  assert.equal(pathEffect('war', 'side'), 0.2);
  assert.ok(VALUE.tools > VALUE.iron && VALUE.iron > VALUE.ore);
});

test('главный Путь с 3-го уровня замка, побочный с 5-го, смена раз в 7 суток', () => {
  const s = castle('p1', 2);
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'craft' }).ok, false);
  s.buildings[0].level = 3;
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'craft' }).ok, true);
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'war', slot: 'side' }).ok, false);
  s.buildings[0].level = 5;
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'craft', slot: 'side' }).ok, false);
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'war', slot: 'side' }).ok, true);
  // Первая смена разрешена, вторая — только через 7 суток.
  s.paths.side = null;
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'war' }).ok, true);
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'craft' }).ok, false);
  advance(s, PATH.changeDays * 24 * TICKS_PER_HOUR + 1);
  assert.equal(applyOrder(s, { type: 'path_choose', path: 'craft' }).ok, true);
});

test('Ремесло: стройка дешевле, пока стоит Цеховой двор; цена замка с Путями выше', () => {
  const s = castle('p2');
  assert.match(placeBlock(s, 'guildyard', 24, 24) || '', /Путь/);
  applyOrder(s, { type: 'path_choose', path: 'craft' });
  assert.equal(pathPower(s, 'craft'), 0);
  assert.deepEqual(costFor(s, 'lumber', 3), buildingCost('lumber', 3));
  put(s, 'guildyard');
  assert.ok(pathPower(s, 'craft') > 0.09);
  assert.ok(costFor(s, 'warehouse', 3).wood < buildingCost('warehouse', 3).wood);
  assert.match(placeBlock(s, 'guildyard', 30, 30) || '', /один/);
  // Замок 3 → 4 без Пути стоит на 6% больше таблицы примера.
  const plain = castle('p3');
  assert.equal(costFor(plain, 'keep', 4).wood, Math.round(keepUpgradeCost(3).wood * 1.06));
  assert.equal(costFor(plain, 'keep', 3).wood, keepUpgradeCost(2).wood);
});

test('инструменты заменяют до 20% дерева и камня в стройке', () => {
  const s = castle('p4');
  s.storage.tools = 1000 * 1000;
  const wood = s.storage.wood;
  const [x, y] = (() => { for (let yy = 24; yy < 62; yy += 2) for (let xx = 24; xx < 62; xx += 2) if (!placeBlock(s, 'warehouse', xx, yy)) return [xx, yy]; })();
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'warehouse', x, y }).ok, true);
  assert.ok(s.storage.tools < 1000 * 1000);
  assert.ok(wood - s.storage.wood < buildingCost('warehouse', 1).wood * 1000);
});

test('Ратное дело: войско ест на 40% меньше, награда больше, оружие заменяет золото в найме', () => {
  const s = castle('p5');
  s.army.spearman = 50;
  const before = castleView(s).perHour.bread;
  applyOrder(s, { type: 'path_choose', path: 'war' });
  put(s, 'tiltyard');
  const after = castleView(s).perHour.bread;
  assert.ok(Math.abs((after - before) - 50 * 7.2 * 0.4) < 1);
  assert.ok(Math.abs(rewardFactor(s) - 1.1) < 1e-9);
  put(s, 'barracks');
  s.storage.weapons = 100 * 1000;
  const gold = s.storage.gold;
  assert.equal(applyOrder(s, { type: 'train', unit: 'spearman', count: 5 }).ok, true);
  assert.ok(s.storage.weapons < 100 * 1000);
  assert.ok(gold - s.storage.gold < 5 * 14 * 1000);
});

test('цепочка: руда → железо → инструменты; оснастка поднимает выработку', () => {
  const s = castle('p6');
  applyOrder(s, { type: 'path_choose', path: 'craft' });
  for (let i = 0; i < 6; i++) put(s, 'house');
  const mine = put(s, 'mine'), smelter = put(s, 'smelter'), shop = put(s, 'toolshop');
  for (let h = 1; h <= 6; h++) { advance(s, h * TICKS_PER_HOUR); applyOrder(s, { type: 'collect' }); }
  assert.ok(s.storage.tools > 0, 'инструменты сделаны');
  assert.ok(mine && smelter && shop);
  const lumber = put(s, 'lumber');
  advance(s, 7 * TICKS_PER_HOUR);
  const plain = castleView(s).buildings.find((b) => b.id === lumber.id).ready.perHour;
  assert.equal(applyOrder(s, { type: 'equip', buildingId: lumber.id, on: true }).ok, true);
  s.storage.tools = 500 * 1000;
  advance(s, 8 * TICKS_PER_HOUR);
  const v = castleView(s).buildings.find((b) => b.id === lumber.id);
  assert.equal(v.equipOn, true);
  assert.ok(v.ready.perHour > plain * 1.05);
  assert.ok(s.storage.tools < 500 * 1000);
});
