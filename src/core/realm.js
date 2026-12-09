// Карта государства: замки игроков, лагеря, месторождения, крепости разбойников, походы и кланы.
// Здесь только правила; время и замки даёт World (game.js) через объект ctx:
//   ctx.castle(id)      — состояние замка, доведённое до текущего шага карты
//   ctx.emit(id, events) — сообщить игроку о событиях
import {
  REALM, CAMP, DEPOSIT, FORT, MARCH, PVP, SCOUT, CLAN, RELOCATE, VALUE, TICK_SECONDS, TICKS_PER_HOUR, UNITS,
} from './config.js';
import { UNIT_TYPES } from './units.js';
import { makeRng, hashString } from './rng.js';
import { simulateBattle, SIDES } from './battle.js';
import {
  sendArmy, returnArmy, sufferAttack, keepBattle, helpQueue, payGold, note, might, marchesMax, hasShield,
  keepLevel, armyPower, protectedAmount, defenseUsed10, rewardFactor,
} from './castle.js';

export const REALM_VERSION = 1;
const N = REALM.size;
const powerOf = (army) => UNIT_TYPES.reduce((s, t) => s + UNITS[t].power * (army[t] || 0), 0);
const hours = (h) => Math.round(h * TICKS_PER_HOUR);

export function newRealm(seed = 'realm') {
  const realm = {
    version: REALM_VERSION, seed, tick: 0, seq: 0, sites: {}, marches: [], clans: {}, memberOf: {},
    rallies: [], reports: {}, campAcc: 0, fortsBack: [], moved: {},
  };
  for (let i = 0; i < REALM.camps; i++) spawn(realm, 'camp');
  for (let i = 0; i < REALM.deposits; i++) spawn(realm, 'deposit');
  for (let i = 0; i < REALM.forts; i++) spawn(realm, 'fort', null, Math.max(1, Math.round(((i + 1) * FORT.maxLevel) / REALM.forts)));
  return realm;
}

const rngFor = (realm) => makeRng(hashString(`${realm.seed}:${realm.seq}`));
const nextId = (realm, p) => `${p}${++realm.seq}`;
const list = (realm, kind) => Object.values(realm.sites).filter((s) => s.kind === kind);
const dist = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Уровень зоны: карта делится на равные по площади кольца, к центру богаче и опаснее [пример]. */
export function zoneLevel(x, y, max = REALM.maxCampLevel) {
  const c = (N - 1) / 2;
  const d = Math.max(Math.abs(x - c), Math.abs(y - c)) / (N / 2);
  return Math.max(1, Math.min(max, max - Math.floor(d * d * max)));
}

function freeAt(realm, x, y, gap = 1) {
  if (x < 3 || y < 3 || x >= N - 3 || y >= N - 3) return false;
  return !Object.values(realm.sites).some((s) => dist(s, { x, y }) <= gap); // между объектами хотя бы клетка
}

function spot(realm, test) {
  const rng = rngFor(realm);
  for (let i = 0; i < 400; i++) {
    const x = 1 + rng.int(N - 2), y = 1 + rng.int(N - 2);
    if (freeAt(realm, x, y) && (!test || test(x, y, i))) return { x, y };
  }
  return null;
}

function spawn(realm, kind, near = null, level = null) {
  const p = spot(realm, near ? (x, y) => dist(near, { x, y }) <= REALM.startRadius : null);
  if (!p) return null;
  const id = nextId(realm, kind[0]);
  const site = { id, kind, x: p.x, y: p.y, level: level ?? zoneLevel(p.x, p.y) };
  if (kind === 'deposit') {
    site.res = DEPOSIT.kinds[rngFor(realm).int(DEPOSIT.kinds.length)];
    site.stock = DEPOSIT.stockValue * site.level; // в золоте
  }
  realm.sites[id] = site;
  realm.seq++;
  return site;
}

