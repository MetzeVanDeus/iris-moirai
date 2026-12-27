// Where everything comes from. The interface asks only this file, never an address: here the answers come from the IRIS server
// on this computer. The website's demonstration puts another file with the same names in its place (see site/).

export async function api(path, body, { method, signal } = {}) {
  const r = await fetch('/api/' + path, body === undefined && !method ? { signal } : { method: method || 'POST', signal, headers: { 'X-IRIS': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'IRIS could not do that.'), { status: r.status });
  return data;
}
export const thumb = (id, size, v) => `/api/thumb/${id}/${size}${v ? `?v=${v}` : ''}`;
export const file = (id) => `/api/file/${id}`;
export const graph = async (id) => (await fetch(`/api/images/${id}/graph`)).text();
export const events = () => new EventSource('/api/events');
export const own = {};                                            // rooms this source brings along in place of IRIS's own
