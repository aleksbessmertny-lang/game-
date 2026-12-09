// Местность поля замка и то, что из неё следует: угодья и подвоз.
// Лес и скалы лежат пятнами: 27 пятен леса по 12 шагов и 15 пятен скал по 7 [пример].
// Шаг — это 2 клетки, поэтому лес и скалы идут участками 2×2 [пример].
import { makeRng, hashString } from './rng.js';
import { FIELD, BUILDINGS, LAND, HAUL } from './config.js';

export const GRASS = 0, FOREST = 1, ROCK = 2;
const N = FIELD.size;
const STEPS = N / 2;
const cache = new Map();

/** Местность поля замка: Uint8Array N×N. Зависит только от имени замка, поэтому не хранится. */
export function terrainOf(castleId) {
  let t = cache.get(castleId);
  if (t) return t;
  const rng = makeRng(hashString(`terrain:${castleId}`));
  const steps = new Uint8Array(STEPS * STEPS);
  const c = STEPS / 2;
  const nearKeep = (x, y) => Math.abs(x - c + 0.5) < 4.5 && Math.abs(y - c + 0.5) < 4.5; // двор замка всегда чист: в нём помещается кольцо стен [задано заново]
  const blob = (kind, size) => {
    let x = rng.int(STEPS), y = rng.int(STEPS);
    for (let placed = 0, tries = 0; placed < size && tries < size * 8; tries++) {
      if (x >= 0 && y >= 0 && x < STEPS && y < STEPS && !nearKeep(x, y) && steps[y * STEPS + x] === GRASS) {
        steps[y * STEPS + x] = kind;
        placed++;
      }
      const d = rng.int(4);
      x = Math.max(0, Math.min(STEPS - 1, x + [1, -1, 0, 0][d]));
      y = Math.max(0, Math.min(STEPS - 1, y + [0, 0, 1, -1][d]));
    }
  };
  for (let i = 0; i < 27; i++) blob(FOREST, 12);
  for (let i = 0; i < 20; i++) blob(ROCK, 9);
  t = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) t[y * N + x] = steps[(y >> 1) * STEPS + (x >> 1)];
  if (cache.size > 2000) cache.clear();
  cache.set(castleId, t);
  return t;
}

/** Чем занята каждая клетка поля: -1 — свободна, иначе номер здания в списке. */
function occupancy(buildings) {
  const occ = new Int32Array(N * N).fill(-1);
  buildings.forEach((b, i) => {
    const s = BUILDINGS[b.type].size;
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) occ[(b.y + dy) * N + b.x + dx] = i;
  });
  return occ;
}

const NEED = { farm: GRASS, lumber: FOREST, quarry: ROCK, mine: ROCK };

/**
 * Множители угодий и подвоза для каждого здания, в процентах.
 * Угодья: u = max(0,5; min(1; n / n_ref)), где n — подходящие клетки в квадрате вокруг
 *   здания, до которых можно дойти, не пересекая стену, а n_ref — половина квадрата.
 * Подвоз: h = max(0,8; 1 − 0,01 × max(0; d − d0)), d — шаги телеги до склада или замка
 *   в обход стен, через ворота; шаг по дороге считается за две трети.
 */
export function landAndHaul(castleId, buildings) {
  const terrain = terrainOf(castleId);
  const occ = occupancy(buildings);
  const typeAt = (i) => (occ[i] < 0 ? null : buildings[occ[i]].type);
  const out = new Map();

  // Подвоз: одна волна от всех складов и замка сразу.
  const dist = new Int32Array(N * N).fill(0x3fffffff);
  const buckets = [[]];
  buildings.forEach((b) => {
    if ((b.type !== 'warehouse' && b.type !== 'keep') || b.level === 0) return;
    const s = BUILDINGS[b.type].size;
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) { const i = (b.y + dy) * N + b.x + dx; dist[i] = 0; buckets[0].push(i); }
  });
  const passable = (i) => {
    const t = typeAt(i);
    if (t === null) return terrain[i] !== ROCK;
    return t === 'gate' || t === 'road' || t === 'pit' || t === 'moat';
  };
  for (let d = 0; d < buckets.length; d++) {
    const list = buckets[d];
    if (!list) continue;
    for (const i of list) {
      if (dist[i] !== d) continue;
      const x = i % N, y = (i - x) / N;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= N || ny >= N) continue;
        const ni = ny * N + nx;
        const nd = d + (typeAt(ni) === 'road' ? 2 : 3);
        if (nd >= dist[ni]) continue;
        dist[ni] = nd; // до клетки дошли; дальше идём, только если она проходима
        if (passable(ni)) (buckets[nd] ||= []).push(ni);
      }
    }
  }

  buildings.forEach((b) => {
    const def = BUILDINGS[b.type];
    if (!def.produces) return;
    const s = def.size;
    // Подвоз.
    let best = 0x3fffffff;
    for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) best = Math.min(best, dist[(b.y + dy) * N + b.x + dx]);
    const stepsToStore = best / 3 / 2; // клетки → шаги
    const haul = best >= 0x3fffffff ? HAUL.min : Math.max(HAUL.min, 100 - HAUL.perStep * Math.max(0, Math.ceil(stepsToStore) - HAUL.freeSteps));
    // Угодья.
    let land = 100;
    if (b.type in NEED) {
      const R = LAND.radius;
      const x0 = Math.max(0, b.x - R), y0 = Math.max(0, b.y - R), x1 = Math.min(N - 1, b.x + s - 1 + R), y1 = Math.min(N - 1, b.y + s - 1 + R);
      const seen = new Uint8Array(N * N);
      const q = [];
      for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) { const i = (b.y + dy) * N + b.x + dx; seen[i] = 1; q.push(i); }
      let n = 0;
      for (let k = 0; k < q.length; k++) {
        const i = q[k], x = i % N, y = (i - x) / N;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < x0 || ny < y0 || nx > x1 || ny > y1) continue;
          const ni = ny * N + nx;
          if (seen[ni]) continue;
          seen[ni] = 1;
          const t = typeAt(ni);
          if (t === 'wall') continue; // стена отрезает землю
          q.push(ni);
          if (t === null && terrain[ni] === NEED[b.type]) n++;
        }
      }
      const square = (x1 - x0 + 1) * (y1 - y0 + 1) - s * s;
      land = Math.max(LAND.min, Math.min(100, Math.floor((100 * n) / Math.max(1, Math.floor(square * LAND.fill)))));
    }
    out.set(b.id, { land, haul, steps: best >= 0x3fffffff ? null : Math.ceil(stepsToStore) });
  });
  return out;
}

/** Местность своей земли строками для клиента: '.' трава, 'f' лес, 'r' скала. */
export function landRows(castleId, from, to) {
  const t = terrainOf(castleId);
  const rows = [];
  for (let y = from; y < to; y++) {
    let row = '';
    for (let x = from; x < to; x++) row += '.fr'[t[y * N + x]];
    rows.push(row);
  }
  return rows;
}