/** Новый замок встаёт на окраине, подальше от соседей; рядом появляются его первые лагеря и месторождение. */
export function settle(realm, castleId, name) {
  if (siteOf(realm, castleId)) return siteOf(realm, castleId);
  const far = (x, y, i) => (i > 200 || zoneLevel(x, y) === 1) && !list(realm, 'castle').some((s) => dist(s, { x, y }) < REALM.castleGap);
  const p = spot(realm, far) || spot(realm);
  const site = { id: nextId(realm, 'k'), kind: 'castle', x: p.x, y: p.y, level: 1, castleId, name };
  realm.sites[site.id] = site;
  for (let i = 0; i < REALM.startCamps; i++) spawn(realm, 'camp', site, 1);
  for (let i = 0; i < REALM.startDeposits; i++) spawn(realm, 'deposit', site, 1);
  return site;
}

export const siteOf = (realm, castleId) => Object.values(realm.sites).find((s) => s.kind === 'castle' && s.castleId === castleId) || null;

/** Стража лагеря или крепости: копейщики и лучники на заданную силу. */
export function guardOf(site) {
  const power = site.kind === 'fort' ? FORT.powerPerLevel * site.level : CAMP.powerPerLevel * site.level;
  const archers = Math.floor((power * 0.35) / UNITS.archer.power);
  const spearmen = Math.max(1, Math.round((power - archers * UNITS.archer.power) / UNITS.spearman.power));
  return { spearman: spearmen, archer: archers, knight: 0, ram: 0 };
}

function lootOf(value) {
  const out = {};
  for (const [r, share] of Object.entries(CAMP.lootSplit)) out[r] = Math.floor((value * share) / VALUE[r]);
  return out;
}

const travelTicks = (a, b) => Math.max(6, Math.ceil((dist(a, b) * MARCH.secondsPerTile) / TICK_SECONDS));
const sideFrom = (from, to) => (Math.abs(from.x - to.x) > Math.abs(from.y - to.y) ? (from.x < to.x ? 'west' : 'east') : (from.y < to.y ? 'north' : 'south'));

// ---------- ход времени ----------

/** Ближайшее событие карты не позже toTick, или null. */
export function nextEventTick(realm, toTick) {
  let t = Infinity;
  for (const m of realm.marches) t = Math.min(t, m.nextTick);
  for (const r of realm.rallies) t = Math.min(t, r.launchTick);
  return t <= toTick ? t : null;
}

/** Довести карту до шага tick: появление лагерей, возврат крепостей. Походы решает resolveDue. */
export function advanceRealm(realm, tick) {
  const castles = list(realm, 'castle').length;
  const cap = REALM.camps + REALM.campsPerCastle * castles;
  realm.campAcc += (tick - realm.tick) * TICK_SECONDS * castles;
  while (realm.campAcc >= REALM.campSeconds) {
    realm.campAcc -= REALM.campSeconds;
    if (list(realm, 'camp').length < cap) spawn(realm, 'camp');
  }
  if (list(realm, 'camp').length >= cap) realm.campAcc = Math.min(realm.campAcc, REALM.campSeconds);
  realm.fortsBack = realm.fortsBack.filter((f) => (f.tick <= tick ? (spawn(realm, 'fort', null, f.level), false) : true));
  realm.tick = tick;
}

/** Решить все события карты, наступившие к шагу realm.tick. */
export function resolveDue(realm, ctx) {
  for (let guard = 0; guard < 1000; guard++) {
    const rally = realm.rallies.find((r) => r.launchTick <= realm.tick);
    if (rally) { launchRally(realm, ctx, rally); continue; }
    const m = realm.marches.filter((x) => x.nextTick <= realm.tick).sort((a, b) => a.nextTick - b.nextTick)[0];
    if (!m) return;
    if (m.phase === 'out') arrive(realm, ctx, m);
    else if (m.phase === 'work') { m.phase = 'back'; m.nextTick = realm.tick + m.travel; }
    else comeHome(realm, ctx, m);
  }
}

