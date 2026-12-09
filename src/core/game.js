// Один мир с замками игроков: общая часть для настоящего сервера и для
// пробного пульта, где «сервер» работает прямо в странице.
// Хранилище и способ доставки уведомлений передаются снаружи.
import { CASTLE_VERSION, newCastle, advance, applyOrder, castleView, recheckBattle, battleReplay, polygon } from './castle.js';
import { tickAt, secondsPerTick } from './clock.js';
import { REALM_VERSION, REALM_ORDERS, newRealm, settle, siteOf, nextEventTick, advanceRealm, resolveDue, realmOrder, realmView } from './realm.js';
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
    // Замки старого устройства основываются заново (пока мир пробный).
    for (const [id, entry] of Object.entries(this.data.castles)) {
      if (entry.state.version !== CASTLE_VERSION) this.data.castles[id] = { foundedAt: this.now(), state: newCastle(id, entry.state.name) };
    }
  }

  /** Карта государства; создаётся при первом обращении. */
  realm() {
    let realm = this.data.realm;
    if (!realm || realm.version !== REALM_VERSION) {
      realm = this.data.realm = { ...newRealm(`realm:${this.now()}`), foundedAt: this.now() };
      // Карта новая: все отряды дома, замки встают на неё заново.
      for (const [id, entry] of Object.entries(this.data.castles)) {
        const st = entry.state;
        if (st.away) for (const t of Object.keys(st.away)) { st.army[t] += st.away[t]; st.away[t] = 0; }
        entry.born = tickAt(realm.foundedAt, entry.foundedAt, this.speed) - 0;
        settle(realm, id, st.name);
      }
    }
    return realm;
  }

  ctx() {
    const realm = this.realm();
    return {
      castle: (id) => {
        const entry = this.data.castles[id];
        if (!entry) return null;
        this.advanceCastle(id, entry, realm.tick);
        return entry.state;
      },
      emit: (id, events) => { if (events?.length) this.onEvents(id, events); },
    };
  }

  /** Довести карту до текущего времени: походы решаются по порядку, замки участников доводятся до их шага. */
  sync() {
    const realm = this.realm();
    const target = tickAt(realm.foundedAt, this.now(), this.speed);
    if (target - realm.tick > MAX_CATCH_UP_TICKS) realm.tick = target - MAX_CATCH_UP_TICKS;
    for (let guard = 0; guard < 10000; guard++) {
      const t = nextEventTick(realm, target);
      if (t == null) break;
      advanceRealm(realm, Math.max(realm.tick, t));
      resolveDue(realm, this.ctx());
    }
    advanceRealm(realm, Math.max(realm.tick, target));
    return realm;
  }

  advanceCastle(id, entry, realmTick) {
    if (entry.born == null) entry.born = tickAt(this.realm().foundedAt, entry.foundedAt, this.speed);
    const target = realmTick - entry.born;
    // Дольше недели не досчитывается [пример].
    if (target - entry.state.tick > MAX_CATCH_UP_TICKS) entry.state.tick = target - MAX_CATCH_UP_TICKS;
    if (target <= entry.state.tick) return [];
    const events = advance(entry.state, target);
    if (events.length) this.onEvents(id, events);
    return events;
  }

  createCastle(id, name) {
    const realm = this.sync();
    realm.marches = realm.marches.filter((m) => m.castleId !== id && !m.parts?.some((p) => p.castleId === id));
    realm.rallies = realm.rallies.filter((r) => !r.parts.some((p) => p.castleId === id));
    const entry = { foundedAt: this.now(), born: realm.tick, state: newCastle(id, name) };
    this.data.castles[id] = entry;
    settle(realm, id, name);
    return entry;
  }

  /** Довести замок до текущего времени. Возвращает события. */
  catchUp(id) {
    let entry = this.data.castles[id];
    if (!entry) return [];
    // Замок старого устройства основывается заново (пока мир пробный).
    if (entry.state.version !== CASTLE_VERSION) entry = this.createCastle(id, entry.state.name);
    const realm = this.sync();
    if (!siteOf(realm, id)) settle(realm, id, entry.state.name);
    return this.advanceCastle(id, entry, realm.tick);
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
    if (REALM_ORDERS.has(order?.type)) return realmOrder(this.realm(), this.ctx(), id, order);
    const res = applyOrder(entry.state, order);
    if (res.ok && res.events.length) this.onEvents(id, res.events);
    return res;
  }

  /** Карта государства глазами игрока. */
  realmView(id) {
    this.catchUp(id);
    if (!this.data.castles[id]) return null;
    return realmView(this.realm(), this.ctx(), id, secondsPerTick(this.speed));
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
