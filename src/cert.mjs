// HTTPS. Either use certificate files you already have, or get a free one from
// Let's Encrypt. Ownership is proved with a short-lived DNS record at Cloudflare,
// so nothing on your network has to be opened to the internet.
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { Resolver, resolve4 } from 'node:dns/promises';
import { createSecureContext } from 'node:tls';
import { join } from 'node:path';

const HOUR = 3_600_000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** HTTPS settings from environment variables, or null when HTTPS is not wanted. */
export function tlsSettings(env, dir) {
  const { TLS_DOMAIN: domain, TLS_CERT: cert, TLS_KEY: key, CLOUDFLARE_API_TOKEN: token } = env;
  if (!domain && !cert && !key && !env.TLS_PORT) return null;
  const port = Number(env.TLS_PORT || 8443);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('TLS_PORT should be a port number, like 8443');
  if (cert || key) {
    if (!cert || !key) throw new Error('Set both TLS_CERT and TLS_KEY');
    return { port, domain: domain?.trim().toLowerCase(), cert, key };
  }
  if (!domain) throw new Error('TLS_PORT needs TLS_DOMAIN as well');
  const name = domain.trim().toLowerCase();
  // Each label is at most 63 characters and the whole name 253, so this cannot run away.
  // eslint-disable-next-line security/detect-unsafe-regex
  if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(name)) throw new Error('TLS_DOMAIN should be just a name, like grid.example.com');
  if (!token) throw new Error('TLS_DOMAIN needs CLOUDFLARE_API_TOKEN as well');
  return { port, domain: name, token: token.trim(), email: env.TLS_EMAIL?.trim() || undefined, directory: env.ACME_DIRECTORY || undefined, dir };
}

/** The address to show and to send people to. */
export const siteUrl = ({ domain, port }) => `https://${domain}${port === 443 ? '' : `:${port}`}`;

/** Adds and removes the DNS record that proves the domain is yours. */
export function cloudflare(token, { api = 'https://api.cloudflare.com/client/v4', fetchImpl = fetch } = {}) {
  const call = async (path, method = 'GET', body) => {
    const res = await fetchImpl(`${api}${path}`, { method, signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).catch((err) => { throw new Error(`could not reach Cloudflare: ${err.cause?.message ?? err.message}`); });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.success) throw new Error(`Cloudflare said: ${out.errors?.map((e) => e.message).join(', ') || `HTTP ${res.status}`}`);
    return out.result;
  };
  return {
    async zone(name) {
      // grid.example.co.uk could sit in the zone example.co.uk or in one of its own.
      const parts = name.split('.');
      for (let i = 0; i < parts.length - 1; i++) {
        const [z] = await call(`/zones?name=${parts.slice(i).join('.')}`);
        if (z) return { id: z.id, name: z.name, servers: z.name_servers ?? [] };
      }
      throw new Error(`this Cloudflare token cannot see a domain for ${name}. It needs Zone Read and DNS Edit for that domain`);
    },
    add: async (zone, name, content) => (await call(`/zones/${zone.id}/dns_records`, 'POST', { type: 'TXT', name, content: `"${content}"`, ttl: 60, comment: 'Temporary, for an HTTPS certificate' })).id,
    remove: (zone, id) => call(`/zones/${zone.id}/dns_records/${id}`, 'DELETE'),
  };
}

/** Wait until the domain's own name servers give out the record. Carries on after a while if they cannot be asked. */
async function published(zone, name, content, { tries = 30, gap = 3000 } = {}) {
  const ips = (await Promise.all(zone.servers.map((s) => resolve4(s).catch(() => [])))).flat();
  if (!ips.length) return wait(Math.min(20_000, tries * gap));
  const dns = new Resolver({ timeout: 3000, tries: 1 });
  dns.setServers(ips);
  for (let i = 0; i < tries; i++) {
    const found = await dns.resolveTxt(name).catch(() => []);
    if (found.some((r) => r.join('') === content)) return wait(gap);
    await wait(gap);
  }
}

/** Get a certificate. Returns { key, cert } as PEM text. */
export async function obtain({ domain, account, dns, poll }) {
  const { default: acme } = await import('acme-client');
  const client = new acme.Client({ directoryUrl: account.directory, accountKey: account.key, accountUrl: account.url });
  const [key, csr] = await acme.crypto.createCsr({ commonName: domain, altNames: [domain] });
  const made = new Map();
  const cert = await client.auto({
    csr, termsOfServiceAgreed: true, challengePriority: ['dns-01'], skipChallengeVerification: true,
    challengeCreateFn: async (authz, _challenge, content) => {
      const name = `_acme-challenge.${authz.identifier.value}`, zone = await dns.zone(authz.identifier.value);
      made.set(content, [zone, await dns.add(zone, name, content)]);
      await published(zone, name, content, poll);
    },
    challengeRemoveFn: async (_authz, _challenge, content) => { const m = made.get(content); if (m) await dns.remove(...m); },
  });
  return { key: key.toString(), cert: cert.toString() };
}

