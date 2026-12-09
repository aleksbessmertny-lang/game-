// Бот-эталон: играет приказами игрока и сторожит темп.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newCastle, applyOrder, keepLevel, castleView } from '../src/core/castle.js';
import { wallPlan, wanted } from '../src/core/bot.js';
import { runBot } from '../tools/balance.js';

// Мерило примера — 93–111 часов в среднем по землям (npm run balance); одна земля гуляет на несколько часов.
test('темп: активный бот берёт шестой уровень замка примерно на 93–111-м часу, как в примере', () => {
  const r = runBot('active', 5, 'bot-active-2');
  assert.ok(r.levelHours[6] >= 88 && r.levelHours[6] <= 116, `шестой уровень на ${r.levelHours[6]}-м часу`);
  assert.ok(r.levelHours[2] <= 8, `второй уровень на ${r.levelHours[2]}-м часу`);
  assert.ok(r.levelHours[5] >= 40 && r.levelHours[5] <= 62, `пятый уровень на ${r.levelHours[5]}-м часу`);
  // Со стенами и войском осады почти всегда отбиты [пример: 80% / 20% / 0%].
  const total = r.sieges.repelled + r.sieges.held + r.sieges.sacked;
  assert.ok(r.sieges.repelled / total > 0.6);
  assert.ok(r.sieges.sacked / total < 0.15);
  assert.ok(r.raids > 20, 'бот ходит в набеги на лагеря');
});

test('бот не голодает и не простаивает', () => {
  const r = runBot('active', 2, 'bot-active-3');
  const v = castleView(r.state);
  assert.equal(v.people.hungry, false);
  assert.ok(v.people.idle <= 8);
  assert.ok(keepLevel(r.state) >= 4);
});

test('приказ «типовая застройка» ставит хозяйство, а потом кольцо стен', () => {
  const s = newCastle('typ1', 'Проба');
  const r = applyOrder(s, { type: 'typical' });
  assert.equal(r.ok, true);
  assert.ok(s.buildings.some((b) => b.type === 'farm'));
  // Второй раз подряд очередь занята — отказ с объяснением.
  assert.equal(applyOrder(s, { type: 'typical' }).ok, false);
  for (const res of ['wood', 'stone', 'gold']) s.storage[res] = 100000 * 1000;
  const need = wanted(s);
  assert.equal(need.house, 3);
  s.buildings.push({ id: 'x1', type: 'barracks', level: 1, x: 24, y: 24 }, { id: 'x2', type: 'quarry', level: 1, x: 28, y: 24 });
  s.queue.length = 0;
  applyOrder(s, { type: 'typical' });
  const walls = s.buildings.filter((b) => b.type === 'wall').length;
  const gates = s.buildings.filter((b) => b.type === 'gate').length;
  assert.equal(gates, 4);
  assert.equal(walls + gates, wallPlan(s).length);
});
