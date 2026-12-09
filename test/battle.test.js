import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle } from '../src/core/battle.js';

const N = 44;
const keep = { id: 'k', type: 'keep', x: 20, y: 20, size: 4, level: 1 };

// Кольцо стены вокруг замка на расстоянии r, с воротами на южной стороне.
function ring(r, withGate = true) {
  const out = [];
  const a = 20 - r, b = 23 + r;
  for (let x = a; x <= b; x++) for (const y of [a, b]) out.push({ id: `w${x}_${y}`, type: 'wall', x, y, size: 1, level: 1 });
  for (let y = a + 1; y < b; y++) for (const x of [a, b]) out.push({ id: `w${x}_${y}`, type: 'wall', x, y, size: 1, level: 1 });
  if (withGate) {
    const i = out.findIndex((s) => s.x === 21 && s.y === b);
    out[i] = { id: 'gate', type: 'gate', x: 21, y: b, size: 1, level: 1 };
  }
  return out;
}

const base = (over = {}) => ({
  seed: 7, side: 'south', land: N, structures: [keep], hungry: false,
  attackers: { spearman: 10, archer: 6, knight: 0, ram: 0 },
  defenders: { spearman: 8, archer: 4, knight: 0 },
  ...over,
});

test('один и тот же бой даёт одну и ту же запись', () => {
  const a = simulateBattle(base({ structures: [keep, ...ring(5)] }));
  const b = simulateBattle(base({ structures: [keep, ...ring(5)] }));
  assert.deepEqual(a, b);
});

test('отпечаток записи не меняется от версии к версии', () => {
  // Если правила боя меняются нарочно, это число нужно обновить.
  assert.equal(simulateBattle(base()).fingerprint, '0af0acec');
});

test('повтор даёт тот же исход, что и бой', () => {
  const input = base({ structures: [keep, ...ring(5)] });
  const plain = simulateBattle(input);
  const withReplay = simulateBattle(input, { replay: true });
  assert.equal(withReplay.fingerprint, plain.fingerprint);
  assert.ok(withReplay.replay.events.length > 0);
  assert.equal(withReplay.replay.units.length, 16 + 12);
});

test('стена помогает: со стеной замок падает реже', () => {
  let open = 0, walled = 0;
  for (let s = 1; s <= 30; s++) {
    const atk = { spearman: 5, archer: 3, knight: 1, ram: 0 };
    const def = { spearman: 6, archer: 4, knight: 0 };
    if (simulateBattle(base({ seed: s, attackers: atk, defenders: def })).result === 'sacked') open++;
    if (simulateBattle(base({ seed: s, attackers: atk, defenders: def, structures: [keep, ...ring(4)] })).result === 'sacked') walled++;
  }
  assert.ok(walled < open, `без стены пал ${open} раз, со стеной ${walled}`);
});

test('без защиты замок падает, с сильным гарнизоном держится', () => {
  const none = simulateBattle(base({ defenders: {} }));
  assert.equal(none.result, 'sacked');
  const strong = simulateBattle(base({ defenders: { spearman: 30, archer: 20, knight: 5 }, structures: [keep, ...ring(5)] }));
  assert.notEqual(strong.result, 'sacked');
});

test('враг идёт через ворота или пролом, а не сквозь замок', () => {
  const r = simulateBattle(base({ structures: [keep, ...ring(5)], defenders: {} }));
  assert.equal(r.breached, true);
});

test('голодные защищаются хуже', () => {
  let fed = 0, hungry = 0;
  for (let s = 1; s <= 20; s++) {
    const o = { seed: s, attackers: { spearman: 14, archer: 6 }, defenders: { spearman: 8, archer: 4 } };
    if (simulateBattle(base(o)).result === 'sacked') fed++;
    if (simulateBattle(base({ ...o, hungry: true })).result === 'sacked') hungry++;
  }
  assert.ok(hungry >= fed, `сытые сданы ${fed}, голодные ${hungry}`);
});
