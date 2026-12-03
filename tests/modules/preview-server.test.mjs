import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createPreviews } from '../../apps/daemon/src/http/preview-server.mjs';

function send(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = request(url, { method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

test('A preview needs its ticket, then forwards with only the app’s own cookies', async (t) => {
  const previews = createPreviews();
  t.after(() => previews.closeAll());
  const seen = [];
  const forward = async (input) => {
    seen.push(input);
    if (input.path === '/broken') throw new Error('Nothing is running on port 5173.');
    return {
      status: 200,
      headers: [
        ['Content-Type', 'text/plain'],
        ['Set-Cookie', 'app=2; Path=/'],
        ['Set-Cookie', 'convoy_session=stolen; Path=/'],
      ],
      body: Buffer.from('from the app').toString('base64'),
    };
  };
  const { origin, url } = await previews.open({ key: 's1:5173', forward, path: '/login?next=/billing' });
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);

  assert.equal((await send(`${origin}/`)).status, 403);
  const entered = await send(url);
  assert.equal(entered.status, 302);
  assert.equal(entered.headers.location, '/login?next=/billing');
  const cookie = entered.headers['set-cookie'][0].split(';')[0];
  assert.match(cookie, /^convoy_preview_\d+=[0-9a-f]{64}$/);
  assert.equal((await send(url)).status, 403, 'a ticket works once');

  const answer = await send(`${origin}/login?next=/billing`, {
    method: 'POST',
    headers: { cookie: `convoy_session=secret; ${cookie}; app=1`, 'content-type': 'text/plain' },
    body: 'form',
  });
  assert.equal(answer.status, 200);
  assert.equal(answer.text, 'from the app');
  assert.deepEqual(answer.headers['set-cookie'], ['app=2; Path=/']);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].path, '/login?next=/billing');
  assert.equal(seen[0].headers.cookie, 'app=1');
  assert.equal(Buffer.from(seen[0].body, 'base64').toString(), 'form');

  const broken = await send(`${origin}/broken`, { headers: { cookie } });
  assert.equal(broken.status, 502);
  assert.match(broken.text, /Nothing is running on port 5173/);

  const port = new URL(origin).port;
  assert.equal((await send(`${origin}/`, { headers: { cookie, host: `evil.example:${port}` } })).status, 403);

  const again = await previews.open({ key: 's1:5173', forward });
  assert.equal(again.origin, origin, 'reopening reuses the same listener');
});

test('Pages framed in Code report where they are, after the doctype', async (t) => {
  const { withLocationScript } = await import('../../apps/daemon/src/http/preview-server.mjs');
  assert.match(withLocationScript('<!doctype html><html><head><title>x'), /^<!doctype html><html><head><script>.*convoyPreview.*<\/script><title>x$/s);
  assert.match(withLocationScript('<!DOCTYPE html><p>hi'), /^<!DOCTYPE html><script>/);
  assert.match(withLocationScript('<p>hi'), /^<script>/);

  const previews = createPreviews();
  t.after(() => previews.closeAll());
  const seen = [];
  const forward = async (input) => {
    seen.push(input.headers);
    return { status: 200, headers: [['Content-Type', 'text/html; charset=utf-8']], body: Buffer.from('<html><head></head>app').toString('base64') };
  };
  const { url } = await previews.open({ key: 's1:3000', forward });
  const entered = await send(url);
  const cookie = entered.headers['set-cookie'][0].split(';')[0];
  const origin = new URL(url).origin;
  const framed = await send(`${origin}/`, { headers: { cookie, 'sec-fetch-dest': 'iframe', 'accept-encoding': 'gzip' } });
  assert.match(framed.text, /^<html><head><script>/);
  assert.equal(Number(framed.headers['content-length']), Buffer.byteLength(framed.text));
  assert.equal(seen[0]['accept-encoding'], undefined);
  const tab = await send(`${origin}/`, { headers: { cookie, 'sec-fetch-dest': 'document' } });
  assert.equal(tab.text, '<html><head></head>app', 'a page opened in its own tab is left alone');
});
