import { existsSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { addressIsPrivate } from './public-http.mjs';
import { SiteNotAllowed } from './web-reader.mjs';

const VIEWPORT = { width: 1280, height: 800 };
const IDLE_MS = 15 * 60_000;
const MAX_TEXT = 12000;
// A busy computer can take a while to make an element ready to click or type into.
const ACTION_MS = 30000;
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
    // Short answer buttons, like Yes / No, sit together in a block that asks the question.
    const choiceQuestion = () => {
      let answers;
      for (let node = element.parentElement, depth = 0; node && depth < 4; depth++, node = node.parentElement) {
        const buttons = [...node.querySelectorAll('button,[role=button],[role=radio]')];
        if (buttons.length > 6 || node.querySelectorAll('input,select,textarea').length > 1) return '';
        if (buttons.length < 2) continue;
        const words = buttons.map((button) => button.innerText.trim()).filter(Boolean);
        const lines = (node.innerText ?? '')
          .split('\n')
          .map((line) => words.reduce((rest, word) => rest.replace(word, ''), line).trim())
          .filter((line) => line.length > 2);
        // The buttons' own block holds nothing but the answers.
        if (!answers) {
          if (lines.length) return '';
          answers = words;
          continue;
        }
        if (lines.length) return ` in "${lines[0].slice(0, 120)}"`;
      }
      return '';
    };
    // A checkbox or radio option is shown with the question its group answers.
    const group = (() => {
      if (kind === 'button' && label.length <= 20) return choiceQuestion();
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
  // Suggestion lists and other clickable text built from plain elements, such as a
  // location field's matches: short visible text under a pointer, outside anything numbered.
  for (const element of document.body?.querySelectorAll('div,span,li,p,td') ?? []) {
    if (ref >= 150) break;
    if (element.childElementCount || element.closest('[data-convoy-ref]')) continue;
    // The text of a checkbox or radio's own label is that option, already numbered.
    if (element.closest('label')?.querySelector('[data-convoy-ref][type=checkbox],[data-convoy-ref][type=radio]')) continue;
    const style = getComputedStyle(element);
    if (style.cursor !== 'pointer' || style.visibility === 'hidden' || style.pointerEvents === 'none') continue;
    const box = element.getBoundingClientRect();
    const text = element.innerText?.replace(/\s+/g, ' ').trim();
    if (!box.width || !box.height || !text || text.length > 100) continue;
    element.setAttribute('data-convoy-ref', String(++ref));
    lines.push(`[${ref}] clickable "${text}"`);
  }
  return lines;
}

const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta']);
/** A key, or a combination like Control+A or Shift+Tab. */
const KEY_NAMES = new Map(
  [...KEYS, ...MODIFIERS, 'Space'].map((name) => [name.toLowerCase(), name]).concat([['ctrl', 'Control'], ['cmd', 'Meta'], ['esc', 'Escape'], ['return', 'Enter']]),
);
/** Key names as people write them: END, ctrl+a, Esc. */
const keyName = (keys) =>
  String(keys ?? '')
    .split('+')
    .map((part) => KEY_NAMES.get(part.trim().toLowerCase()) ?? part.trim())
    .join('+');
const validKeys = (keys) => {
  const parts = String(keys ?? '').split('+');
  const last = parts.pop();
  return (
    parts.every((part) => MODIFIERS.has(part)) &&
    new Set(parts).size === parts.length &&
    (KEYS.has(last) || /^[A-Za-z0-9]$/.test(last) || /^F([1-9]|1[0-2])$/.test(last) || last === 'Space')
  );
};
const clean = (text) =>
  String(text)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
const pixel = (value, size) => Math.round(Math.min(Math.max(Number(value) || 0, 0), size - 1));

/** Draws each numbered element's number over it. Runs in the page. */
function drawMarks() {
  document.getElementById('convoy-marks')?.remove();
  const layer = document.createElement('div');
  layer.id = 'convoy-marks';
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
  for (const element of document.querySelectorAll('[data-convoy-ref]')) {
    const box = element.getBoundingClientRect();
    if (box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) continue;
    const outline = document.createElement('div');
    outline.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;outline:2px solid #e8590c`;
    const badge = document.createElement('div');
    badge.textContent = element.getAttribute('data-convoy-ref');
    badge.style.cssText = `position:fixed;left:${Math.max(box.left - 2, 0)}px;top:${Math.max(box.top - 16, 0)}px;background:#e8590c;color:#fff;font:bold 12px/14px sans-serif;padding:0 3px;border-radius:3px`;
    layer.append(outline, badge);
  }
  document.documentElement.append(layer);
}

/**
 * A headless Chromium the agent drives, one page per chat. Every request is
 * checked: `allow(host)` (the chat's Internet setting) for the web, never a
 * private address, and the agent's own app on localhost only through `local`,
 * which reaches the runner. The page's latest screenshot is kept for the chat.
 */
// Inspect rendered text only. Match literal phrases and return a short verbatim
// excerpt rather than another complete page snapshot.
function submissionEvidence({ confirmationTexts, errorTexts }) {
  const text = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();
  function excerpt(phrases) {
    for (const phrase of phrases) {
      const needle = phrase.replace(/\s+/g, ' ').trim();
      const start = lower.indexOf(needle.toLowerCase());
      if (needle && start >= 0) return text.slice(start, start + Math.max(needle.length, 160));
    }
    return '';
  }
  const active = document.activeElement;
  const humanChallenge = /\b(?:verify (?:that )?you are human|confirm (?:that )?you are human|solve (?:the )?captcha|i(?:'m| am) not a robot|verifique que (?:você )?é humano)\b/i.test(text);
  const mailed = /\b(?:(?:sent|emailed|enviamos|enviado)\b.{0,90}\b(?:code|código)\b.{0,110}\b(?:e-?mail|@)|(?:code|código)\b.{0,50}\b(?:sent|enviado)\b.{0,100}\b(?:e-?mail|@)|emailed (?:you )?(?:a |the )?(?:verification |security )?code)\b/i.test(text);
  const visibleCode = [...document.querySelectorAll('input:not([type=hidden]):not([disabled])')].some(input =>
    input.getClientRects().length > 0 && (input.autocomplete === 'one-time-code' ||
      /(?:verification|security|confirmation|email) code|código/i.test(
        [input.getAttribute('aria-label'), input.placeholder, ...Array.from(input.labels ?? [], label => label.innerText)].join(' '),
      )));
  return {
    humanChallenge, emailChallenge: mailed && visibleCode,
    confirmation: excerpt(confirmationTexts),
    error: excerpt(errorTexts),
    validation: active?.matches(':invalid') ? String(active.validationMessage ?? '').slice(0, 160) : '',
  };
}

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
    let main = request.isNavigationRequest();
    try {
      main &&= request.frame() === entry.page.mainFrame();
    } catch {
      // A new tab's first navigation comes before its frame does: it is that tab's main page.
    }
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
    // The setting decides which sites the agent visits. Like any browser, an approved page
    // loads its own scripts, styles and frames from wherever it keeps them.
    if (!entry.allow(url.hostname) && (main || !pageAllowed(entry))) return refuse(url.hostname);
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

  function pageAllowed(entry) {
    try {
      const page = new URL(entry.page.url());
      return ['http:', 'https:'].includes(page.protocol) && entry.allow(page.hostname);
    } catch {
      return false;
    }
  }

  async function pageFor(key, { allow, local }) {
    let entry = pages.get(key);
    if (!entry) {
      const context = await (
        await browser()
      ).newContext({ viewport: VIEWPORT, serviceWorkers: 'block', acceptDownloads: false });
      entry = { key, context, page: await context.newPage(), frame: undefined, frames: 0 };
      entry.page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
      // A link that opens a new tab, like many Apply buttons, takes the agent with it.
      context.on('page', (opened) => {
        opened.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
        entry.page = opened;
      });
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
  async function look(entry, offset = 0) {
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
    const title = await entry.page.title().catch(() => '');
    // The text a person sees, form questions, errors and suggestions included.
    const text = clean(await entry.page.evaluate(() => document.body?.innerText ?? '').catch(() => ''));
    const next = offset + MAX_TEXT < text.length ? offset + MAX_TEXT : undefined;
    return {
      url: entry.page.url(),
      title,
      text: text.slice(offset, offset + MAX_TEXT),
      ...(next ? { nextOffset: next } : {}),
      elements,
    };
  }

  async function act(key, gates, step, offset) {
    const entry = await pageFor(key, gates);
    entry.blocked = undefined;
    entry.localError = undefined;
    try {
      await step(entry.page);
    } catch (error) {
      if (error instanceof SiteNotAllowed) throw error;
      if (entry.blocked) throw new SiteNotAllowed(entry.blocked);
      if (entry.localError) throw new Error(entry.localError);
      const message = String(error.message ?? error);
      const cover = message.match(/- (<[^\n]*?) (?:from [^\n]*? )?intercepts pointer events/)?.[1];
      if (cover)
        throw new Error(`Something covers that element, such as a cookie banner or dialog: ${cover.slice(0, 160)}. Close or accept it first, then try again.`);
      throw new Error(message.split('\n')[0]);
    }
    if (entry.blocked) throw new SiteNotAllowed(entry.blocked);
    return look(entry, offset);
  }

  const element = (page, ref) => page.locator(`[data-convoy-ref="${Number(ref)}"]`);

  async function submitForm(key, args, gates, { beforeClick, signal, emailChallengeUrl }) {
    const entry = pages.get(key);
    if (!entry?.page || entry.page.url() === 'about:blank') throw new Error('Read the application form first.');
    const page = entry.page;
    const host = new URL(page.url()).hostname;
    if (LOCAL_HOSTS.has(host) ? !gates.local : !gates.allow(host)) throw new SiteNotAllowed(host);
    entry.allow = gates.allow;
    entry.local = gates.local;
    entry.blocked = undefined;
    entry.localError = undefined;
    const confirmationTexts = args.confirmationTexts.map(phrase => phrase.replace(/\s+/g, ' ').trim());
    if (confirmationTexts.some(phrase => phrase.length < 12)) throw new Error('Use literal confirmation phrases of at least 12 characters.');
    const evidence = { confirmationTexts, errorTexts: args.errorTexts ?? [] };
    // Sites often show the label in capitals with CSS, so its name is matched without case or extra spaces.
    const name = new RegExp(`^\\s*${args.label.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}\\s*$`, 'i');
    const button = element(page, args.ref).and(page.getByRole('button', { name }));
    const startingUrl = page.url();
    const initial = await page.evaluate(submissionEvidence, evidence);
    if (emailChallengeUrl) {
      if (startingUrl !== emailChallengeUrl || initial.humanChallenge || !initial.emailChallenge || initial.confirmation)
        throw new Error('The original email verification form is no longer visible.');
      if (!/^(?:verify|confirm)(?: (?:email(?: address)?|code|verification code))?$|^(?:verificar|confirmar)(?: (?:e-mail|email|código))?$/i.test(args.label))
        throw new Error('Use the dedicated email verification button.');
    } else if (initial.confirmation || initial.error || initial.humanChallenge || initial.emailChallenge) {
      return { status: 'blocked', url: startingUrl, title: await page.title(),
        text: initial.error || 'Confirmation text was already visible before clicking. Reconcile the form first.' };
    }
    const codeField = emailChallengeUrl && element(page, args.codeRef).and(
      page.locator('input[autocomplete="one-time-code"]').or(
        page.getByLabel(/(?:verification|security|confirmation|email) code|código/i).and(page.locator('input')),
      ),
    );
    await button.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    try {
      await button.click({ trial: true, timeout: 3000 });
    } catch {
      throw new Error(`No button "${args.label}" is ready at that number. Nothing was clicked or submitted; read the page and try again.`);
    }
    if (codeField && !(await codeField.isVisible())) throw new Error('Read the visible email code field first.');
    if (entry.page !== page || startingUrl !== page.url() || entry.blocked)
      throw new Error('The form changed before submission. Read it again.');
    if (signal?.aborted) throw new Error('Submission stopped before clicking.');
    await beforeClick();
    let result = { status: 'unconfirmed', text: 'No receipt was verified. Check the employer site before any retry.' };
    try {
      if (!signal?.aborted && entry.page === page && startingUrl === page.url()) {
        if (codeField) await codeField.fill(args.code, { timeout: 3000 });
        if (startingUrl === page.url()) await button.click({ timeout: 5000, noWaitAfter: true });
        const expires = Date.now() + (args.timeoutSeconds ?? 20) * 1000;
        while (!signal?.aborted && !entry.blocked && !entry.localError && Date.now() < expires) {
          const visible = await entry.page.evaluate(submissionEvidence, evidence).catch(() => null);
          if (!emailChallengeUrl && visible?.humanChallenge) {
            result = { status: 'awaiting_human', text: 'The site requires human verification.' };
            break;
          }
          const sameOrigin = new URL(entry.page.url()).origin === new URL(startingUrl).origin;
          if (!emailChallengeUrl && sameOrigin && visible?.emailChallenge && !visible.confirmation) {
            result = { status: 'awaiting_email_code', text: 'The application site sent an email verification code.' };
            break;
          }
          if (visible?.validation || (visible?.error && (!emailChallengeUrl || !visible.emailChallenge))) {
            result = { status: 'blocked', text: visible.error || visible.validation };
            break;
          }
          if (visible?.confirmation) {
            result = { status: 'confirmed', text: visible.confirmation };
            break;
          }
          await delay(200, undefined, { signal });
        }
      }
    } catch {
      // A click failure or interrupted navigation can occur after the site
      // received the request. Never replay the click to find out.
    }
    entry.frame = await entry.page.screenshot({ type: 'jpeg', quality: 70, timeout: 2000 }).catch(() => entry.frame);
    entry.frames++;
    return { ...result, url: entry.page.url(), title: await entry.page.title().catch(() => '') };
  }

  /** Types like a person, key by key, so search boxes and suggestions respond. Long text is pasted in. */
  async function typeInto(page, ref, text) {
    const field = element(page, ref);
    await field.fill('', { timeout: ACTION_MS });
    if (text.length > 200) await field.fill(text, { timeout: ACTION_MS });
    else await field.pressSequentially(text, { delay: 10, timeout: ACTION_MS });
  }

  /** Picks an option by its label, in a native dropdown or a custom one. */
  async function choose(page, ref, label) {
    const field = element(page, ref);
    if (await field.evaluate((node) => node.tagName === 'SELECT'))
      return field.selectOption({ label }, { timeout: ACTION_MS });
    // A custom dropdown: open it, narrow it by typing when it takes text, and pick the option.
    await field.click({ timeout: ACTION_MS });
    if (await field.evaluate((node) => node.tagName === 'INPUT')) await field.fill(label);
    const listId = await field.getAttribute('aria-controls');
    const list = listId ? page.locator(`[id=${JSON.stringify(listId)}]`) : page;
    let option = list.getByRole('option', { name: label, exact: true }).first();
    // The click may have closed a list that was already open.
    if (!(await option.isVisible())) await field.click({ timeout: ACTION_MS });
    if (!(await option.isVisible().catch(() => false))) {
      // A place or company search rarely words it the same way: take the first suggestion that
      // starts like the text, or say which ones there are.
      await list.getByRole('option').first().waitFor({ timeout: 3000 }).catch(() => {});
      const names = (await list.getByRole('option').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean);
      const head = label.split(',')[0].trim().toLowerCase();
      const match = names.find((text) => text.toLowerCase().startsWith(head)) ?? names.find((text) => text.toLowerCase().includes(head));
      if (!match) throw new Error(names.length ? `No option "${label}". Options: ${names.slice(0, 8).join(' | ')}` : `No options appeared for "${label}".`);
      option = list.getByRole('option', { name: match, exact: true }).first();
    }
    await option.click({ timeout: 5000 });
    await page.waitForTimeout(200);
  }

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
    read: (key, gates, offset = 0) =>
      act(
        key,
        gates,
        async (page) => {
          if (page.url() === 'about:blank')
            throw new Error('No page is open: the browser may have restarted. Open the page again with browser_open.');
        },
        offset,
      ),
    /** Desktop-style control for the agent: x and y are pixels on the screenshot. */
    clickAt: (key, x, y, gates) =>
      act(key, gates, async (page) => {
        await page.mouse.click(pixel(x, VIEWPORT.width), pixel(y, VIEWPORT.height));
        await page.waitForTimeout(400);
      }),
    press: (key, keys, gates) =>
      act(key, gates, async (page) => {
        const named = keyName(keys);
        if (!validKeys(named)) throw new Error('That key isn’t supported.');
        await page.keyboard.press(named.replace(/Space$/, ' '));
        await page.waitForTimeout(300);
      }),
    scroll: (key, { ref, dy = 600 }, gates) =>
      act(key, gates, async (page) => {
        if (ref) await element(page, ref).scrollIntoViewIfNeeded({ timeout: ACTION_MS });
        else {
          await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
          await page.mouse.wheel(0, Math.max(-5000, Math.min(5000, Number(dy) || 0)));
        }
        await page.waitForTimeout(400);
      }),
    hover: (key, ref, gates) =>
      act(key, gates, async (page) => {
        await element(page, ref).hover({ timeout: ACTION_MS });
        await page.waitForTimeout(300);
      }),
    wait: (key, seconds, gates) =>
      act(key, gates, (page) => page.waitForTimeout(Math.min(Math.max(Number(seconds) || 1, 1), 10) * 1000)),
    /** A screenshot with each numbered element's number drawn on it, for the agent. */
    async markedFrame(key) {
      const entry = pages.get(key);
      if (!entry || entry.page.url() === 'about:blank') return undefined;
      await entry.page.evaluate(drawMarks).catch(() => {});
      try {
        return await entry.page.screenshot({ type: 'jpeg', quality: 70 });
      } finally {
        await entry.page.evaluate(() => document.getElementById('convoy-marks')?.remove()).catch(() => {});
      }
    },
    click: (key, ref, gates) =>
      act(key, gates, async (page) => {
        await element(page, ref).click({ timeout: ACTION_MS });
        await page.waitForTimeout(400);
      }),
    submitForm,
    type: (key, ref, text, submit, gates) =>
      act(key, gates, async (page) => {
        await typeInto(page, ref, text);
        if (submit) await element(page, ref).press('Enter');
        await page.waitForTimeout(submit ? 600 : 300);
      }),
    /** Several fields in one step: text typed, an option chosen or a box checked. */
    fill: (key, fields, gates) =>
      act(key, gates, async (page) => {
        for (const [index, field] of fields.entries()) {
          try {
            if (!(await element(page, field.ref).count()))
              throw new Error('No element has that number. Look at the page again.');
            if (field.option !== undefined) await choose(page, field.ref, field.option);
            else if (field.checked !== undefined) await element(page, field.ref).setChecked(Boolean(field.checked), { timeout: ACTION_MS });
            else await typeInto(page, field.ref, String(field.text ?? ''));
          } catch (error) {
            throw new Error(`Field ${index + 1} (ref ${field.ref}): ${String(error.message ?? error).split('\n')[0]}`);
          }
        }
        await page.waitForTimeout(300);
      }),
    select: (key, ref, label, gates) => act(key, gates, (page) => choose(page, ref, label)),
    upload: (key, ref, file, gates) =>
      act(key, gates, async (page) => {
        const target = element(page, ref);
        if (await target.evaluate((node) => node.tagName === 'INPUT' && node.type === 'file'))
          return target.setInputFiles(file, { timeout: ACTION_MS });
        // An upload button opens the file picker: answer it with the file.
        const [chooser] = await Promise.all([
          page.waitForEvent('filechooser', { timeout: ACTION_MS }),
          target.click({ timeout: ACTION_MS }),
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
    /** A fresh screenshot of a chat's page, kept as its latest frame too. */
    async capture(key) {
      const entry = pages.get(key);
      if (!entry) return undefined;
      entry.frame = await entry.page.screenshot({ type: 'jpeg', quality: 75, timeout: 5000 });
      entry.frames++;
      return entry.frame;
    },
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
