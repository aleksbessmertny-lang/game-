// Пробный режим: «сервер» работает прямо в странице на том же коде правил,
// что и настоящий сервер, и хранит замок в памяти браузера.
// Нужен, чтобы попробовать пульт на телефоне до того, как сервер где-то запущен.
import { World } from '../../src/core/game.js';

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
  const world = new World({
    data,
    speed: SPEED,
    onEvents: (_id, events) => subscribers.forEach((f) => f(events)),
  });
  const save = () => localStorage.setItem(KEY, JSON.stringify(data));
  setInterval(() => {
    world.catchUpAll();
    save();
  }, 2000);

  const id = () => data.me?.castleId;
  const fail = (error) => Promise.reject(Object.assign(new Error(error), { castle: id() && world.view(id()) }));

  function enter(name) {
    if (!data.me) {
      data.me = { name, castleId: 'demo' };
      world.createCastle('demo', `Замок ${name}`);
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
