import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createAgentBrowser } from '../../apps/daemon/src/adapters/agent-browser.mjs';

const chromium = [
  process.env.CONVOY_BROWSER_PATH,
  '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
const page = (html) => ({
  status: 200,
  headers: [['content-type', 'text/html; charset=utf-8']],
  body: Buffer.from(html).toString('base64'),
});
const app = {
  '/login': `<title>Sign in</title><h1>Sign in</h1><form action="/done" method="post">
    <label for="e">Email</label><input id="e" name="email"><button>Sign in</button></form>`,
  '/done': `<title>Done</title><p>Welcome</p><a href="https://elsewhere.example/">Out</a>`,
};

test(
  'the agent opens its app on localhost, types, submits and sees the result',
  { skip: !chromium },
  async (t) => {
    process.env.CONVOY_BROWSER_PATH = chromium;
    const browser = createAgentBrowser();
    t.after(() => browser.closeAll());
    const asked = [];
    const gates = {
      allow: () => false,
      local: async (request) => {
        asked.push(`${request.method} ${request.port}${request.path}`);
        return page(app[request.path] ?? '<p>missing</p>');
      },
    };
    const opened = await browser.open('chat-1', 'http://localhost:3000/login', gates);
    assert.equal(opened.title, 'Sign in');
    assert.deepEqual(opened.elements, ['[1] text field "Email"', '[2] button "Sign in"']);
    const done = await browser.type('chat-1', 1, 'me@example.com', true, gates);
    assert.equal(done.title, 'Done');
    assert.match(done.text, /Welcome/);
    assert.deepEqual(asked, ['GET 3000/login', 'POST 3000/done']);
    assert.ok(browser.frame('chat-1').bytes.length > 1000, 'a screenshot is kept for the chat');

    await browser.back('chat-1', gates);
    await browser.input('chat-1', { kind: 'key', key: 'Tab' }, gates);
    const typed = await browser.input('chat-1', { kind: 'type', text: 'you@example.com' }, gates);
    assert.equal(
      typed.elements[0],
      '[1] text field "Email" = "you@example.com"',
      'a person can type into the page',
    );
    await assert.rejects(
      browser.input('chat-1', { kind: 'key', key: 'Meta' }, gates),
      /isn’t supported/,
    );
    await browser.open('chat-1', 'http://localhost:3000/done', gates);

    await assert.rejects(
      browser.click('chat-1', 1, gates),
      (error) => error.site === 'elsewhere.example',
    );
    await assert.rejects(
      browser.open('chat-1', 'https://elsewhere.example/', gates),
      (error) => error.site === 'elsewhere.example',
    );
    await assert.rejects(
      browser.open('chat-2', 'http://localhost:3000/login', { allow: () => true }),
      (error) => error.site === 'localhost',
      'without a runner to reach, localhost is refused',
    );
  },
);
