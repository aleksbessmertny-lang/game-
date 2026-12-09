// Один мир с замками игроков: общая часть для настоящего сервера и для
// пробного пульта, где «сервер» работает прямо в странице.
// Хранилище и способ доставки уведомлений передаются снаружи.
import { CASTLE_VERSION, newCastle, advance, applyOrder, castleView, recheckBattle, battleReplay, polygon } from './castle.js';
import { tickAt, secondsPerTick } from './clock.js';
import { MAX_CATCH_UP_TICKS } from './config.js';

export class World {
  /**
   * data: { castles: { [id]: { foundedAt, state } } }
   * speed: ускорение игрового времени
   * onEvents(castleId, events): кому сообщать о событиях (набег, бой, стройка)
   */
  constructor({ data, speed, now = () => Date.now(), onEvents = () => {} }) {
    this.data = data;
    this.data.castles ||= {};
    this.speed = speed;
    this.now = now;
    this.onEvents = onEvents;
  }

  createCastle(id, name) {
    const entry = { foundedAt: this.now(), state: newCastle(id, name) };
    this.data.castles[id] = entry;
    return entry;
  }

  /** Довести замок до текущего времени. Возвращает события. */
  catchUp(id) {
    let entry = this.data.castles[id];
    if (!entry) return [];
    // Замок старого устройства основывается заново (пока мир пробный).
    if (entry.state.version !== CASTLE_VERSION) entry = this.createCastle(id, entry.state.name);
    const target = tickAt(entry.foundedAt, this.now(), this.speed);
    // Дольше недели не досчитывается [пример].
    if (target - entry.state.tick > MAX_CATCH_UP_TICKS) entry.state.tick = target - MAX_CATCH_UP_TICKS;
    const events = advance(entry.state, target);
    if (events.length) this.onEvents(id, events);
    return events;
  }

  catchUpAll() {
    let changed = false;
    for (const id of Object.keys(this.data.castles)) {
      if (this.catchUp(id).length) changed = true;
    }
    return changed;
  }

  view(id) {
    this.catchUp(id);
    const entry = this.data.castles[id];
    return entry ? castleView(entry.state, secondsPerTick(this.speed)) : null;
  }

  order(id, order) {
    this.catchUp(id);
    const entry = this.data.castles[id];
    if (!entry) return { ok: false, error: 'Нет замка' };
    const res = applyOrder(entry.state, order);
    if (res.ok && res.events.length) this.onEvents(id, res.events);
    return res;
  }

  battle(id, battleId) {
    const b = this.data.castles[id]?.state.battles.find((x) => x.id === battleId);
    return b || null;
  }

  replay(id, battleId) {
    const entry = this.data.castles[id];
    return entry ? battleReplay(entry.state, battleId) : null;
  }

  /** Пробный штурм на полигоне: ничего не тратит и не меняет. */
  polygon(id, opts) {
    this.catchUp(id);
    const entry = this.data.castles[id];
    return entry ? polygon(entry.state, opts) : null;
  }

  recheck(id, battleId) {
    const entry = this.data.castles[id];
    return entry ? recheckBattle(entry.state, battleId) : null;
  }
}
