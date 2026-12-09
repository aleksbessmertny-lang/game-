// Бой за замок на его земле. Исход считается из планировки, составов и зерна:
// один вход всегда даёт один результат, и бой можно пересмотреть [пример].
// Нападающий выбирает состав и сторону удара, воинами по одному не управляет [пример].
//
// Устройство: поле — своя земля замка по клеткам. Враг выходит с выбранного края и идёт
// к главному замку по «карте расстояний»: свободная клетка стоит 1, стена, ворота и
// здания — дороже, по их прочности, поэтому враг обходит стену, если обход короче пролома.
// Упёршись в постройку, он ломает её. Гарнизон стоит во дворе у замка и выходит навстречу
// тем, кто подошёл близко; башни стреляют сами.
import { makeRng, fingerprint } from './rng.js';
import { BATTLE_UNITS, STRUCTURE_HP, TOWER, BATTLE } from './units.js';

export const SIDES = ['north', 'east', 'south', 'west'];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * input: {
 *   seed, side,      — зерно и сторона удара ('north' | 'east' | 'south' | 'west')
 *   land,            — сторона своей земли в клетках
 *   structures: [{ id, type, x, y, size, level }] — координаты относительно своей земли
 *   attackers: { spearman, archer, knight, ram }, defenders: { ... }, hungry
 * }
 * result: 'repelled' — враг не прошёл стену, 'held' — был пролом, но замок устоял,
 *         'sacked' — главный замок пал, 'withdrew' — время вышло, враг ушёл.
 * С { replay: true } в записи будут начальная расстановка и все действия по шагам.
 */
