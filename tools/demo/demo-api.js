// Пробный режим: «сервер» работает прямо в странице на том же коде правил,
// что и настоящий сервер, и хранит замок в памяти браузера.
// Нужен, чтобы попробовать пульт на телефоне до того, как сервер где-то запущен.
import { World } from '../../src/core/game.js';
import { botVisit } from '../../src/core/bot.js';

// Соседи в пробном мире: за них играет бот, чтобы было на кого смотреть и с кем быть в клане.
const NEIGHBOURS = { n1: 'Замок Ратибора', n2: 'Замок Милены' };

const KEY = 'kp_demo_world';
const SPEED = 20;

export function demoApi() {
  let data;
  try {
    data = JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    data = {};
  }
  const subscribers = new Set();
  let beat = 0;
  const world = new World({
    data,
    speed: SPEED,
    onEvents: (cid, events) => { if (cid === 'demo') subscribers.forEach((f) => f(events)); },
  });
  const save = () => localStorage.setItem(KEY, JSON.stringify(data));
  setInterval(() => {
    world.catchUpAll();
    if (data.me && ++beat % 30 === 0) for (const nid of Object.keys(NEIGHBOURS)) if (data.castles[nid]) botVisit(data.castles[nid].state, 'calm');
    save();
  }, 2000);

  const id = () => data.me?.castleId;
  const fail = (error) => Promise.reject(Object.assign(new Error(error), { castle: id() && world.view(id()) }));

  function enter(name) {
    if (!data.me) {
      data.me = { name, castleId: 'demo' };
      world.createCastle('demo', `Замок ${name}`);
      for (const [nid, nname] of Object.entries(NEIGHBOURS)) world.createCastle(nid, nname);
      save();
    }
    return Promise.resolve({ name: data.me.name });
  }

  return {
    mode: 'demo',
    hasSession: () => !!data.me,
    register: (name) => enter(name),
    login: (name) => enter(name),
    telegram: () => enter('Гость'),
    logout() {
      localStorage.removeItem(KEY);
      location.reload();
    },
    castle: () => Promise.resolve(world.view(id())),
    realm: () => Promise.resolve(world.realmView(id())),
    order(o) {
      const r = world.order(id(), o);
      save();
      return r.ok ? Promise.resolve(world.view(id())) : fail(r.error);
    },
    battle: (bid) => Promise.resolve(world.battle(id(), bid)),
    polygon: (opts) => Promise.resolve(world.polygon(id(), opts)),
    replay: (bid) => Promise.resolve(world.replay(id(), bid)),
    recheck: (bid) => Promise.resolve(world.recheck(id(), bid)),
    subscribe(onEvents) {
      subscribers.add(onEvents);
      return () => subscribers.delete(onEvents);
    },
  };
}
