// Tiny read-only JSON router for the local UI server.

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export class ApiError extends Error {
  constructor(status, message, detail = undefined) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export function apiError(status, message, detail = undefined) {
  return new ApiError(status, message, detail);
}

export function sendJson(res, status, body) {
  res.writeHead(status, JSON_HEADERS);
  res.end(JSON.stringify(body));
}

function compile(pattern) {
  const names = [];
  const source = pattern
    .split('/')
    .filter(Boolean)
    .map((part) => {
      if (part.startsWith(':')) {
        names.push(part.slice(1));
        return '([^/]+)';
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { pattern, names, re: new RegExp(`^/${source}$`) };
}

function publicMessage(err) {
  if (err instanceof ApiError) return err.message;
  return err?.message ? String(err.message) : 'internal error';
}

export function createRouter() {
  const routes = [];
  return {
    get(pattern, handler) {
      routes.push({ method: 'GET', ...compile(pattern), handler });
      return this;
    },

    async handle(req, res) {
      const url = new URL(req.url || '/', 'http://local');
      const path = decodeURIComponent(url.pathname);
      const route = routes.find((entry) => entry.re.test(path));
      if (!route) return false;

      if ((req.method || 'GET').toUpperCase() !== route.method) {
        sendJson(res, 405, { error: 'method not allowed' });
        return true;
      }

      const match = route.re.exec(path);
      const params = Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(match[i + 1])]));
      try {
        const body = await route.handler({ req, params, query: url.searchParams, path });
        sendJson(res, 200, body);
      } catch (err) {
        if (err instanceof ApiError) {
          const body = { error: err.message };
          if (err.detail) body.detail = err.detail;
          sendJson(res, err.status, body);
        } else {
          sendJson(res, 500, { error: publicMessage(err) });
        }
      }
      return true;
    },
  };
}
