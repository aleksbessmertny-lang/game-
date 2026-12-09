// Связь пульта с сервером. Пульт ничего не считает сам: он отправляет приказы
// и показывает то, что вернул сервер.

export function httpApi() {
  let token = localStorage.getItem('kp_token');

  async function call(path, body) {
    const res = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 && token && !path.startsWith('/api/login')) {
      token = null;
      localStorage.removeItem('kp_token');
    }
    if (!res.ok) {
      const err = new Error(json.error || 'Ошибка связи');
      err.castle = json.castle;
      throw err;
    }
    return json;
  }

  function keep(r) {
    token = r.token;
    localStorage.setItem('kp_token', token);
    return r;
  }

  return {
    mode: 'server',
    hasSession: () => !!token,
    register: (name, password) => call('/api/register', { name, password }).then(keep),
    login: (name, password) => call('/api/login', { name, password }).then(keep),
    telegram: (initData) => call('/api/telegram', { initData }).then(keep),
    logout() {
      token = null;
      localStorage.removeItem('kp_token');
    },
    castle: () => call('/api/castle'),
    order: (o) => call('/api/order', o).then((r) => r.castle),
    battle: (id) => call(`/api/battle/${id}`),
    polygon: (opts) => call('/api/polygon', opts || {}),
    realm: () => call('/api/realm'),
    replay: (id) => call(`/api/battle/${id}/replay`),
    recheck: (id) => call(`/api/battle/${id}/check`),
    subscribe(onEvents) {
      const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
      es.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.type === 'events') onEvents(msg.events);
      };
      return () => es.close();
    },
  };
}
