// Send one test message to your phone: npm run test-alert
import { alertSettings } from '../src/alerts.mjs';
try {
  const { send } = alertSettings(process.env);
  if (!send) throw new Error('Set NTFY_URL in the .env file first. The README explains how.');
  await send({ kind: 'record', level: 'warning', title: 'Alerts are working', text: 'This is a test from your grid map.' });
  console.log('Sent. It should reach your phone within a few seconds.');
} catch (err) { console.error(err.message); process.exit(1); }
