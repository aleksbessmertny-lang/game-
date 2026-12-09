// Сервер одного мира «Каменного Предела» для среза.
// Запуск: node src/server/main.js  (или npm start)
// Настройки через переменные окружения:
//   PORT       — порт, по умолчанию 8080
//   SPEED      — ускорение игрового времени, по умолчанию 20
//   DATA_FILE  — где хранить мир, по умолчанию data/world.json
//   BOT_TOKEN  — токен бота Telegram: вход из Telegram и уведомления о набегах
import http from 'node:http';
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, createReadStream, statSync } from 'node:fs';
import { dirname, join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { World } from '../core/game.js';
import { hashPassword, checkPassword, newToken, verifyTelegramInitData } from './auth.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.PORT || 8080);
const SPEED = Number(process.env.SPEED || 20);
const DATA_FILE = resolve(ROOT, process.env.DATA_FILE || 'data/world.json');
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const PUBLIC_DIR = join(ROOT, 'public');

// ---------- хранилище ----------

function load() {
  if (!existsSync(DATA_FILE)) return { users: {}, sessions: {}, castles: {} };
  return JSON.parse(readFileSync(DATA_FILE, 'utf8'));
}

const data = load();
data.users ||= {};
data.sessions ||= {};
let dirty = false;

function save() {
  if (!dirty) return;
  mkdirSync(dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, DATA_FILE);
  dirty = false;
}

// ---------- уведомления ----------

const listeners = new Map(); // castleId -> Set(res)

function pushTo(castleId, payload) {
  const set = listeners.get(castleId);
  if (!set) return;
  const msg = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of set) res.write(msg);
}

async function telegramNotify(castleId, text) {
  if (!BOT_TOKEN) return;
  const user = Object.values(data.users).find((u) => u.castleId === castleId);
  if (!user?.telegramId) return;
  try {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: user.telegramId, text }),
    });
  } catch (err) {
    console.error('Telegram:', err.message);
  }
}

const world = new World({
  data,
  speed: SPEED,
  onEvents(castleId, events) {
    dirty = true;
    pushTo(castleId, { type: 'events', events });
    for (const e of events) {
      if (e.type === 'raid_warning') telegramNotify(castleId, `⚔️ ${e.text}: ${e.attackers} воинов. Проверьте стену и ворота.`);
      if (e.type === 'battle') telegramNotify(castleId, `🛡 ${e.text}`);
    }
  },
});

// Мир живёт и без игроков: раз в пять секунд все замки доводятся до текущего времени,
// поэтому уведомление о набеге приходит, даже если пульт закрыт.
setInterval(() => {
  world.catchUpAll();
  save();
}, 5000);

// ---------- аккаунты ----------

function createAccount(name, extra = {}) {
  const castleId = 'c' + newToken().slice(0, 10);
  world.createCastle(castleId, `Замок ${name}`);
  const user = { name, castleId, createdAt: Date.now(), ...extra };
  data.users[name.toLowerCase()] = user;
  dirty = true;
  return user;
}

function openSession(user) {
  const token = newToken();
  data.sessions[token] = { user: user.name.toLowerCase(), at: Date.now() };
  dirty = true;
  return token;
}

function userFrom(req, url) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : url.searchParams.get('token');
  const s = token && data.sessions[token];
  return s ? data.users[s.user] : null;
}

// ---------- HTTP ----------

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64 * 1024) throw new Error('too big');
  }
  return raw ? JSON.parse(raw) : {};
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const base = PUBLIC_DIR;
  const file = resolve(base, '.' + decodeURIComponent(rel));
  if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404).end('Не найдено');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
  createReadStream(file).pipe(res);
}

const NAME_RE = /^[\p{L}\p{N}_-]{2,24}$/u;

async function handleApi(req, res, url) {
  const path = url.pathname;
  const body = req.method === 'POST' ? await readJson(req) : {};

  if (path === '/api/register' && req.method === 'POST') {
    const name = String(body.name || '').trim();
    const password = String(body.password || '');
    if (!NAME_RE.test(name)) return send(res, 400, { error: 'Имя: от 2 до 24 букв или цифр' });
    if (password.length < 6) return send(res, 400, { error: 'Пароль: не короче 6 знаков' });
    if (data.users[name.toLowerCase()]) return send(res, 409, { error: 'Такое имя уже занято' });
    const user = createAccount(name, { password: hashPassword(password) });
    return send(res, 200, { token: openSession(user), name: user.name });
  }

  if (path === '/api/login' && req.method === 'POST') {
    const user = data.users[String(body.name || '').trim().toLowerCase()];
    if (!user?.password || !checkPassword(String(body.password || ''), user.password)) {
      return send(res, 401, { error: 'Неверное имя или пароль' });
    }
    return send(res, 200, { token: openSession(user), name: user.name });
  }

  if (path === '/api/telegram' && req.method === 'POST') {
    const tg = verifyTelegramInitData(body.initData, BOT_TOKEN);
    if (!tg) return send(res, 401, { error: 'Вход из Telegram не подтверждён' });
    let user = Object.values(data.users).find((u) => u.telegramId === tg.id);
    if (!user) {
      let name = `tg${tg.id}`;
      user = createAccount(name, { telegramId: tg.id, displayName: tg.first_name });
    }
    return send(res, 200, { token: openSession(user), name: user.displayName || user.name });
  }

  if (path === '/api/config') return send(res, 200, { speed: SPEED, telegram: !!BOT_TOKEN });

  const user = userFrom(req, url);
  if (!user) return send(res, 401, { error: 'Нужно войти' });
  const castleId = user.castleId;

  if (path === '/api/castle') return send(res, 200, world.view(castleId));
  if (path === '/api/realm') return send(res, 200, world.realmView(castleId));

  if (path === '/api/order' && req.method === 'POST') {
    const result = world.order(castleId, body);
    if (!result.ok) return send(res, 400, { error: result.error, castle: world.view(castleId) });
    dirty = true;
    return send(res, 200, { ok: true, castle: world.view(castleId) });
  }

  if (path === '/api/polygon' && req.method === 'POST') {
    const r = world.polygon(castleId, body);
    return r ? send(res, 200, r) : send(res, 400, { error: 'Пробный штурм не получился' });
  }

  let m = path.match(/^\/api\/battle\/([\w-]+)$/);
  if (m) {
    const b = world.battle(castleId, m[1]);
    return b ? send(res, 200, b) : send(res, 404, { error: 'Нет такого боя' });
  }
  m = path.match(/^\/api\/battle\/([\w-]+)\/replay$/);
  if (m) {
    const r = world.replay(castleId, m[1]);
    return r ? send(res, 200, r) : send(res, 404, { error: 'Нет такого боя' });
  }
  m = path.match(/^\/api\/battle\/([\w-]+)\/check$/);
  if (m) {
    const r = world.recheck(castleId, m[1]);
    return r ? send(res, 200, r) : send(res, 404, { error: 'Нет такого боя' });
  }

  if (path === '/api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(': ok\n\n');
    if (!listeners.has(castleId)) listeners.set(castleId, new Set());
    listeners.get(castleId).add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      listeners.get(castleId)?.delete(res);
    });
    return;
  }

  return send(res, 404, { error: 'Нет такого адреса' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: 'Ошибка сервера' });
  }
});

server.listen(PORT, () => {
  console.log(`Каменный Предел: сервер среза на http://localhost:${PORT}  (время ускорено в ${SPEED} раз)`);
});

function shutdown() {
  dirty = true;
  save();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
