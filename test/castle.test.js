import test from 'node:test';
import assert from 'node:assert/strict';
import { newCastle, advance, applyOrder, castleView, recheckBattle } from '../src/core/castle.js';

const find = (s, type) => s.buildings.find((b) => b.type === type);

test('цепочка хлеба: ферма → мельница → пекарня', () => {
  const s = newCastle('t1', 'Проба');
  advance(s, 60);
  const v1 = castleView(s);
  assert.ok(v1.buildings.find((b) => b.type === 'farm').ready.amount > 0, 'ферма накопила зерно');
  assert.equal(applyOrder(s, { type: 'collect' }).ok, true);
  const grainAfterCollect = castleView(s).storage.grain;
  advance(s, 120);
  assert.ok(castleView(s).storage.grain < grainAfterCollect + 30, 'мельница забирает зерно со склада');
  assert.ok(find(s, 'mill').buffer > 0, 'мельница намолола муку');
  assert.ok(find(s, 'bakery').buffer > 0, 'пекарня испекла хлеб');
});

test('собирать нечего — приказ отклоняется', () => {
  const s = newCastle('t2', 'Проба');
  for (const b of s.buildings) b.buffer = 0;
  const r = applyOrder(s, { type: 'collect' });
  assert.equal(r.ok, false);
});

test('улучшение: очередь, оплата, готовность', () => {
  const s = newCastle('t3', 'Проба');
  const farm = find(s, 'farm');
  const woodBefore = s.storage.wood;
  const r = applyOrder(s, { type: 'upgrade', buildingId: farm.id });
  assert.equal(r.ok, true);
  assert.ok(s.storage.wood < woodBefore, 'цена списана');
  assert.equal(s.queue.length, 1);
  advance(s, s.queue[0].endTick);
  assert.equal(farm.level, 2);
  assert.equal(s.queue.length, 0);
});

test('очередь не длиннее трёх и отмена возвращает ресурсы', () => {
  const s = newCastle('t4', 'Проба');
  s.storage.wood = s.storage.stone = 900000;
  const ids = s.buildings.filter((b) => !['wall', 'gate'].includes(b.type)).map((b) => b.id);
  for (let i = 0; i < 3; i++) assert.equal(applyOrder(s, { type: 'upgrade', buildingId: ids[i] }).ok, true);
  assert.equal(applyOrder(s, { type: 'upgrade', buildingId: ids[3] }).ok, false);
  const wood = s.storage.wood;
  assert.equal(applyOrder(s, { type: 'cancel', queueId: s.queue[2].id }).ok, true);
  assert.ok(s.storage.wood > wood);
});

test('новая постройка на пустой клетке', () => {
  const s = newCastle('t5', 'Проба');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'house', x: 0, y: 0 }).ok, false, 'клетка занята');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'wall', x: 5, y: 5 }).ok, false, 'стену не ставят на поле');
  assert.equal(applyOrder(s, { type: 'build', buildingType: 'house', x: 5, y: 5 }).ok, true);
  advance(s, s.queue[0].endTick);
  assert.equal(s.buildings.find((b) => b.x === 5 && b.y === 5).level, 1);
});

test('набег: уведомление заранее, затем бой, запись пересчитывается так же', () => {
  const s = newCastle('t6', 'Проба');
  const events = advance(s, 130);
  const warn = events.find((e) => e.type === 'raid_warning');
  const battle = events.find((e) => e.type === 'battle');
  assert.ok(warn && battle && warn.tick < battle.tick, 'сначала уведомление, потом бой');
  const check = recheckBattle(s, battle.battleId);
  assert.equal(check.same, true);
});

test('пробный набег приходит через полчаса игрового времени', () => {
  const s = newCastle('t7', 'Проба');
  advance(s, 10);
  const r = applyOrder(s, { type: 'call_raid' });
  assert.equal(r.ok, true);
  assert.equal(r.events[0].type, 'raid_warning');
  const ev = advance(s, 40);
  assert.ok(ev.some((e) => e.type === 'battle'));
});

test('весь замок повторяем: те же приказы в те же шаги дают то же состояние', () => {
  const play = () => {
    const s = newCastle('same', 'Проба');
    advance(s, 50); applyOrder(s, { type: 'collect' });
    applyOrder(s, { type: 'upgrade', buildingId: find(s, 'wall').id });
    advance(s, 400); applyOrder(s, { type: 'collect' });
    advance(s, 1200);
    return JSON.stringify(s);
  };
  assert.equal(play(), play());
});

test('неизвестный приказ отклоняется', () => {
  assert.equal(applyOrder(newCastle('t8', 'x'), { type: 'cheat' }).ok, false);
});
