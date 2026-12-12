import { existsSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { addressIsPrivate } from './public-http.mjs';
import { pageText, SiteNotAllowed } from './web-reader.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const IDLE_MS = 15 * 60_000;
const MAX_TEXT = 12000;
const KEYS = new Set(['Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0']);
const KNOWN_PATHS = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

/** Chrome or Chromium on this computer: CONVOY_BROWSER_PATH, Playwright's own, or a usual place. */
async function findBrowser(chromium) {
  if (process.env.CONVOY_BROWSER_PATH) return process.env.CONVOY_BROWSER_PATH;
  const bundled = chromium.executablePath();
  return [bundled, ...KNOWN_PATHS].find((path) => path && existsSync(path));
}

/**
 * Marks the page's interactive elements with numbers the agent can click or
 * type into, and lists them. Runs in the page.
 */
function markElements() {
  const selector =
    'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[role=option],[contenteditable=""],[contenteditable=true]';
  const lines = [];
  let ref = 0;
  for (const element of document.querySelectorAll('[data-convoy-ref]'))
    element.removeAttribute('data-convoy-ref');
  for (const element of document.querySelectorAll(selector)) {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    if (!box.width || !box.height || style.visibility === 'hidden' || style.display === 'none')
      continue;
    if (element.type === 'hidden' || element.disabled) continue;
    // Stand-ins custom dropdowns keep for form validation: invisible and out of the tab order.
    if (element.closest('[aria-hidden="true"]') || (style.opacity === '0' && element.tabIndex < 0))
      continue;
    element.setAttribute('data-convoy-ref', String(++ref));
    const tag = element.tagName.toLowerCase();
    const kind =
      element.getAttribute('role') ??
      (tag === 'a'
        ? 'link'
        : tag === 'input'
          ? `${element.type || 'text'} field`
          : tag === 'select'
            ? 'select'
            : tag === 'textarea'
              ? 'text field'
              : 'button');
    const labelledBy = element
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .map((id) => document.getElementById(id)?.innerText ?? '')
      .join(' ')
      .trim();
    // Questions in many job forms sit in a nearby block, not a <label>.
    const nearby = () => {
      let node = element.parentElement;
      for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
        if (node.querySelectorAll('input,select,textarea').length > 1) return '';
        const text = node.innerText?.trim();
        if (text) return text;
      }
      return '';
    };
    const label = (
      element.getAttribute('aria-label') ||
      labelledBy ||
      element.labels?.[0]?.innerText ||
      element.innerText ||
      element.getAttribute('placeholder') ||
      element.getAttribute('title') ||
      (['input', 'textarea', 'select'].includes(tag) && nearby()) ||
      (tag === 'input' && !['checkbox', 'radio'].includes(element.type) ? '' : element.value) ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    // A checkbox or radio option is shown with the question its group answers.
    const group = (() => {
      if (!['checkbox', 'radio'].includes(element.type) || !element.name) return '';
      const members = [...document.getElementsByName(element.name)];
      if (members.length < 2) return '';
      const options = new Set(members.map((member) => member.labels?.[0]?.innerText.trim()));
      for (let node = element.parentElement, depth = 0; node && depth < 8; depth++, node = node.parentElement) {
        if (!members.every((member) => node.contains(member))) continue;
        const question = (node.querySelector('legend')?.innerText ?? node.innerText ?? '')
          .split('\n')
          .map((line) => line.trim())
          .find((line) => line.length > 2 && !options.has(line));
        if (question) return ` in "${question.slice(0, 120)}"`;
      }
      return '';
    })();
    // Custom dropdowns show their choice beside the input, not in it.
    const shown = () => {
      if (kind !== 'combobox' || element.value) return '';
      let node = element.parentElement;
      for (let depth = 0; node && depth < 3; depth++, node = node.parentElement) {
        if (node.querySelectorAll('input,select,textarea').length > 1) return '';
        const text = node.innerText?.trim();
        if (text && text !== label) return ` = "${text.replace(/\s+/g, ' ').slice(0, 60)}"`;
      }
      return '';
    };
    const value = ['checkbox', 'radio'].includes(element.type)
      ? element.checked
        ? ' (checked)'
        : ''
      : ['input', 'textarea', 'select'].includes(tag) && element.type !== 'password' && element.value
        ? ` = "${String(element.value).slice(0, 60)}"`
        : shown();
    const required =
      element.required || element.getAttribute('aria-required') === 'true' ? ' (required)' : '';
    lines.push(`[${ref}] ${kind} "${label}"${group}${required}${value}`);
    if (ref >= 150) break;
  }
  return lines;
}

/**
 * A headless Chromium the agent drives, one page per chat. Every request is
 * checked: `allow(host)` (the chat's Internet setting) for the web, never a
 * private address, and the agent's own app on localhost only through `local`,
 * which reaches the runner. The page's latest screenshot is kept for the chat.
 */
export function createAgentBrowser({
  load = () => import('playwright-core'),
  resolver = lookup,
} = {}) {
  let launching;
  const pages = new Map();

  async function browser() {
    launching ??= (async () => {
      const { chromium } = await load();
      const executablePath = await findBrowser(chromium);
      if (!executablePath)
        throw new Error(
          'No browser on the Convoy server. Install Chromium or Chrome there, or set CONVOY_BROWSER_PATH.',
        );
      const launched = await chromium.launch({
        executablePath,
        headless: true,
        chromiumSandbox: true,
        args: ['--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
      });
      launched.on('disconnected', () => {
        launching = undefined;
        pages.clear();
      });
      return launched;
    })().catch((error) => {
      launching = undefined;
      throw error;
    });
    return launching;
  }

  async function route(entry, route) {
    const request = route.request();
    const url = new URL(request.url());
    if (['data:', 'blob:', 'about:'].includes(url.protocol)) return route.continue();
    const main = request.isNavigationRequest() && request.frame() === entry.page.mainFrame();
    const refuse = (site) => {
      if (main) entry.blocked = site;
      return route.abort('blockedbyclient');
    };
    if (!['http:', 'https:'].includes(url.protocol)) return refuse(url.hostname);
    if (LOCAL_HOSTS.has(url.hostname)) {
      if (!entry.local) return refuse(url.hostname);
      try {
        const answer = await entry.local({
          port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
          method: request.method(),
          path: url.pathname + url.search,
          headers: await request.allHeaders(),
          body: request.postDataBuffer()?.toString('base64'),
        });
        return route.fulfill({
          status: answer.status,
          headers: Object.fromEntries(
            answer.headers.filter(
              ([name]) => !/^(content-encoding|transfer-encoding|content-length)$/i.test(name),
            ),
          ),
          body: Buffer.from(answer.body, 'base64'),
        });
      } catch (error) {
        entry.localError = error.message;
        return route.abort('connectionrefused');
      }
    }
    if (!entry.allow(url.hostname)) return refuse(url.hostname);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    try {
      const addresses = isIP(host) ? [{ address: host }] : await resolver(host, { all: true });
      if (!addresses.length || addresses.some((entry) => addressIsPrivate(entry.address)))
        return refuse(url.hostname);
    } catch {
      return route.abort('namenotresolved');
    }
    return route.continue();
  }

  async function pageFor(key, { allow, local }) {
    let entry = pages.get(key);
    if (!entry) {
      const context = await (
        await browser()
      ).newContext({ viewport: VIEWPORT, serviceWorkers: 'block', acceptDownloads: false });
      entry = { key, context, page: await context.newPage(), frame: undefined, frames: 0 };
      entry.page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
      await context.route('**/*', (handled) => route(entry, handled));
      // WebSockets skip request routing, so none are opened.
      await context.routeWebSocket(/.*/, (socket) => socket.close());
      pages.set(key, entry);
    }
    entry.allow = allow;
    entry.local = local;
    clearTimeout(entry.idle);
    entry.idle = setTimeout(() => void close(key), IDLE_MS);
    entry.idle.unref?.();
    return entry;
  }

  /** What the agent sees after each step: title, address, text and numbered elements. */
  async function look(entry) {
    await entry.page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
    // Pages built by scripts are blank at first: wait briefly for the network to settle and text to show.
    await entry.page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    await entry.page
      .waitForFunction(() => Boolean(document.body?.innerText.trim()), null, { timeout: 3000 })
      .catch(() => {});
    entry.frame = await entry.page
      .screenshot({ type: 'jpeg', quality: 70 })
      .catch(() => entry.frame);
    entry.frames++;
    const elements = await entry.page.evaluate(markElements).catch(() => []);
    const html = await entry.page.content().catch(() => '');
    const { title, text } = pageText(html, entry.page.url());
    return {
      url: entry.page.url(),
      title,
      text: text.slice(0, MAX_TEXT),
      ...(text.length > MAX_TEXT ? { truncated: true } : {}),
      elements,
    };
  }

  async function act(key, gates, step) {
    const entry = await pageFor(key, gates);
    entry.blocked = undefined;
    entry.localError = undefined;
    try {
      await step(entry.page);
    } catch (error) {
      if (error instanceof SiteNotAllowed) throw error;
      if (entry.blocked) throw new SiteNotAllowed(entry.blocked);
      if (entry.localError) throw new Error(entry.localError);
      throw new Error(String(error.message ?? error).split('\n')[0]);
    }
    if (entry.blocked) throw new SiteNotAllowed(entry.blocked);
    return look(entry);
  }

  const element = (page, ref) => page.locator(`[data-convoy-ref="${Number(ref)}"]`);

  async function close(key) {
    const entry = pages.get(key);
    if (!entry) return;
    pages.delete(key);
    clearTimeout(entry.idle);
    await entry.context.close().catch(() => {});
    if (!pages.size && launching) {
      const launched = await launching.catch(() => undefined);
      launching = undefined;
      await launched?.close().catch(() => {});
    }
  }

  return {
    open: (key, url, gates) =>
      act(key, gates, async (page) => {
        const target = new URL(url);
        if (!LOCAL_HOSTS.has(target.hostname) && !gates.allow(target.hostname))
          throw new SiteNotAllowed(target.hostname);
        await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
      }),
    read: (key, gates) =>
      act(key, gates, async (page) => {
        if (page.url() === 'about:blank')
          throw new Error('No page is open: the browser may have restarted. Open the page again with browser_open.');
      }),
    click: (key, ref, gates) =>
      act(key, gates, async (page) => {
        await element(page, ref).click({ timeout: 10000 });
        await page.waitForTimeout(400);
      }),
    type: (key, ref, text, submit, gates) =>
      act(key, gates, async (page) => {
        await element(page, ref).fill(text, { timeout: 10000 });
        if (submit) await element(page, ref).press('Enter');
        await page.waitForTimeout(submit ? 600 : 100);
      }),
    select: (key, ref, label, gates) =>
      act(key, gates, async (page) => {
        const field = element(page, ref);
        if (await field.evaluate((node) => node.tagName === 'SELECT'))
          return field.selectOption({ label }, { timeout: 10000 });
        // A custom dropdown: open it, narrow it by typing when it takes text, and pick the option.
        await field.click({ timeout: 10000 });
        if (await field.evaluate((node) => node.tagName === 'INPUT')) await field.fill(label);
        const option = page.getByRole('option', { name: label, exact: true }).first();
        // The click may have closed a list that was already open.
        if (!(await option.isVisible())) await field.click({ timeout: 10000 });
        await option.click({ timeout: 5000 });
        await page.waitForTimeout(200);
      }),
    upload: (key, ref, file, gates) =>
      act(key, gates, async (page) => {
        const target = element(page, ref);
        if (await target.evaluate((node) => node.tagName === 'INPUT' && node.type === 'file'))
          return target.setInputFiles(file, { timeout: 10000 });
        // An upload button opens the file picker: answer it with the file.
        const [chooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: 10000 }),
          target.click({ timeout: 10000 }),
        ]);
        await chooser.setFiles(file);
        await page.waitForTimeout(500);
      }),
    back: (key, gates) => act(key, gates, (page) => page.goBack({ timeout: 15000 })),
    /** A person's own input: x and y run 0 to 1 across the page. */
    input: (key, input, gates) =>
      act(key, gates, async (page) => {
        const at = (value, size) => Math.round(Math.min(Math.max(Number(value) || 0, 0), 1) * size);
        if (input.kind === 'click') await page.mouse.click(at(input.x, VIEWPORT.width), at(input.y, VIEWPORT.height));
        else if (input.kind === 'type') await page.keyboard.type(String(input.text ?? '').slice(0, 2000));
        else if (input.kind === 'key') {
          if (!KEYS.has(input.key)) throw new Error('That key isn’t supported.');
          await page.keyboard.press(input.key);
        } else if (input.kind === 'scroll') await page.mouse.wheel(0, Math.max(-5000, Math.min(5000, Number(input.dy) || 0)));
        else if (input.kind === 'back') await page.goBack({ timeout: 15000 });
        else if (input.kind === 'forward') await page.goForward({ timeout: 15000 });
        else if (input.kind === 'reload') await page.reload({ timeout: 30000 });
        else throw new Error('Unknown browser input.');
        await page.waitForTimeout(300);
      }),
    /** The latest screenshot of a chat's page, and how many there have been. */
    frame: (key) => {
      const entry = pages.get(key);
      return entry?.frame ? { bytes: entry.frame, count: entry.frames } : undefined;
    },
    close,
    async closeAll() {
      await Promise.all([...pages.keys()].map(close));
    },
  };
}
