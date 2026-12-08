// Предсказуемая случайность: из одного и того же зерна всегда выходит
// один и тот же ряд чисел, поэтому один и тот же бой даёт одну и ту же запись.

export function hashString(str) {
  // FNV-1a, 32 бита
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

// mulberry32: целое число от 0 до n - 1
export function makeRng(seed) {
  let a = seed >>> 0;
  function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  return { int: (n) => next() % n };
}

// Отпечаток записи: одинаковые записи дают одинаковый отпечаток.
export function fingerprint(obj) {
  return hashString(stableStringify(obj)).toString(16).padStart(8, '0');
}

export function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }
  return JSON.stringify(v);
}