function report(realm, castleId, text, extra = {}) {
  const r = (realm.reports[castleId] ||= []);
  r.push({ tick: realm.tick, text, ...extra });
  if (r.length > 20) r.splice(0, r.length - 20);
}

function turnBack(realm, m, text, loot = {}) {
  m.phase = 'back';
  m.nextTick = realm.tick + m.travel;
  m.result = text;
  m.loot = loot;
}

function arrive(realm, ctx, m) {
  const site = realm.sites[m.target];
  const home = ctx.castle(m.castleId);
  if (m.kind === 'scout') {
    report(realm, m.castleId, site ? scoutText(ctx, site) : 'Разведчик никого не нашёл: цель исчезла', { site: m.target });
    realm.marches.splice(realm.marches.indexOf(m), 1);
    ctx.emit(m.castleId, note(home, 'scout', 'Разведчик вернулся с донесением'));
    return;
  }
  if (!site) return turnBack(realm, m, 'Цель исчезла, отряд возвращается');
  if (site.kind === 'deposit') {
    const carry = powerOf(m.army) * MARCH.carryPerPower; // в золоте
    const take = Math.min(carry, site.stock);
    site.stock -= take;
    m.loot = { [site.res]: Math.floor(take / VALUE[site.res]) };
    m.result = 'Отряд вернулся с месторождения';
    m.phase = 'work';
    m.nextTick = realm.tick + Math.round((DEPOSIT.gatherMinutes * 60) / TICK_SECONDS);
    if (site.stock <= 0) { delete realm.sites[site.id]; spawn(realm, 'deposit'); }
    return;
  }
  const seed = hashString(`${realm.seed}:${m.id}:${realm.tick}`);
  const side = sideFrom(realm.sites[m.from] || site, site);
  if (site.kind === 'camp' || site.kind === 'fort') {
    const record = simulateBattle({
      seed, side: SIDES.includes(side) ? side : 'north', land: 44,
      structures: [{ id: 'camp', type: 'keep', x: 20, y: 20, size: 4, level: Math.min(6, site.level) }],
      attackers: m.army, defenders: guardOf(site), hungry: false,
    });
    const won = record.result === 'sacked';
    const name = site.kind === 'camp' ? `лагерь ${site.level}-го уровня` : `крепость разбойников ${site.level}-го уровня`;
    m.survivors = { ...record.survivors.attackers };
    const battle = { id: `${m.castleId}-m${m.id}`, n: home.attacksN++, kind: 'raid', target: { kind: site.kind, level: site.level }, doctrine: null, reach: won ? 1 : 0, loot: {}, reward: 0, ruined: [], wounded: {}, threat: { before: home.threat, after: home.threat }, record };
    if (won) {
      const value = site.kind === 'camp' ? CAMP.lootValue * site.level : FORT.lootValue * site.level;
      const carry = powerOf(m.survivors) * MARCH.carryPerPower * MARCH.plunderFactor;
      m.loot = lootOf(Math.min(value, carry) * rewardFactor(home)); // Ратное дело: больше добыча набегов
      battle.loot = m.loot;
      delete realm.sites[site.id]; // разбитый лагерь сам не возвращается [пример]
      if (site.kind === 'fort') realm.fortsBack.push({ tick: realm.tick + hours(FORT.respawnHours), level: site.level });
      m.result = `Взят ${name}`;
    } else {
      m.result = `Отряд разбит: ${name} устоял`;
    }
    keepBattle(home, battle);
    return turnBack(realm, m, m.result, m.loot || {});
  }
  // Замок другого игрока.
  const victim = ctx.castle(site.castleId);
  if (hasShield(victim)) return turnBack(realm, m, `${site.name} под щитом, отряд возвращается`);
  const carry = powerOf(m.army) * MARCH.carryPerPower * MARCH.plunderFactor;
  const weaker = might(victim) * PVP.shameRatio < might(home);
  const res = sufferAttack(victim, { attackers: m.army, seed, side, by: { id: m.castleId, name: home.name }, carryValue: carry });
  ctx.emit(site.castleId, res.events);
  m.survivors = { ...res.record.survivors.attackers };
  keepBattle(home, {
    id: res.battleId, n: home.attacksN++, kind: 'raid', target: { kind: 'castle', name: site.name }, doctrine: null,
    reach: res.reach, loot: res.loot, reward: 0, ruined: [], wounded: {}, threat: { before: home.threat, after: home.threat }, record: res.record,
  });
  if (weaker) home.shameUntil = home.tick + hours(PVP.shameHours);
  turnBack(realm, m, res.reach > 0 ? `Отряд добрался до запасов: ${site.name}` : `Нападение отбито: ${site.name}`, res.loot);
  if (weaker) m.result += '. Метка позора: противник слабее в десять раз';
}