/** Throws unless the pair belongs together, is in date and covers the domain. */
export function inspect({ key, cert }, domain, now = Date.now()) {
  const x = new X509Certificate(cert), from = Date.parse(x.validFrom), to = Date.parse(x.validTo);
  if (!x.checkPrivateKey(createPrivateKey(key))) throw new Error('the certificate and key do not match');
  if (to <= now) throw new Error(`the certificate ran out on ${x.validTo}`);
  if (domain && !x.checkHost(domain)) throw new Error(`the certificate is not for ${domain}`);
  return { from, to, renew: to - (to - from) / 3 };
}

export class Certificate {
  constructor(settings, { log = console, dns, poll, every = 12 * HOUR } = {}) {
    Object.assign(this, settings, { log, poll, every });
    this.dns = dns ?? (settings.token && cloudflare(settings.token));
  }
  path(name) { return join(this.dir, name); }
  async save(name, text) {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(this.path(`${name}.tmp`), text, { mode: 0o600 });
    await rename(this.path(`${name}.tmp`), this.path(name));
  }

  async stored() {
    if (this.cert) return { key: await readFile(this.key, 'utf8'), cert: await readFile(this.cert, 'utf8') };
    // Key and certificate share a file, so they can never be saved half and half.
    try { return JSON.parse(await readFile(this.path(`${this.domain}.json`), 'utf8')); } catch { return null; }
  }

  /** Our account with the certificate authority. Kept, because registering the same one twice is refused. */
  async account() {
    const { default: acme } = await import('acme-client');
    const directory = this.directory ?? acme.directory.letsencrypt.production;
    try {
      const old = JSON.parse(await readFile(this.path('account.json'), 'utf8'));
      if (old.directory === directory && old.url && old.key) return old;
    } catch { /* first time */ }
    const key = (await acme.crypto.createPrivateKey()).toString();
    const client = new acme.Client({ directoryUrl: directory, accountKey: key });
    await client.createAccount({ termsOfServiceAgreed: true, ...(this.email ? { contact: [`mailto:${this.email}`] } : {}) });
    const account = { directory, key, url: client.getAccountUrl() };
    await this.save('account.json', JSON.stringify(account));
    return account;
  }

  /** The pair to use now, fetching or renewing one when it is due. */
  async current() {
    let pair = await this.stored(), about = null;
    try { if (pair) about = inspect(pair, this.domain); } catch (err) { if (this.cert) throw err; pair = null; }
    if (this.cert || (about && Date.now() < about.renew)) return { pair, about };
    try {
      this.log.info(`[https] ${pair ? 'renewing the' : 'asking for a'} certificate for ${this.domain}. This takes a minute or two`);
      const fresh = await obtain({ ...this, account: await this.account() });
      about = inspect(fresh, this.domain);
      await this.save(`${this.domain}.json`, JSON.stringify(fresh));
      this.log.info(`[https] certificate ready, valid to ${new Date(about.to).toISOString().slice(0, 10)}`);
      return { pair: fresh, about };
    } catch (e) {
      // The library trips over its own error report when it gets no answer at all.
      const err = e instanceof TypeError && /'config'/.test(e.message) ? new Error('no answer from Let\'s Encrypt; check the internet connection') : e;
      // A certificate that still works beats none.
      if (pair) { this.log.warn(`[https] could not renew yet: ${err.message}`); return { pair, about }; }
      throw err;
    }
  }

  /** Call use(pair) with the first certificate and again whenever it changes. */
  async run(use) {
    if (this.stopped) return;
    let next = this.every;
    try {
      const { pair } = await this.current();
      if (pair.cert !== this.using) { createSecureContext(pair); await use(pair); this.using = pair.cert; }
    } catch (err) {
      // Let's Encrypt limits failed attempts, so do not hurry.
      next = Math.min(next, 2 * HOUR);
      this.log.warn(`[https] ${err.message}. Trying again in ${Math.round(next / HOUR)} hours, or when you restart`);
    }
    if (!this.stopped) this.timer = setTimeout(() => this.run(use), next);
  }
  stop() { this.stopped = true; clearTimeout(this.timer); }
}
