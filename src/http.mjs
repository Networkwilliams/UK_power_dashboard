const UA = 'gb-grid-live (self-hosted; open-source grid map)';

/** GET JSON with a timeout and one retry on a network error, 429 or 5xx. */
export async function getJson(url, { timeout = 30_000, retries = 1, fetchImpl = fetch, body, as = 'json' } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchImpl(url, {
        method: body ? 'POST' : 'GET',
        body,
        headers: { accept: as === 'json' ? 'application/json' : '*/*', 'user-agent': UA },
        signal: AbortSignal.timeout(timeout),
      });
      if (res.ok) return await res[as]();
      const err = new Error(`HTTP ${res.status} from ${new URL(url).host}`);
      err.permanent = res.status < 500 && res.status !== 429;
      throw err;
    } catch (err) {
      if (err.permanent || attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}
