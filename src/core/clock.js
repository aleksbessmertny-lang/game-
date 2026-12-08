// Часы мира: сколько игровых шагов прошло с основания замка.
// speed — во сколько раз игровое время идёт быстрее настоящего
// (в срезе ускорено, чтобы проверять стройку и набеги за минуты).
import { TICK_SECONDS } from './config.js';

export function tickAt(foundedAtMs, nowMs, speed) {
  return Math.max(0, Math.floor(((nowMs - foundedAtMs) * speed) / 1000 / TICK_SECONDS));
}

export function secondsPerTick(speed) {
  return TICK_SECONDS / speed;
}
