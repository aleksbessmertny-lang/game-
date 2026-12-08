// Штурм замка. Только целые числа и предсказуемая случайность:
// одни и те же входные данные всегда дают одну и ту же запись боя.
import { makeRng, fingerprint } from './rng.js';

const MAX_SIEGE_ROUNDS = 40;
const MAX_MELEE_ROUNDS = 20;

/**
 * input: { seed, attackers, defenders, wallLevel, gateLevel, hungry }
 * Возвращает запись боя: { input, target, rounds, result, survivors, fingerprint }
 * result: 'repelled' — отбили у стены, 'held' — отбили после пролома,
 *         'sacked' — враг прорвался и унёс часть склада, 'withdrew' — враг ушёл сам.
 */
export function simulateBattle(input) {
  const { seed, attackers, defenders, wallLevel, gateLevel, hungry } = input;
  const rng = makeRng(seed);
  const spread = () => 80 + rng.int(41); // от 80 до 120 процентов
  const hungerNum = hungry ? 3 : 4;      // голодные бьют на четверть слабее

  const target = rng.int(100) < 60 ? 'gate' : 'wall';
  let hp = target === 'gate' ? 100 * gateLevel : 80 * wallLevel;
  let atk = attackers;
  let def = defenders;
  const rounds = [];
  let result = 'withdrew';

  for (let r = 1; r <= MAX_SIEGE_ROUNDS; r++) {
    // Защитники бьют со стены: чем выше стена, тем сильнее.
    const defDamage = Math.floor((def * (3 + wallLevel) * hungerNum * spread()) / 400);
    const killed = Math.min(atk, Math.floor(defDamage / 25));
    atk -= killed;
    if (atk === 0) {
      rounds.push({ phase: 'siege', round: r, killed, hit: 0, shot: 0, targetHp: hp, atk, def });
      result = 'repelled';
      break;
    }
    // Нападающие бьют в ворота или в слабое место стены.
    // Их лучники снимают часть защитников со стены.
    const shot = Math.min(def, Math.floor((atk * rng.int(8)) / 100));
    def -= shot;
    const hit = Math.floor((atk * 2 * spread()) / 100);
    hp = Math.max(0, hp - hit);
    rounds.push({ phase: 'siege', round: r, killed, hit, shot, targetHp: hp, atk, def });
    if (hp === 0) break;
  }

  if (hp === 0 && atk > 0) {
    // Пролом: рукопашная.
    for (let r = 1; r <= MAX_MELEE_ROUNDS && atk > 0 && def > 0; r++) {
      const defLoss = Math.min(def, Math.floor((atk * (10 + rng.int(30))) / 100) + 1);
      const atkLoss = Math.min(atk, Math.floor((def * hungerNum * (20 + rng.int(30))) / 400) + 1);
      def -= defLoss;
      atk -= atkLoss;
      rounds.push({ phase: 'melee', round: r, defLoss, atkLoss, atk, def });
    }
    result = atk > 0 && def === 0 ? 'sacked' : atk > 0 ? 'withdrew' : 'held';
  }

  const record = {
    input: { seed, attackers, defenders, wallLevel, gateLevel, hungry: !!hungry },
    target,
    rounds,
    result,
    survivors: { attackers: atk, defenders: def },
  };
  record.fingerprint = fingerprint({ ...record });
  return record;
}

export const RESULT_NAMES = {
  repelled: 'Отбили у стены',
  held: 'Отбили после пролома',
  sacked: 'Враг прорвался и унёс часть склада',
  withdrew: 'Враг отступил',
};