function comeHome(realm, ctx, m) {
  realm.marches.splice(realm.marches.indexOf(m), 1);
  const shares = m.parts || [{ castleId: m.castleId, army: m.army }];
  const total = powerOf(m.army) || 1;
  for (const part of shares) {
    const home = ctx.castle(part.castleId);
    if (!home) continue;
    const k = powerOf(part.army) / total;
    // Уцелевшие и добыча делятся по вкладу мощи.
    const back = {}, loot = {};
    for (const t of UNIT_TYPES) back[t] = m.survivors ? Math.round(((m.survivors[t] || 0) * (part.army[t] || 0)) / Math.max(1, m.army[t] || 0)) : part.army[t] || 0;
    for (const [r, n] of Object.entries(m.loot || {})) loot[r] = Math.floor(n * k);
    ctx.emit(part.castleId, returnArmy(home, part.army, back, loot, m.result || 'Отряд вернулся'));
    report(realm, part.castleId, m.result || 'Отряд вернулся', { loot });
  }
}

function scoutText(ctx, site) {
  if (site.kind === 'castle') {
    const c = ctx.castle(site.castleId);
    const open = ['gold', 'wood', 'stone', 'bread'].map((r) => Math.max(0, Math.floor((c.storage[r] - protectedAmount(c)) / 1000)));
    return `${site.name}: замок ${keepLevel(c)}-го уровня, войско дома мощью ${armyPower(c)}, оборона ${Math.round(defenseUsed10(c) / 10)} очков${hasShield(c) ? ', под щитом' : ''}. Не укрыто: золото ${open[0]}, дерево ${open[1]}, камень ${open[2]}, хлеб ${open[3]}`;
  }
  if (site.kind === 'deposit') return `Месторождение ${site.level}-го уровня: запас на ${Math.floor(site.stock)} золота`;
  const g = guardOf(site);
  return `${site.kind === 'camp' ? 'Лагерь' : 'Крепость разбойников'} ${site.level}-го уровня: копейщиков ${g.spearman}, лучников ${g.archer}`;
}

// ---------- приказы ----------

export const REALM_ORDERS = new Set([
  'march', 'recall', 'scout', 'relocate', 'clan_create', 'clan_join', 'clan_leave', 'help_ask', 'clan_help', 'rally_open', 'rally_join',
]);

/** Приказ карты. Возвращает { ok, error?, events }. */
export function realmOrder(realm, ctx, castleId, order) {
  const home = ctx.castle(castleId);
  const me = siteOf(realm, castleId);
  if (!home || !me) return { ok: false, error: 'Замка нет на карте' };
  const fn = HANDLERS[order?.type];
  const error = fn ? fn(realm, ctx, home, me, order) : 'Неизвестный приказ';
  return error ? { ok: false, error } : { ok: true, events: [] };
}

const myMarches = (realm, castleId) => realm.marches.filter((m) => m.kind !== 'scout' && (m.castleId === castleId || m.parts?.some((p) => p.castleId === castleId))).length
  + realm.rallies.filter((r) => r.parts.some((p) => p.castleId === castleId)).length;

