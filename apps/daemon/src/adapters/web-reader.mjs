import { lookup } from 'node:dns/promises';
import { pinnedDispatcher, publicAddresses } from './public-http.mjs';

const MAX_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const SEARCH_URL = 'https://html.duckduckgo.com/html/';
const BING_URL = 'https://www.bing.com/search';
const BRAVE_URL = 'https://search.brave.com/search';
const HEADERS = {
  'user-agent': 'Mozilla/5.0 (compatible; ConvoyAgent/1.0)',
  accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5',
};

/** A site the agent may not reach under its Internet setting. */
export class SiteNotAllowed extends Error {
  constructor(site) {
    super(`${site} is not an approved site for this agent.`);
    this.site = site;
  }
}

const entities = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  copy: '©',
};
const decode = (text) =>
  text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] !== '#') return entities[code.toLowerCase()] ?? match;
    const value =
      code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return value > 0 && value < 0x110000 ? String.fromCodePoint(value) : match;
  });
const strip = (html) =>
  decode(html.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();

/** Readable text from HTML: headings, paragraphs, list items and links, without scripts or styling. */
export function pageText(html, base) {
  const title = strip(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(
      /<(script|style|noscript|svg|template|iframe|head|nav|footer|form)\b[\s\S]*?<\/\1>/gi,
      '',
    )
    .replace(
      /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,
      (_, level, text) => `\n\n${'#'.repeat(level)} ${strip(text)}\n\n`,
    )
    .replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, text) => {
      const label = strip(text);
      if (!label) return '';
      try {
        const url = new URL(decode(href), base);
        return /^https?:$/.test(url.protocol) ? `[${label}](${url.href})` : label;
      } catch {
        return label;
      }
    })
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(
      /<\/?(p|div|section|article|main|header|aside|ul|ol|table|tr|blockquote|pre|dl|dt|dd|figure|figcaption)\b[^>]*>/gi,
      '\n\n',
    )
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]*>/g, '');
  const text = decode(body)
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\r]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, text };
}

/** Results from DuckDuckGo's HTML page: title, url and snippet. */
export function searchResults(html, limit) {
  const results = [];
  for (const block of html.split(/<div[^>]+class="[^"]*\bresult\b/).slice(1)) {
    const link = block.match(
      /<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/,
    );
    if (!link) continue;
    let url = decode(link[1]);
    try {
      const wrapped = new URL(url, SEARCH_URL);
      url = wrapped.searchParams.get('uddg') ?? wrapped.href;
    } catch {
      continue;
    }
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    const snippet = strip(
      block.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(a|div|td)>/)?.[1] ?? '',
    );
    results.push({ title: strip(link[2]), url, snippet });
    if (results.length >= limit) break;
  }
  return results;
}

