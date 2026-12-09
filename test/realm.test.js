// Карта государства: лагеря, походы, нападения игроков, кланы.
import test from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../src/core/game.js';
import { zoneLevel, guardOf } from '../src/core/realm.js';
import { REALM, CAMP, PVP, TICKS_PER_HOUR } from '../src/core/config.js';

function world() {
  const clock = { t: 1_000_000 };
  const w = new World({ data: {}, speed: 1, now: () => clock.t });
  const pass = (hours) => { clock.t += hours * 3600 * 1000; w.catchUpAll(); };
  return { w, pass, clock };
}
const army = (spearman, archer = 0) => ({ spearman, archer, knight: 0, ram: 0 });
const give = (w, id, a) => Object.assign(w.data.castles[id].state.army, a);

test('зоны: к центру уровень выше, на окраине первый', () => {
  assert.equal(zoneLevel(1, 1), 1);
  assert.equal(zoneLevel(44, 44), REALM.maxCampLevel);
});

test('новый замок встаёт на окраине, рядом его лагеря и месторождение', () => {
  const { w } = world();
  w.createCastle('a', 'Замок А');
  const v = w.realmView('a');
  const me = v.sites.find((s) => s.mine);
  assert.equal(zoneLevel(me.x, me.y), 1);
  const near = v.sites.filter((s) => s.kind !== 'castle' && Math.max(Math.abs(s.x - me.x), Math.abs(s.y - me.y)) <= REALM.startRadius);
  assert.ok(near.filter((s) => s.kind === 'camp').length >= REALM.startCamps);
  assert.ok(near.some((s) => s.kind === 'deposit'));
});

test('набег на лагерь: отряд уходит, бьётся, возвращается с добычей; лагерь исчезает', () => {
  const { w, pass } = world();
  w.createCastle('a', 'Замок А');
  give(w, 'a', army(12, 6));
  const camp = w.realmView('a').sites.filter((s) => s.kind === 'camp' && s.level === 1).sort((x, y) => x.travelSeconds - y.travelSeconds)[0];
  const gold = w.view('a').storage.gold;
  assert.equal(w.order('a', { type: 'march', target: camp.id, army: army(12, 6) }).ok, true);
  assert.equal(w.view('a').army.soldiers, 0);
  assert.equal(w.view('a').army.away.spearman, 12);
  // Второй поход на первом уровне замка не отправить.
  give(w, 'a', army(1));
  assert.equal(w.order('a', { type: 'march', target: camp.id, army: army(1) }).ok, false);
  pass(1);
  const v = w.view('a');
  assert.equal(v.army.away.spearman, 0);
  assert.ok(v.army.soldiers >= 12);
  assert.ok(v.storage.gold > gold + CAMP.lootValue * 0.4, 'золото из лагеря пришло');
  assert.ok(!w.realmView('a').sites.some((s) => s.id === camp.id));
  assert.ok(v.battles.some((b) => b.kind === 'raid'));
  assert.ok(w.replay('a', v.battles.find((b) => b.kind === 'raid').id));
});

test('месторождение: отряд приносит столько, сколько унесёт', () => {
  const { w, pass } = world();
  w.createCastle('a', 'Замок А');
  give(w, 'a', army(10));
  const dep = w.realmView('a').sites.filter((s) => s.kind === 'deposit').sort((x, y) => x.travelSeconds - y.travelSeconds)[0];
  const before = w.view('a').storage[dep.res];
  assert.equal(w.order('a', { type: 'march', target: dep.id, army: army(10) }).ok, true);
  pass(2);
  assert.ok(w.view('a').storage[dep.res] > before);
  assert.equal(w.view('a').army.away.spearman, 0);
});

test('нападение на игрока: новичок под щитом сутки, потом бой и добыча; щит после разгрома', () => {
  const { w, pass } = world();
  w.createCastle('a', 'Замок А');
  w.createCastle('b', 'Замок Б');
  give(w, 'a', army(60, 30));
  const target = w.realmView('a').sites.find((s) => s.kind === 'castle' && !s.mine);
  assert.equal(target.shield, true);
  assert.equal(w.order('a', { type: 'march', target: target.id, army: army(60, 30) }).ok, false);
  pass(PVP.newcomerShieldHours + 1);
  w.data.castles.b.state.storage.wood = 300 * 1000;
  give(w, 'a', army(60, 30));
  assert.equal(w.order('a', { type: 'march', target: target.id, army: w.view('a').army.byType }).ok, true);
  assert.ok(w.realmView('b').incoming.length === 1, 'защитник видит идущий отряд');
  const woodA = w.view('a').storage.wood;
  pass(2);
  const b = w.view('b');
  assert.ok(b.battles.some((x) => x.kind === 'attack' && x.by.name === 'Замок А'));
  assert.ok(b.storage.wood < 300);
  assert.ok(w.view('a').storage.wood > woodA);
  assert.ok(b.shield.secondsLeft > 0, 'взятый замок под щитом');
  assert.equal(w.view('a').shamed, true, 'метка позора за нападение на слабого');
});

test('клан: основать, вступить, помочь со стройкой, сбор на крепость', () => {
  const { w, pass } = world();
  w.createCastle('a', 'Замок А');
  w.createCastle('b', 'Замок Б');
  w.data.castles.a.state.storage.gold = 5000 * 1000;
  assert.equal(w.order('a', { type: 'clan_create', name: 'Вольные' }).ok, true);
  const clanId = w.realmView('b').clans[0].id;
  assert.equal(w.order('b', { type: 'clan_join', clanId }).ok, true);
  assert.equal(w.realmView('a').clan.members.length, 2);
  // Помощь со стройкой.
  const s = w.data.castles.b.state;
  s.storage.wood = 1000 * 1000;
  assert.equal(w.order('b', { type: 'typical' }).ok, true);
  const q = w.view('b').queue.find((x) => x.started);
  assert.equal(w.order('b', { type: 'help_ask', queueId: q.id }).ok, true);
  const left = q.secondsLeft;
  assert.equal(w.order('a', { type: 'clan_help' }).ok, true);
  assert.ok(w.view('b').queue.find((x) => x.id === q.id).secondsLeft < left);
  assert.equal(w.order('a', { type: 'clan_help' }).ok, false);
  // Сбор на крепость: в одиночку нельзя, сбором можно.
  const fort = w.realmView('a').sites.filter((x) => x.kind === 'fort').sort((x, y) => x.level - y.level)[0];
  give(w, 'a', army(40, 20));
  give(w, 'b', army(40, 20));
  assert.equal(w.order('a', { type: 'march', target: fort.id, army: army(40, 20) }).ok, false);
  assert.equal(w.order('a', { type: 'rally_open', target: fort.id, minutes: 10, army: army(40, 20) }).ok, true);
  const rally = w.realmView('b').clan.rallies[0];
  assert.equal(w.order('b', { type: 'rally_join', rallyId: rally.id, army: army(40, 20) }).ok, true);
  const gold = w.view('b').storage.gold;
  pass(3);
  assert.equal(w.view('b').army.away.spearman, 0);
  assert.ok(w.view('b').storage.gold > gold, 'добыча крепости поделена');
  assert.ok(guardOf(fort).spearman > 0);
  assert.equal(w.order('b', { type: 'clan_leave' }).ok, true);
});

test('лагеря копятся до предела и не больше', () => {
  const { w, pass } = world();
  w.createCastle('a', 'Замок А');
  pass(48);
  const camps = w.realmView('a').sites.filter((s) => s.kind === 'camp').length;
  assert.equal(camps, REALM.camps + REALM.campsPerCastle);
  assert.ok(TICKS_PER_HOUR > 0);
});