const HANDLERS = {
  march(realm, ctx, home, me, order) {
    const site = realm.sites[order.target];
    if (!site || site.id === me.id) return 'Такой цели на карте нет';
    if (site.kind === 'fort') return 'Крепость разбойников берётся только сбором клана';
    if (site.kind === 'castle') {
      const victim = ctx.castle(site.castleId);
      if (realm.memberOf[site.castleId] && realm.memberOf[site.castleId] === realm.memberOf[home.id]) return 'На соклановца нападать нельзя';
      if (hasShield(victim)) return 'Этот замок под щитом';
    }
    if (myMarches(realm, home.id) >= marchesMax(home)) return `Походов одновременно не больше ${marchesMax(home)}`;
    const err = sendArmy(home, order.army);
    if (err) return err;
    if (site.kind === 'castle') home.shieldUntil = Math.min(home.shieldUntil, home.tick); // напал — щит снят
    const army = Object.fromEntries(UNIT_TYPES.map((t) => [t, order.army[t] || 0]));
    const travel = travelTicks(me, site);
    realm.marches.push({ id: nextId(realm, 'm'), kind: 'march', castleId: home.id, from: me.id, target: site.id, army, phase: 'out', travel, nextTick: realm.tick + travel });
    return null;
  },

  recall(realm, _ctx, home, _me, order) {
    const m = realm.marches.find((x) => x.id === order.marchId && x.castleId === home.id && x.phase === 'out' && x.kind === 'march');
    if (!m) return 'Этот отряд уже не вернуть';
    const gone = m.travel - (m.nextTick - realm.tick);
    m.phase = 'back';
    m.nextTick = realm.tick + Math.max(1, gone);
    m.result = 'Отряд отозван';
    return null;
  },

  scout(realm, _ctx, home, me, order) {
    const site = realm.sites[order.target];
    if (!site || site.id === me.id) return 'Такой цели на карте нет';
    if (!payGold(home, SCOUT.goldPerLevel * site.level)) return `Разведка стоит ${SCOUT.goldPerLevel * site.level} золота`;
    const travel = travelTicks(me, site);
    realm.marches.push({ id: nextId(realm, 'm'), kind: 'scout', castleId: home.id, from: me.id, target: site.id, army: {}, phase: 'out', travel, nextTick: realm.tick + travel });
    return null;
  },

  relocate(realm, _ctx, home, me, order) {
    const { x, y } = order;
    if (!Number.isInteger(x) || !Number.isInteger(y) || !freeAt(realm, x, y)) return 'Сюда замок не перенести: место занято или за краем карты';
    if (myMarches(realm, home.id)) return 'Сначала дождитесь отрядов из походов';
    if (realm.moved[home.id] > realm.tick - hours(RELOCATE.cooldownHours)) return `Замок переносится не чаще раза в ${RELOCATE.cooldownHours} часа`;
    me.x = x; me.y = y;
    realm.moved[home.id] = realm.tick;
    return null;
  },

  clan_create(realm, _ctx, home, _me, order) {
    const name = String(order.name || '').trim().slice(0, 24);
    if (name.length < 3) return 'Название клана — от трёх букв';
    if (realm.memberOf[home.id]) return 'Вы уже в клане';
    if (Object.values(realm.clans).some((c) => c.name.toLowerCase() === name.toLowerCase())) return 'Такой клан уже есть';
    if (!payGold(home, CLAN.createGold)) return `Основать клан стоит ${CLAN.createGold} золота`;
    const id = nextId(realm, 'c');
    realm.clans[id] = { id, name, leader: home.id, members: [home.id], asks: [] };
    realm.memberOf[home.id] = id;
    return null;
  },

  clan_join(realm, _ctx, home, _me, order) {
    const clan = realm.clans[order.clanId];
    if (!clan) return 'Такого клана нет';
    if (realm.memberOf[home.id]) return 'Вы уже в клане';
    if (clan.members.length >= CLAN.maxMembers) return `В клане не больше ${CLAN.maxMembers} человек`;
    clan.members.push(home.id);
    realm.memberOf[home.id] = clan.id;
    return null;
  },

  clan_leave(realm, _ctx, home) {
    const clan = realm.clans[realm.memberOf[home.id]];
    if (!clan) return 'Вы не в клане';
    if (realm.rallies.some((r) => r.parts.some((p) => p.castleId === home.id))) return 'Сначала дождитесь конца сбора';
    clan.members = clan.members.filter((m) => m !== home.id);
    clan.asks = clan.asks.filter((a) => a.castleId !== home.id);
    delete realm.memberOf[home.id];
    if (!clan.members.length) delete realm.clans[clan.id];
    else if (clan.leader === home.id) clan.leader = clan.members[0];
    return null;
  },

  // Попросить помощи клана со стройкой.
  help_ask(realm, _ctx, home, _me, order) {
    const clan = realm.clans[realm.memberOf[home.id]];
    if (!clan) return 'Вы не в клане';
    const q = home.queue.find((x) => x.id === order.queueId && x.endTick != null);
    if (!q) return 'Помощь просят на стройку, которая уже идёт';
    if (clan.asks.some((a) => a.castleId === home.id && a.queueId === q.id)) return 'Помощь уже запрошена';
    clan.asks.push({ castleId: home.id, queueId: q.id, name: home.name });
    return null;
  },

  // Помочь всем соклановцам разом.
  clan_help(realm, ctx, home) {
    const clan = realm.clans[realm.memberOf[home.id]];
    if (!clan) return 'Вы не в клане';
    let done = 0;
    clan.asks = clan.asks.filter((a) => {
      const c = ctx.castle(a.castleId);
      const q = c?.queue.find((x) => x.id === a.queueId);
      if (!q) return false; // стройка кончилась
      if (a.castleId !== home.id && helpQueue(c, a.queueId, home.id)) done++;
      return (q.helpers?.length || 0) < CLAN.helpsMax;
    });
    return done ? null : 'Сейчас помогать некому';
  },

  // Сбор клана на крепость разбойников.
  rally_open(realm, _ctx, home, me, order) {
    const clan = realm.clans[realm.memberOf[home.id]];
    if (!clan) return 'Сбор объявляют в клане';
    const site = realm.sites[order.target];
    if (!site || site.kind !== 'fort') return 'Сбор объявляют на крепость разбойников';
    if (realm.rallies.some((r) => r.clanId === clan.id)) return 'У клана уже идёт сбор';
    if (myMarches(realm, home.id) >= marchesMax(home)) return `Походов одновременно не больше ${marchesMax(home)}`;
    const minutes = Math.max(CLAN.rallyMinMinutes, Math.min(CLAN.rallyMaxMinutes, order.minutes | 0 || CLAN.rallyMinMinutes));
    const err = sendArmy(home, order.army);
    if (err) return err;
    const army = Object.fromEntries(UNIT_TYPES.map((t) => [t, order.army[t] || 0]));
    realm.rallies.push({ id: nextId(realm, 'r'), clanId: clan.id, leader: home.id, from: me.id, target: site.id, launchTick: realm.tick + Math.round((minutes * 60) / TICK_SECONDS), parts: [{ castleId: home.id, army }] });
    return null;
  },

  rally_join(realm, _ctx, home, _me, order) {
    const r = realm.rallies.find((x) => x.id === order.rallyId);
    if (!r || r.clanId !== realm.memberOf[home.id]) return 'Такого сбора в вашем клане нет';
    if (r.parts.some((p) => p.castleId === home.id)) return 'Вы уже в сборе';
    if (myMarches(realm, home.id) >= marchesMax(home)) return `Походов одновременно не больше ${marchesMax(home)}`;
    const err = sendArmy(home, order.army);
    if (err) return err;
    r.parts.push({ castleId: home.id, army: Object.fromEntries(UNIT_TYPES.map((t) => [t, order.army[t] || 0])) });
    return null;
  },
};

