// Замер темпа: эталонные боты играют N суток теми же приказами, что и человек.
// Запуск: npm run balance [-- суток]
import { newCastle, advance, keepLevel, residents, armyPower } from '../src/core/castle.js';
import { botVisit } from '../src/core/bot.js';
import { TICKS_PER_HOUR, KEEP_MAX_LEVEL } from '../src/core/config.js';

export const STYLES = {
  active: { name: 'Активный', everyMin: 20, awakeHours: 16 },
  calm: { name: 'Спокойный', everyMin: 180, awakeHours: 16 },
  rush: { name: 'Рывок', everyMin: 20, awakeHours: 16 },
};

/** Прогон одного бота. Возвращает часы до каждого уровня замка и итоги осад. */
export function runBot(style, days = 10, id = 'bot-' + style) {
  const s = newCastle(id, 'Бот');
  const st = STYLES[style];
  const levelHours = {};
  const sieges = { repelled: 0, held: 0, sacked: 0, withdrew: 0 };
  let seen = 0;
  const lost = {};
  const at = [];
  const stepTicks = (st.everyMin * TICKS_PER_HOUR) / 60;
  for (let tick = 0; tick <= days * 24 * TICKS_PER_HOUR; tick += stepTicks) {
    advance(s, tick);
    const hour = tick / TICKS_PER_HOUR;
    const L = keepLevel(s);
    for (let l = 2; l <= L; l++) if (!(l in levelHours)) levelHours[l] = Math.round(hour * 10) / 10;
    for (const b of s.battles) if (b.n > seen) { seen = b.n; const k = b.reach >= 1 ? 'sacked' : b.reach > 0 ? 'held' : 'repelled'; sieges[k]++; if (k !== 'repelled') at.push(Math.round(b.tick / TICKS_PER_HOUR)); for (const [r, n] of Object.entries(b.loot)) lost[r] = (lost[r] || 0) + n; }
    if (hour % 24 < st.awakeHours) botVisit(s, style);
  }
  return { style, levelHours, sieges, lost, at, residents: residents(s), power: armyPower(s), state: s };
}

/** Несколько прогонов на разных землях: средние часы до уровней. */
export function measure(style, days = 10, runs = 3) {
  const all = [];
  for (let i = 1; i <= runs; i++) all.push(runBot(style, days, `bot-${style}-${i}`));
  const avg = {};
  for (let l = 2; l <= KEEP_MAX_LEVEL; l++) {
    const xs = all.map((r) => r.levelHours[l]);
    avg[l] = xs.every((x) => x != null) ? Math.round(xs.reduce((a, b) => a + b, 0) / runs) : null;
  }
  const sieges = { repelled: 0, held: 0, sacked: 0 };
  for (const r of all) for (const k of Object.keys(sieges)) sieges[k] += r.sieges[k];
  return { style, avg, sieges, runs: all };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const days = Number(process.argv[2]) || 10;
  const runs = Number(process.argv[3]) || 3;
  console.log(`Час, на котором взят уровень замка (среднее по ${runs} землям, ${days} суток). Мерило примера: 6-й уровень на 93–111-м часу.`);
  for (const style of Object.keys(STYLES)) {
    const m = measure(style, days, runs);
    const row = [];
    for (let l = 2; l <= KEEP_MAX_LEVEL; l++) row.push(`${l}: ${m.avg[l] ?? '—'}`);
    const total = m.sieges.repelled + m.sieges.held + m.sieges.sacked || 1;
    const pct = (n) => Math.round((100 * n) / total) + '%';
    console.log(`${STYLES[style].name.padEnd(10)} ${row.join('  ')} | 6-й по землям: ${m.runs.map((r) => r.levelHours[6] ?? '—').join(', ')} | осады: враг не дошёл ${pct(m.sieges.repelled)}, добрался до запасов ${pct(m.sieges.held)}, замок пал ${pct(m.sieges.sacked)}`);
  }
}
