// Один мир с замками игроков: общая часть для настоящего сервера и для
// пробного пульта, где «сервер» работает прямо в странице.
// Хранилище и способ доставки уведомлений передаются снаружи.
import { newCastle, advance, applyOrder, castleView, recheckBattle } from './castle.js';
import { tickAt, secondsPerTick } from './clock.js';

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
    const entry = this.data.castles[id];
    if (!entry) return [];
    const events = advance(entry.state, tickAt(entry.foundedAt, this.now(), this.speed));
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

  recheck(id, battleId) {
    const entry = this.data.castles[id];
    return entry ? recheckBattle(entry.state, battleId) : null;
  }
}