function launchRally(realm, _ctx, r) {
  realm.rallies.splice(realm.rallies.indexOf(r), 1);
  const army = Object.fromEntries(UNIT_TYPES.map((t) => [t, r.parts.reduce((s, p) => s + p.army[t], 0)]));
  const from = realm.sites[r.from], site = realm.sites[r.target];
  const travel = site && from ? travelTicks(from, site) : 6;
  const m = { id: nextId(realm, 'm'), kind: 'march', castleId: r.leader, from: r.from, target: r.target, army, parts: r.parts, phase: 'out', travel, nextTick: realm.tick + travel };
  realm.marches.push(m);
}

// ---------- что видит игрок ----------

export function realmView(realm, ctx, castleId, secondsPerTick = TICK_SECONDS) {
  const me = siteOf(realm, castleId);
  const myClan = realm.memberOf[castleId] || null;
  const secs = (t) => Math.max(0, Math.round((t - realm.tick) * secondsPerTick));
  const sites = Object.values(realm.sites).map((s) => {
    const o = { id: s.id, kind: s.kind, x: s.x, y: s.y, level: s.level };
    if (s.kind === 'castle') {
      const c = ctx.castle(s.castleId);
      const clan = realm.clans[realm.memberOf[s.castleId]];
      Object.assign(o, { name: s.name, level: keepLevel(c), mine: s.castleId === castleId, clan: clan ? { id: clan.id, name: clan.name } : null, shield: hasShield(c), shamed: c.shameUntil > c.tick });
    } else if (s.kind === 'deposit') {
      o.res = s.res;
    } else {
      o.guard = guardOf(s);
      o.power = powerOf(o.guard);
      o.lootValue = (s.kind === 'camp' ? CAMP.lootValue : FORT.lootValue) * s.level;
    }
    if (me) o.travelSeconds = Math.round(travelTicks(me, s) * secondsPerTick);
    return o;
  });
  const marchView = (m) => ({
    id: m.id, kind: m.kind, target: m.target, phase: m.phase, army: m.army, secondsLeft: secs(m.nextTick),
    totalSeconds: Math.round(m.travel * secondsPerTick), mine: m.castleId === castleId, rally: !!m.parts, result: m.result || null,
  });
  const clan = realm.clans[myClan];
  return {
    size: N,
    me: me ? { site: me.id, x: me.x, y: me.y } : null,
    sites,
    marches: realm.marches.filter((m) => m.castleId === castleId || m.parts?.some((p) => p.castleId === castleId)).map(marchView),
    // Чужой отряд виден, когда идёт на вас.
    incoming: realm.marches.filter((m) => m.kind === 'march' && m.phase === 'out' && me && m.target === me.id).map((m) => ({ id: m.id, from: realm.sites[m.from]?.name || '?', secondsLeft: secs(m.nextTick) })),
    reports: (realm.reports[castleId] || []).slice().reverse().map((r) => ({ ...r, secondsAgo: Math.round((realm.tick - r.tick) * secondsPerTick) })),
    clan: clan ? {
      id: clan.id, name: clan.name, leader: clan.leader === castleId,
      members: clan.members.map((id) => ({ name: ctx.castle(id)?.name || id, level: keepLevel(ctx.castle(id)), leader: id === clan.leader, me: id === castleId })),
      asks: clan.asks.filter((a) => a.castleId !== castleId).map((a) => ({ name: a.name })),
      rallies: realm.rallies.filter((r) => r.clanId === clan.id).map((r) => ({ id: r.id, target: r.target, secondsLeft: secs(r.launchTick), joined: r.parts.some((p) => p.castleId === castleId), power: r.parts.reduce((s, p) => s + powerOf(p.army), 0), people: r.parts.length })),
    } : null,
    clans: Object.values(realm.clans).map((c) => ({ id: c.id, name: c.name, members: c.members.length, max: CLAN.maxMembers })),
  };
}
