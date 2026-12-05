import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWebReader,
  pageText,
  searchResults,
} from '../../apps/daemon/src/adapters/web-reader.mjs';

const publicResolver = async () => [{ address: '93.184.216.34', family: 4 }];
const page = (body, init = {}) =>
  new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    ...init,
  });
const reader = (routes, resolver = publicResolver) =>
  createWebReader({
    resolver,
    dispatcherFactory: () => undefined,
    fetcher: async (url) => {
      const route = routes[String(url)];
      if (!route) throw new Error(`unexpected ${url}`);
      return route();
    },
  });
const everywhere = () => true;

test('pages read as text with headings, list items and absolute links, without scripts', () => {
  const { title, text } = pageText(
    `<html><head><title>Docs &amp; guides</title><style>p{}</style></head><body>
      <nav>Menu</nav><h2>Install</h2><p>Run <code>npm&nbsp;i</code>.</p>
      <script>alert(1)</script><ul><li>One</li><li><a href="/two">Two</a></li></ul></body></html>`,
    new URL('https://example.com/docs/'),
  );
  assert.equal(title, 'Docs & guides');
  assert.equal(text, '## Install\n\nRun npm i.\n\n- One\n- [Two](https://example.com/two)');
});

test('search results unwrap DuckDuckGo links and skip ads', () => {
  const html = `
    <div class="result results_links"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fen&amp;rut=x">Node<b>.js</b></a>
      <a class="result__snippet" href="#">JavaScript <b>runtime</b></a></div>
    <div class="result result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad=1">Ad</a></div>`;
  assert.deepEqual(searchResults(html, 5), [
    { title: 'Node.js', url: 'https://nodejs.org/en', snippet: 'JavaScript runtime' },
  ]);
});

test('a page is read in parts and points at the next part', async () => {
  const web = reader({ 'https://example.com/': () => page(`<p>${'a'.repeat(30)}</p>`) });
  const first = await web.read('https://example.com/', { allow: everywhere, limit: 20 });
  assert.equal(first.text.length, 20);
  assert.equal(first.nextOffset, 20);
  const rest = await web.read('https://example.com/', { allow: everywhere, offset: 20, limit: 20 });
  assert.equal(rest.text, 'a'.repeat(10));
  assert.equal(rest.nextOffset, undefined);
});

test('private addresses, sites outside the setting and redirects to them are refused', async () => {
  await assert.rejects(
    reader({}, async () => [{ address: '10.0.0.5', family: 4 }]).read('https://intranet.example/', {
      allow: everywhere,
    }),
    /private or can’t be found/,
  );
  await assert.rejects(reader({}).read('http://127.0.0.1:4317/', { allow: everywhere }), /private/);
  await assert.rejects(
    reader({}).read('file:///etc/passwd', { allow: everywhere }),
    /Only http and https/,
  );
  await assert.rejects(
    reader({}).read('https://example.com/', { allow: () => false }),
    (error) => error.site === 'example.com',
  );
  const redirecting = reader({
    'https://docs.example.com/': () =>
      new Response(null, { status: 302, headers: { location: 'https://other.example/' } }),
  });
  await assert.rejects(
    redirecting.read('https://docs.example.com/', { allow: (host) => host === 'docs.example.com' }),
    (error) => error.site === 'other.example',
  );
});

test('binary files and oversized pages are refused', async () => {
  const web = reader({
    'https://example.com/a.zip': () =>
      new Response('zip', { headers: { 'content-type': 'application/zip' } }),
    'https://example.com/big': () => page('x'.repeat(3 * 1024 * 1024 + 1)),
  });
  await assert.rejects(
    web.read('https://example.com/a.zip', { allow: everywhere }),
    /application\/zip file/,
  );
  await assert.rejects(web.read('https://example.com/big', { allow: everywhere }), /too large/);
});
