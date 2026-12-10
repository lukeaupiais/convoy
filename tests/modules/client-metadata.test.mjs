import assert from 'node:assert/strict';
import test from 'node:test';
import { createClientMetadataFetcher } from '../../apps/daemon/src/adapters/client-metadata.mjs';

const json = (body, headers = { 'content-type': 'application/json' }) =>
  new Response(JSON.stringify(body), { headers });

test('client metadata is fetched only from public hosts, as small JSON', async () => {
  const requests = [];
  const read = createClientMetadataFetcher({
    resolver: async (host) =>
      host === 'internal.example.com'
        ? [{ address: '10.0.0.5', family: 4 }]
        : [{ address: '93.184.216.34', family: 4 }],
    dispatcherFactory: () => undefined,
    fetcher: async (url, init) => {
      requests.push({ url: String(url), redirect: init.redirect });
      if (url.pathname === '/big') return json({ padding: 'x'.repeat(6000) });
      if (url.pathname === '/html')
        return new Response('<p>hi</p>', { headers: { 'content-type': 'text/html' } });
      return json({ client_id: String(url) });
    },
  });
  assert.deepEqual(await read('https://claude.ai/metadata.json'), {
    client_id: 'https://claude.ai/metadata.json',
  });
  assert.equal(requests[0].redirect, 'error');
  await assert.rejects(() => read('https://internal.example.com/m'), /not a public address/);
  await assert.rejects(() => read('https://127.0.0.1/m'), /not a public address/);
  await assert.rejects(() => read('https://claude.ai/big'), /too large/);
  await assert.rejects(() => read('https://claude.ai/html'), /did not return JSON/);
});
