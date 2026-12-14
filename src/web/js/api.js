// JSON fetch wrapper with cookie sessions and global 401 handling.

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === 'function' ? handler : null;
}

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function api(path, options) {
  const opts = options || {};
  const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
  if (opts.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  let response;
  try {
    response = await window.fetch(path, init);
  } catch (err) {
    throw new ApiError('Network error — could not reach the server.', 0, null);
  }
  let data = null;
  const text = await response.text();
  if (text) {
    try { data = JSON.parse(text); } catch (err) { data = null; }
  }
  if (!response.ok) {
    const message = data && data.error ? data.error : `Request failed (${response.status})`;
    if (response.status === 401 && !opts.ignore401 && unauthorizedHandler) {
      unauthorizedHandler();
    }
    throw new ApiError(message, response.status, data);
  }
  return data;
}
