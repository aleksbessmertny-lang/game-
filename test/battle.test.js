import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateBattle } from '../src/core/battle.js';

const input = { seed: 12345, attackers: 30, defenders: 8, wallLevel: 1, gateLevel: 1, hungry: false };

test('один и тот же бой даёт одну и ту же запись', () => {
  const a = simulateBattle(input);
  const b = simulateBattle({ ...input });
  assert.deepEqual(a, b);
  assert.equal(a.fingerprint, b.fingerprint);
});

test('другое зерно даёт другую запись', () => {
  const a = simulateBattle(input);
  const b = simulateBattle({ ...input, seed: 999 });
  assert.notEqual(a.fingerprint, b.fingerprint);
});

test('отпечаток записи не меняется от версии к версии', () => {
  // Если правила боя меняются нарочно, это число нужно обновить.
  assert.equal(simulateBattle(input).fingerprint, '69e06be2');
});

test('стена выше — защита сильнее', () => {
  let wins1 = 0, wins5 = 0;
  for (let s = 1; s <= 200; s++) {
    const r1 = simulateBattle({ ...input, seed: s, wallLevel: 1 });
    const r5 = simulateBattle({ ...input, seed: s, wallLevel: 5 });
    if (r1.result !== 'sacked') wins1++;
    if (r5.result !== 'sacked') wins5++;
  }
  assert.ok(wins5 > wins1, `стена 5: ${wins5}, стена 1: ${wins1}`);
});

test('голодные защищаются хуже', () => {
  let fed = 0, hungry = 0;
  for (let s = 1; s <= 200; s++) {
    if (simulateBattle({ ...input, seed: s }).result === 'sacked') fed++;
    if (simulateBattle({ ...input, seed: s, hungry: true }).result === 'sacked') hungry++;
  }
  assert.ok(hungry >= fed, `сытые сданы ${fed}, голодные ${hungry}`);
});
