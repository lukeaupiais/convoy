import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWebReader,
  pageText,
  searchResults,
  bingResults,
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

test('Bing results unwrap its tracking links and skip its own pages', () => {
  const target = Buffer.from('https://jobs.example.com/ai-engineer').toString('base64url');
  const html = `
    <li class="b_algo" data-id><h2><a href="https://www.bing.com/ck/a?!&amp;&amp;p=x&amp;u=a1${target}&amp;ntb=1">AI <strong>Engineer</strong></a></h2>
      <div class="b_caption"><p class="b_lineclamp2">Remote in <strong>Brazil</strong></p></div></li>
    <li class="b_algo"><h2><a href="https://www.bing.com/images/search?q=x">Images</a></h2></li>`;
  assert.deepEqual(bingResults(html, 5), [
    { title: 'AI Engineer', url: 'https://jobs.example.com/ai-engineer', snippet: 'Remote in Brazil' },
  ]);
});

test('search falls back to DuckDuckGo when Bing fails, and asks for a site only when nothing answers', async () => {
  const bing = 'https://www.bing.com/search?q=ai+jobs&setlang=en';
  const ddg = 'https://html.duckduckgo.com/html/';
  const duck = () =>
    page(`<div class="result"><a class="result__a" href="https://jobs.example.com/">Jobs</a></div>`);
  const web = reader({ [bing]: () => page('blocked', { status: 403 }), [ddg]: duck });
  assert.deepEqual((await web.search('ai jobs', { allow: everywhere })).results, [
    { title: 'Jobs', url: 'https://jobs.example.com/', snippet: '' },
  ]);
  const onlyDuck = reader({ [ddg]: duck });
  assert.equal(
    (await onlyDuck.search('ai jobs', { allow: (host) => host === 'html.duckduckgo.com' })).results.length,
    1,
  );
  const unreachable = reader({ [ddg]: () => Promise.reject(new Error('fetch failed')) });
  await assert.rejects(
    unreachable.search('ai jobs', { allow: (host) => host !== 'www.bing.com' }),
    (error) => error.site === 'www.bing.com',
  );
});

test('the provider search answers first, and the engines step in when it fails', async () => {
  const found = [{ title: 'Jobs', url: 'https://jobs.example.com/', snippet: '' }];
  let asked;
  const hosted = async (input) => { asked = input; return found; };
  const web = createWebReader({ hosted, resolver: publicResolver, dispatcherFactory: () => undefined, fetcher: async () => { throw new Error('no engine'); } });
  assert.deepEqual((await web.search('ai jobs', { allow: everywhere, via: { token: 't', model: 'm' } })).results, found);
  assert.equal(asked.model, 'm');
  const failing = createWebReader({
    hosted: async () => { throw new Error('down'); },
    resolver: publicResolver,
    dispatcherFactory: () => undefined,
    fetcher: async (url) => String(url).startsWith('https://www.bing.com/')
      ? page(`<li class="b_algo"><h2><a href="https://jobs.example.com/">Jobs</a></h2></li>`)
      : page('', { status: 503 }),
  });
  assert.equal((await failing.search('ai jobs', { allow: everywhere, via: { token: 't', model: 'm' } })).results[0].url, 'https://jobs.example.com/');
});

test('a site: search keeps that site\'s pages, and says so when there are none', async () => {
  const bing = () => page(`<li class="b_algo"><h2><a href="https://other.example/a">Other</a></h2></li>
    <li class="b_algo"><h2><a href="https://jobs.lever.co/acme/1">Acme</a></h2></li>`);
  const web = createWebReader({
    resolver: publicResolver,
    dispatcherFactory: () => undefined,
    fetcher: async (url) => (String(url).startsWith('https://www.bing.com/') ? bing() : page('', { status: 503 })),
  });
  const kept = await web.search('site:jobs.lever.co AI engineer', { allow: everywhere });
  assert.deepEqual(kept.results.map((result) => result.url), ['https://jobs.lever.co/acme/1']);
  const none = await web.search('site:jobs.ashbyhq.com AI engineer', { allow: everywhere });
  assert.match(none.warning, /No results were found on jobs.ashbyhq.com/);
  assert.equal(none.results.length, 2);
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
