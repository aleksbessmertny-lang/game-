import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;

async function startServer() {
  const dir = mkdtempSync(join(tmpdir(), 'kp-'));
  const proc = spawn(process.execPath, ['src/server/main.js'], {
    env: { ...process.env, PORT: String(PORT), SPEED: '600', DATA_FILE: join(dir, 'world.json'), BOT_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((ok) => proc.stdout.once('data', ok));
  return proc;
}

async function api(path, body, token) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

test('сервер: вход, приказы, уведомление о набеге, запись боя', async (t) => {
  const proc = await startServer();
  t.after(() => proc.kill());

  assert.equal((await api('/api/castle')).status, 401, 'без входа замок не виден');
  assert.equal((await api('/api/register', { name: 'Тест', password: '123' })).status, 400, 'короткий пароль');

  const reg = await api('/api/register', { name: 'Тест', password: 'секрет12' });
  assert.equal(reg.status, 200);
  assert.equal((await api('/api/register', { name: 'тест', password: 'секрет12' })).status, 409, 'имя занято');
  assert.equal((await api('/api/login', { name: 'Тест', password: 'неверный' })).status, 401);
  const { token } = (await api('/api/login', { name: 'Тест', password: 'секрет12' })).body;

  const castle = (await api('/api/castle', null, token)).body;
  assert.equal(castle.name, 'Замок Тест');
  const keep = castle.buildings.find((b) => b.type === 'keep');

  // Первое открытое место 2×2 на своей земле, в стороне от замка.
  const from = castle.field.land.from;
  let cell = null;
  for (let y = 0; y < 16 && !cell; y += 2) for (let x = 0; x < 16 && !cell; x += 2) {
    if (castle.terrain[y][x] === '.' && castle.terrain[y][x + 1] === '.' && castle.terrain[y + 1][x] === '.' && castle.terrain[y + 1][x + 1] === '.') cell = [from + x, from + y];
  }
  const up = await api('/api/order', { type: 'build', buildingType: 'lumber', x: cell[0], y: cell[1] }, token);
  assert.equal(up.status, 200);
  assert.equal(up.body.castle.queue.length, 1);

  // Подписка на события, как у пульта.
  const ctrl = new AbortController();
  const events = [];
  const stream = fetch(`${BASE}/api/events?token=${token}`, { signal: ctrl.signal }).then(async (res) => {
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      for (const line of dec.decode(chunk).split('\n')) {
        if (line.startsWith('data: ')) events.push(...JSON.parse(line.slice(6)).events);
      }
    }
  }).catch(() => {});

  const raid = await api('/api/order', { type: 'call_raid' }, token);
  assert.equal(raid.status, 200);
  // При ускорении 600 полчаса игрового времени — три секунды; сервер проверяет мир раз в пять.
  const deadline = Date.now() + 15000;
  while (!events.some((e) => e.type === 'battle') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 300));
  ctrl.abort();
  await stream;
  assert.ok(events.some((e) => e.type === 'raid_warning'), 'пришло уведомление о набеге');
  const battleEv = events.find((e) => e.type === 'battle');
  assert.ok(battleEv, 'пришёл итог боя');

  const rec = await api(`/api/battle/${battleEv.battleId}`, null, token);
  assert.equal(rec.status, 200);
  const check = await api(`/api/battle/${battleEv.battleId}/check`, null, token);
  assert.equal(check.body.same, true, 'пересчёт боя даёт ту же запись');

  const trial = await api('/api/polygon', { attackers: { spearman: 6 }, side: 'north' }, token);
  assert.equal(trial.status, 200);
  assert.ok(trial.body.events.length > 0, 'полигон отдаёт повтор');

  const page = await fetch(BASE + '/');
  assert.match(await page.text(), /Каменный Предел/);
  assert.equal((await fetch(BASE + '/../package.json')).status, 404);
});
