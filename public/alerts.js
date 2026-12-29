// Alerts on the page: a list, a pop-up for new ones, and desktop notifications
// for as long as the page is open. The server decides what counts as an alert.
import { esc, clock, dayName } from '/charts.js';

const $ = (id) => document.getElementById(id);
const HOUR = 3_600_000;
const keep = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } } };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const day = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
const ago = (t) => { const m = Math.max(0, (Date.now() - t) / 60_000); return m < 2 ? 'Just now' : m < 60 ? `${Math.round(m)} minutes ago` : day(t) === today() ? clock(t) : `${dayName(t, { weekday: 'short', day: 'numeric', month: 'short' })}, ${clock(t)}`; };
const more = (a) => (a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">Met Office details</a>`
  : ['storm', 'record', 'frequency'].includes(a.kind) && day(a.at) < today() && Date.now() - a.at < 700 * 24 * HOUR ? `<a href="/?replay=${day(a.at)}">Replay that day</a>` : '');
const row = (a) => `<li class="alert ${a.level}"><b>${esc(a.title)}</b><p>${esc(a.text)}</p><p class="quiet">${ago(a.issued)} ${more(a)}</p></li>`;

export function setupAlerts() {
  const pop = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'pop' }));
  pop.setAttribute('role', 'status');
  let seen = Number(keep.get('alerts-seen')) || null, wanted = keep.get('alerts-desktop') === '1';
  const canNotify = 'Notification' in window && isSecureContext;
  const button = $('alerts-on');
  const label = () => {
    if (!button) return;
    const on = wanted && canNotify && Notification.permission === 'granted';
    button.hidden = !canNotify;
    button.textContent = on ? 'Stop notifying me' : 'Notify me here';
    button.setAttribute('aria-pressed', on);
  };
  if (button) button.onclick = async () => {
    if (wanted && Notification.permission === 'granted') wanted = false;
    else {
      const answer = await Notification.requestPermission();
      wanted = answer === 'granted';
      $('alerts-note').textContent = wanted ? 'You will be told here while this page is open.' : 'Your browser is blocking notifications from this page. You can change that in its site settings.';
    }
    keep.set('alerts-desktop', wanted ? '1' : '0'); label();
  };
  label();

  function announce(a) {
    const el = document.createElement('div');
    el.className = `alert ${a.level}`;
    el.innerHTML = `<b>${esc(a.title)}</b><p>${esc(a.text)}</p><button type="button" aria-label="Dismiss">×</button>`;
    el.querySelector('button').onclick = () => el.remove();
    pop.append(el);
    setTimeout(() => el.remove(), 30_000);
    if (wanted && canNotify && Notification.permission === 'granted') {
      const n = new Notification(a.title, { body: a.text, tag: a.id, icon: '/icon.svg' });
      n.onclick = () => { window.focus(); n.close(); };
    }
  }

  let drawn = '';
  return function render(alerts) {
    if (!alerts) return;
    // On a first visit nothing is new; after that, announce whatever has arrived since.
    const newest = Math.max(0, ...alerts.list.map((a) => a.issued));
    if (seen !== null) alerts.list.filter((a) => a.issued > seen && Date.now() - a.issued < 12 * HOUR).slice(0, 3).reverse().forEach(announce);
    if (seen === null || newest > seen) { seen = Math.max(newest, 1); keep.set('alerts-seen', seen); }
    if (!$('alerts-list')) return;
    const html = alerts.list.length ? alerts.list.slice(0, 3).map(row).join('') : '<li class="quiet">Nothing unusual so far. Storms, records, frequency swings and control room notices will show here.</li>';
    const rest = alerts.list.slice(3).map(row).join('');
    if (html + rest === drawn) return;
    drawn = html + rest;
    $('alerts-list').innerHTML = html;
    $('alerts-rest').hidden = !rest;
    $('alerts-older').innerHTML = rest;
  };
}