/** Results from Bing's page: title, url and snippet, with its click-tracking links unwrapped. */
export function bingResults(html, limit) {
  const results = [];
  for (const block of html.split(/<li class="b_algo\b/).slice(1)) {
    const link = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    let url = decode(link[1]);
    try {
      const tracked = new URL(url);
      const target = tracked.hostname.endsWith('bing.com') && tracked.searchParams.get('u');
      if (target && target.startsWith('a1')) url = Buffer.from(target.slice(2), 'base64url').toString('utf8');
    } catch {
      continue;
    }
    if (!/^https?:\/\//.test(url) || /^https?:\/\/([^/]+\.)?bing\.com\//.test(url)) continue;
    const snippet = strip(block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '');
    results.push({ title: strip(link[2]), url, snippet });
    if (results.length >= limit) break;
  }
  return results;
}

/** A JavaScript string literal's text. */
const jsString = (text) => {
  try {
    return JSON.parse(`"${text}"`);
  } catch {
    return text;
  }
};

/**
 * Results from Brave Search's page, read from the data it embeds. Its result
 * links go through Brave, so the address is rebuilt from the site and path it
 * shows; a shortened path (…) is skipped.
 */
export function braveResults(html, limit) {
  const results = [];
  const starts = [...html.matchAll(/\{title:"((?:[^"\\]|\\.)*)",url:"((?:[^"\\]|\\.)*)"/g)];
  for (const [index, start] of starts.entries()) {
    const block = html.slice(start.index, starts[index + 1]?.index ?? start.index + 6000);
    let url = jsString(start[2]);
    if (!/^https?:\/\//.test(url)) {
      const meta = block.match(/meta_url:\{scheme:"(https?)",netloc:"([^"]+)"[^}]*?path:"((?:[^"\\]|\\.)*)"/);
      const path = meta && jsString(meta[3]);
      if (!meta || path.includes('…')) continue;
      const parts = path.split('›').map((part) => part.trim()).filter(Boolean);
      url = `${meta[1]}://${meta[2]}/${parts.join('/')}`;
    }
    if (/^https?:\/\/([^/]+\.)?brave\.com\//.test(url) || results.some((result) => result.url === url)) continue;
    const description = block.match(/description:"((?:[^"\\]|\\.)*)"/)?.[1];
    results.push({ title: strip(jsString(start[1])), url, snippet: strip(jsString(description ?? '')) });
    if (results.length >= limit) break;
  }
  return results;
}

/**
 * Reads public web pages and searches the web for agents. Only public
 * addresses are reached, each hop is checked by `allow(host)` (the agent's
 * Internet setting), and redirects are followed by hand so none of them skip
 * a check.
 */
export function createWebReader({
  fetcher = fetch,
  resolver = lookup,
  dispatcherFactory = pinnedDispatcher,
} = {}) {
  async function get(address, allow, signal, init = {}) {
    let url = new URL(address);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!['http:', 'https:'].includes(url.protocol))
        throw new Error('Only http and https pages can be read.');
      if (url.username || url.password)
        throw new Error('Links with a user name or password can’t be read.');
      if (!allow(url.hostname)) throw new SiteNotAllowed(url.hostname);
      let addresses;
      try {
        addresses = await publicAddresses(url, resolver);
      } catch {
        throw new Error(`${url.hostname} is private or can’t be found.`);
      }
      const dispatcher = dispatcherFactory(url.hostname, addresses);
      const response = await fetcher(url, {
        ...init,
        headers: { ...HEADERS, ...init.headers },
        redirect: 'manual',
        signal: AbortSignal.any([AbortSignal.timeout(20000), ...(signal ? [signal] : [])]),
        ...(dispatcher ? { dispatcher } : {}),
      });
      const location = response.headers.get('location');
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        url = new URL(location, url);
        init = { headers: init.headers };
        continue;
      }
      return { url, response };
    }
    throw new Error('Too many redirects.');
  }

  async function body(response) {
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > MAX_BYTES) throw new Error('The page is too large to read.');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('The page is too large to read.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  /** A page as readable text, `limit` characters from `offset`. */
  async function read(address, { allow, offset = 0, limit = 12000, signal } = {}) {
    const { url, response } = await get(address, allow, signal);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`The page answered ${response.status}.`);
    }
    const type = (response.headers.get('content-type') ?? '').toLowerCase();
    if (!/text\/|json|xml|javascript/.test(type) && type) {
      await response.body?.cancel();
      throw new Error(`This is a ${type.split(';')[0]} file, not a page that can be read as text.`);
    }
    const raw = await body(response);
    const page =
      /html|xml/.test(type) || /^\s*</.test(raw)
        ? pageText(raw, url)
        : { title: '', text: raw.trim() };
    const text = page.text.slice(offset, offset + limit);
    const next = offset + limit < page.text.length ? offset + limit : undefined;
    return { url: url.href, title: page.title, text, ...(next ? { nextOffset: next } : {}) };
  }

  /** One engine's results; an error when it can't be reached or answers badly. */
  async function searchWith(engine, query, allow, signal) {
    const { response } =
      engine === 'brave'
        ? await get(`${BRAVE_URL}?${new URLSearchParams({ q: query, source: 'web' })}`, allow, signal)
        : engine === 'bing'
        ? await get(`${BING_URL}?${new URLSearchParams({ q: query, setlang: 'en' })}`, allow, signal)
        : await get(SEARCH_URL, allow, signal, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ q: query }).toString(),
          });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Web search answered ${response.status}. Try again later.`);
    }
    const html = await body(response);
    return engine === 'brave' ? braveResults(html, 50) : engine === 'bing' ? bingResults(html, 50) : searchResults(html, 50);
  }

  /**
   * Bing first, DuckDuckGo when Bing fails or finds nothing: either can be
   * unreachable or rate-limited from a given network.
   */
  async function anyEngine(query, allow, signal) {
    const failures = [];
    let answered = false;
    for (const engine of ['brave', 'bing', 'duckduckgo']) {
      try {
        const results = await searchWith(engine, query, allow, signal);
        if (results.length) return results;
        answered = true;
      } catch (error) {
        if (signal?.aborted) throw error;
        failures.push(error);
      }
    }
    if (answered) return [];
    // When no engine could answer, ask for one the setting doesn't cover before giving up.
    throw failures.find((error) => error instanceof SiteNotAllowed) ?? failures[0];
  }

  /**
   * Searches the web: the provider's own search when given, otherwise Brave, then Bing, then DuckDuckGo, as each can be blocked
   * or rate-limited from a network. Bing ignores site: for automated requests,
   * so a site: search keeps only that site's pages, trying the site's name as a
   * word when needed; when none turn up, the results say they come from anywhere.
   */
  async function search(query, { allow, limit = 8, signal, hosted } = {}) {
    // The model provider's own web search, as in the ChatGPT apps, when the chat may use the whole web.
    if (hosted) {
      try {
        const results = (await hosted({ query, limit, signal })) ?? [];
        if (results.length) return { query, results };
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn(`Provider web search failed, using the search engines: ${String(error.publicMessage ?? error.message).slice(0, 300)}`);
      }
    }
    const sites = [...query.matchAll(/(?:^|\s)-?site:(\S+)/gi)]
      .filter(([match]) => !match.trim().startsWith('-'))
      .map(([, site]) => site.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, ''));
    if (!sites.length) return { query, results: (await anyEngine(query, allow, signal)).slice(0, limit) };
    const onSite = (result) => {
      const url = new URL(result.url);
      const at = `${url.hostname}${url.pathname}`.toLowerCase();
      return sites.some((site) => {
        const [host, ...path] = site.split('/');
        return (url.hostname === host || url.hostname.endsWith(`.${host}`)) &&
          (!path.length || at.startsWith(`${url.hostname}/${path.join('/')}`));
      });
    };
    const words = query.replace(/(?:^|\s)site:\S+/gi, ' ').trim();
    const names = [...new Set(sites.map((site) => site.split('/')[0].split('.').at(-2)))].join(' ');
    const seen = new Map();
    for (const attempt of [query, `${words} ${names}`]) {
      for (const result of await anyEngine(attempt, allow, signal)) seen.set(result.url, result);
      const matching = [...seen.values()].filter(onSite);
      if (matching.length >= limit) break;
    }
    const matching = [...seen.values()].filter(onSite);
    if (matching.length) return { query, results: matching.slice(0, limit) };
    return {
      query,
      results: [...seen.values()].slice(0, limit),
      warning: `No results were found on ${sites.join(', ')}; these come from anywhere.`,
    };
  }

  return { read, search };
}