export function simulateBattle(input, { replay = false } = {}) {
  const rng = makeRng(input.seed >>> 0);
  const N = input.land;
  const side = SIDES.includes(input.side) ? input.side : SIDES[rng.int(4)];

  // ---------- постройки ----------
  const cellOwner = new Int32Array(N * N).fill(-1);
  const structs = input.structures.map((s, i) => {
    for (let dy = 0; dy < s.size; dy++) {
      for (let dx = 0; dx < s.size; dx++) {
        const x = s.x + dx, y = s.y + dy;
        if (x >= 0 && y >= 0 && x < N && y < N) cellOwner[y * N + x] = i;
      }
    }
    const maxHp = structureHp(s);
    return { ...s, idx: i, hp: maxHp, maxHp, cd: 0 };
  });
  const keep = structs.find((s) => s.type === 'keep');
  const keepCx = keep.x * 2 + keep.size - 1; // удвоенный центр, чтобы считать целыми
  const keepCy = keep.y * 2 + keep.size - 1;

  // ---------- карта расстояний до замка ----------
  let dist = null;
  const cellCost = (i) => {
    const o = cellOwner[i];
    if (o < 0 || structs[o].hp <= 0) return 1;
    return 1 + Math.ceil(structs[o].hp / BATTLE.costPerHp);
  };
  function buildDistance() {
    dist = new Int32Array(N * N).fill(0x3fffffff);
    const buckets = [[]];
    for (let y = keep.y; y < keep.y + keep.size; y++) {
      for (let x = keep.x; x < keep.x + keep.size; x++) {
        dist[y * N + x] = 0;
        buckets[0].push(y * N + x);
      }
    }
    for (let d = 0; d < buckets.length; d++) {
      const list = buckets[d];
      if (!list) continue;
      for (const i of list) {
        if (dist[i] !== d) continue;
        const x = i % N, y = (i - x) / N;
        for (let j = 0; j < 4; j++) {
          const nx = x + DIRS[j][0], ny = y + DIRS[j][1];
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
          const ni = ny * N + nx;
          const nd = d + cellCost(ni);
          if (nd < dist[ni]) {
            dist[ni] = nd;
            (buckets[nd] ||= []).push(ni);
          }
        }
      }
    }
  }
  buildDistance();

  // ---------- войска ----------
  const units = [];
  const spawn = (team, type, x, y) => units.push({ id: units.length, team, type, x, y, hp: BATTLE_UNITS[type].hp, cd: 0, move: 0 });
  let k = 0;
  for (const type of Object.keys(BATTLE_UNITS)) {
    for (let n = 0; n < (input.attackers[type] || 0); n++) {
      const t = 1 + rng.int(N - 2);
      const depth = k++ % 2;
      const [x, y] = side === 'north' ? [t, depth] : side === 'south' ? [t, N - 1 - depth] : side === 'west' ? [depth, t] : [N - 1 - depth, t];
      spawn('a', type, x, y);
    }
  }
  // Гарнизон — во дворе: ближайшие к замку свободные клетки, до которых можно дойти,
  // не проходя сквозь постройки, то есть внутри стен.
  const yard = [];
  {
    const seen = new Uint8Array(N * N);
    const queue = [];
    for (let y = keep.y; y < keep.y + keep.size; y++) for (let x = keep.x; x < keep.x + keep.size; x++) { seen[y * N + x] = 1; queue.push(y * N + x); }
    for (let qi = 0; qi < queue.length && yard.length < 400; qi++) {
      const i = queue[qi];
      const x = i % N, y = (i - x) / N;
      for (let j = 0; j < 4; j++) {
        const nx = x + DIRS[j][0], ny = y + DIRS[j][1];
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const ni = ny * N + nx;
        if (seen[ni] || cellOwner[ni] >= 0) continue;
        seen[ni] = 1;
        queue.push(ni);
        yard.push([nx, ny]);
      }
    }
  }
  let yi = 0;
  for (const type of Object.keys(BATTLE_UNITS)) {
    if (BATTLE_UNITS[type].structuresOnly) continue; // таран не защищает
    for (let n = 0; n < (input.defenders[type] || 0); n++) {
      const [x, y] = yard.length ? yard[yi++ % yard.length] : [Math.max(0, keep.x - 1), keep.y];
      spawn('d', type, x, y);
    }
  }
  const startUnits = replay ? units.map(({ id, team, type, x, y, hp }) => ({ id, team, type, x, y, hp })) : null;

  // ---------- шаги ----------
  const hungerMul = input.hungry ? 100 - BATTLE.hungryPenaltyPct : 100;
  const log = [];
  let breached = false;
  let keepFallen = false;
  let step = 0;
  const d2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);

  const hasWall = structs.some((s) => s.type === 'wall' || s.type === 'gate');
  function damage(attacker, targetType) {
    const d = BATTLE_UNITS[attacker.type];
    let dmg = d.atk;
    const mult = d.vs?.[targetType];
    if (mult) dmg = Math.floor((dmg * mult) / 100);
    if (attacker.team === 'a' && d.ranged && targetType !== 'structure' && hasWall && !breached) {
      dmg = Math.floor((dmg * (100 - BATTLE.coverPct)) / 100);
    }
    if (attacker.team === 'd') dmg = Math.floor((dmg * hungerMul) / 100);
    return Math.max(1, Math.floor((dmg * (90 + rng.int(21))) / 100));
  }

  function nearestEnemy(team, x, y, maxR2) {
    let best = null, bd = maxR2 + 1;
    for (const e of units) {
      if (e.team === team || e.hp <= 0) continue;
      const dd = d2(x, y, e.x, e.y);
      if (dd < bd) { bd = dd; best = e; }
    }
    return best;
  }

  function hitStructure(u, s) {
    s.hp = Math.max(0, s.hp - damage(u, 'structure'));
    if (replay) log.push(['hit', step, u.id, `s${s.idx}`, s.hp]);
    if (s.hp === 0) {
      if (s.type === 'wall' || s.type === 'gate') breached = true;
      if (s.type === 'keep') keepFallen = true;
      buildDistance();
    }
  }

  const walkable = (x, y) => {
    if (x < 0 || y < 0 || x >= N || y >= N) return false;
    const o = cellOwner[y * N + x];
    return o < 0 || structs[o].hp <= 0;
  };

  for (step = 1; step <= BATTLE.maxSteps; step++) {
    // Башни стреляют сами.
    for (const s of structs) {
      if (s.type !== 'tower' || s.hp <= 0) continue;
      if (s.cd > 0) { s.cd--; continue; }
      const t = nearestEnemy('d', s.x + 1, s.y + 1, TOWER.range2);
      if (!t) continue;
      t.hp -= Math.floor((TOWER.atk * (9 + (s.level || 1)) * (90 + rng.int(21))) / 1000);
      s.cd = TOWER.cd;
      if (replay) log.push(['hit', step, `s${s.idx}`, t.id, Math.max(0, t.hp)]);
    }
    for (const u of units) {
      if (u.hp <= 0) continue;
      const d = BATTLE_UNITS[u.type];
      if (u.cd > 0) u.cd--;
      if (u.move > 0) u.move--;
      // Бить воина в досягаемости (таран бьёт только постройки).
      if (!d.structuresOnly) {
        const t = nearestEnemy(u.team, u.x, u.y, d.range2);
        if (t) {
          if (u.cd === 0) {
            t.hp -= damage(u, t.type);
            u.cd = d.cd;
            if (replay) log.push(['hit', step, u.id, t.id, Math.max(0, t.hp)]);
          }
          continue;
        }
      }
      if (u.move > 0) continue;
      if (u.team === 'a') {
        // Шаг к замку по карте расстояний; упёрся в постройку — ломает её.
        let best = -1, bd = dist[u.y * N + u.x];
        for (const [dx, dy] of DIRS) {
          const nx = u.x + dx, ny = u.y + dy;
          if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
          if (dx && dy && (!walkable(u.x + dx, u.y) || !walkable(u.x, u.y + dy))) continue; // не срезать угол сквозь стену
          const nd = dist[ny * N + nx];
          if (nd < bd) { bd = nd; best = ny * N + nx; }
        }
        if (best < 0) continue;
        const o = cellOwner[best];
        if (o >= 0 && structs[o].hp > 0) {
          if (u.cd === 0) { hitStructure(u, structs[o]); u.cd = d.cd; }
        } else {
          u.x = best % N; u.y = (best - u.x) / N;
          u.move = d.move;
          if (replay) log.push(['move', step, u.id, u.x, u.y]);
        }
      } else {
        // Гарнизон выходит навстречу тем, кто подошёл к замку.
        const t = nearestEnemy('d', u.x, u.y, 4 * N * N);
        if (!t || d2(t.x * 2, t.y * 2, keepCx, keepCy) > BATTLE.sortieR2 * 4) continue;
        let bx = u.x, by = u.y, bd = d2(u.x, u.y, t.x, t.y);
        for (const [dx, dy] of DIRS) {
          const nx = u.x + dx, ny = u.y + dy;
          if (!walkable(nx, ny)) continue;
          if (dx && dy && (!walkable(u.x + dx, u.y) || !walkable(u.x, u.y + dy))) continue;
          const nd = d2(nx, ny, t.x, t.y);
          if (nd < bd) { bd = nd; bx = nx; by = ny; }
        }
        if (bx !== u.x || by !== u.y) {
          u.x = bx; u.y = by; u.move = d.move;
          if (replay) log.push(['move', step, u.id, u.x, u.y]);
        }
      }
    }
    if (keepFallen || !units.some((u) => u.team === 'a' && u.hp > 0)) break;
  }

  const count = (team) => {
    const c = {};
    for (const u of units) if (u.team === team && u.hp > 0) c[u.type] = (c[u.type] || 0) + 1;
    return c;
  };
  const survivors = { attackers: count('a'), defenders: count('d') };
  const fallen = {};
  const killed = {};
  for (const [t, n] of Object.entries(input.defenders)) {
    if (BATTLE_UNITS[t]?.structuresOnly) continue;
    if (n - (survivors.defenders[t] || 0) > 0) fallen[t] = n - (survivors.defenders[t] || 0);
  }
  for (const [t, n] of Object.entries(input.attackers)) {
    if (n - (survivors.attackers[t] || 0) > 0) killed[t] = n - (survivors.attackers[t] || 0);
  }
  const left = Object.values(survivors.attackers).reduce((a, b) => a + b, 0);
  const result = keepFallen ? 'sacked' : left > 0 ? 'withdrew' : breached ? 'held' : 'repelled';
  const record = {
    input: { ...input, side },
    result,
    breached,
    survivors,
    fallen,
    killed,
    destroyed: structs.filter((s) => s.hp <= 0).map((s) => s.id),
    steps: Math.min(step, BATTLE.maxSteps),
  };
  record.fingerprint = fingerprint(record);
  if (replay) {
    record.replay = {
      stepSeconds: BATTLE.stepSeconds,
      units: startUnits,
      structures: structs.map((s) => ({ ref: `s${s.idx}`, id: s.id, type: s.type, x: s.x, y: s.y, size: s.size, hp: s.maxHp })),
      // Действия по шагам: ['move', шаг, воин, x, y] и ['hit', шаг, кто, кого, остаток прочности].
      events: log,
    };
  }
  return record;
}

function structureHp(s) {
  const base = STRUCTURE_HP[s.type] ?? STRUCTURE_HP.building;
  return Math.floor((base * (9 + (s.level || 1))) / 10); // +10% прочности за уровень [пример]
}

export const RESULT_NAMES = {
  repelled: 'Отбили, стена цела',
  held: 'Отбили после пролома',
  sacked: 'Главный замок пал',
  withdrew: 'Враг отступил',
};
