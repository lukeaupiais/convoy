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

test('a signed-in browser session selects an option, uploads exact bytes, and reads the receipt', { skip: !chromium }, async t => {
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  let signedIn = false;
  let submissions = 0;
  const gates = {
    allow: () => false,
    local: async request => {
      if (request.path === '/login') return page(`<title>Sign in</title><form action="/apply" method="post">
        <label for="pass">Passcode</label><input id="pass" name="pass" type="password" required>
        <button>Sign in</button></form>`);
      const body = Buffer.from(request.body ?? '', 'base64').toString('utf8');
      if (request.path === '/apply' && body === 'pass=fixture-only') {
        signedIn = true;
        return page(`<title>Apply</title><form action="/receipt" method="post" enctype="multipart/form-data">
          <label for="location">Location</label><select id="location" name="location"><option value="">Choose</option><option>Brazil</option></select>
          <label for="resume">Resume</label><input id="resume" name="resume" type="file" required>
          <button>Submit</button></form>`);
      }
      assert.equal(request.path, '/receipt');
      assert.equal(signedIn, true);
      assert.match(body, /Brazil/);
      assert.match(body, /filename="fixture.txt"/);
      assert.match(body, /Synthetic upload content/);
      submissions++;
      return page('<title>Application received</title><p>Receipt TEST-001</p>');
    },
  };
  const key = 'signed-in-application';
  const login = await browser.open(key, 'http://localhost:3000/login', gates);
  assert.match(login.elements[0], /password field/);
  await browser.input(key, { kind: 'key', key: 'Tab' }, gates);
  const typed = await browser.input(key, { kind: 'type', text: 'fixture-only' }, gates);
  assert.doesNotMatch(JSON.stringify(typed), /fixture-only/);
  const application = await browser.input(key, { kind: 'key', key: 'Enter' }, gates);
  assert.equal(application.title, 'Apply');
  await browser.select(key, 1, 'Brazil', gates);
  await browser.upload(key, 2, { name: 'fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic upload content') }, gates);
  const received = await browser.click(key, 3, gates);
  assert.match(received.text, /Receipt TEST-001/);
  assert.equal(submissions, 1);
});

test(
  'a page that builds itself with scripts is read once it renders, with its form questions labelled',
  { skip: !chromium },
  async (t) => {
    process.env.CONVOY_BROWSER_PATH = chromium;
    const browser = createAgentBrowser();
    t.after(() => browser.closeAll());
    const gates = {
      allow: () => false,
      local: async (request) =>
        request.path === '/jobs.json'
          ? { ...page('[]'), headers: [['content-type', 'application/json']] }
          : page(`<title>Jobs</title><div id="root"></div><script>
              fetch('/jobs.json').then(() => setTimeout(() => {
                document.getElementById('root').innerHTML = '<h1>AI Engineer</h1>' +
                  '<span id="q">English level</span><input aria-labelledby="q" aria-required="true">' +
                  '<input required tabindex="-1" style="opacity:0">' +
                  '<div><div>Where are you based?</div><div><textarea required></textarea></div></div>' +
                  '<div><div>Which have you built?</div><ul>' +
                  '<li><label><input type="checkbox" name="built" value="a" checked>RAG</label></li>' +
                  '<li><label><input type="checkbox" name="built" value="b">Evals</label></li></ul></div>';
              }, 300));
            </script>`),
    };
    await assert.rejects(browser.read('chat-2', gates), /Open the page again/);
    const opened = await browser.open('chat-2', 'http://localhost:3000/jobs', gates);
    assert.match(opened.text, /AI Engineer/);
    assert.deepEqual(opened.elements, [
      '[1] text field "English level" (required)',
      '[2] text field "Where are you based?" (required)',
      '[3] checkbox field "RAG" in "Which have you built?" (checked)',
      '[4] checkbox field "Evals" in "Which have you built?"',
    ]);
  },
);

test('custom dropdowns show their options and choice, and an upload button takes the file', { skip: !chromium }, async (t) => {
  process.env.CONVOY_BROWSER_PATH = chromium;
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  let uploaded;
  const gates = {
    allow: () => false,
    local: async (request) => {
      if (request.path === '/receipt') {
        uploaded = Buffer.from(request.body ?? '', 'base64').toString('utf8');
        return page('<title>Received</title><p>Thank you for applying</p>');
      }
      return page(`<title>Apply</title><form action="/receipt" method="post" enctype="multipart/form-data">
        <label id="lvl">English level</label>
        <div><div><span id="shown"></span><input id="combo" role="combobox" aria-labelledby="lvl" autocomplete="off"></div></div>
        <div id="menu" hidden><div role="option">Professional</div><div role="option">Native or bilingual</div></div>
        <button type="button" id="attach">Attach résumé</button><input type="file" name="resume" id="file" style="display:none">
        <button>Submit</button></form>
        <script>
          combo.onclick = () => { menu.hidden = !menu.hidden; };
          combo.oninput = () => { menu.hidden = false; };
          for (const option of menu.children) option.onclick = () => { shown.textContent = option.textContent; combo.value = ''; menu.hidden = true; };
          attach.onclick = () => file.click();
        </script>`);
    },
  };
  const key = 'custom-controls';
  const opened = await browser.open(key, 'http://localhost:3000/apply', gates);
  assert.equal(opened.elements[0], '[1] combobox "English level"');
  const listed = await browser.click(key, 1, gates);
  assert.ok(listed.elements.includes('[3] option "Native or bilingual"'), 'an open list shows its options');
  const chosen = await browser.select(key, 1, 'Native or bilingual', gates);
  assert.equal(chosen.elements[0], '[1] combobox "English level" = "Native or bilingual"');
  await browser.upload(key, 2, { name: 'cv.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF synthetic') }, gates);
  const received = await browser.click(key, 3, gates);
  assert.match(received.text, /Thank you for applying/);
  assert.match(uploaded, /filename="cv.pdf"/);
});

test('the agent clicks points, presses keys, scrolls, follows new tabs and sees numbered screenshots', { skip: !chromium }, async (t) => {
  process.env.CONVOY_BROWSER_PATH = chromium;
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  const gates = {
    allow: () => false,
    local: async (request) =>
      page(
        request.path === '/apply'
          ? '<title>Application</title><p>Application form</p>'
          : `<title>Job</title><div id="spot" style="position:absolute;left:600px;top:300px;width:80px;height:40px"
              onclick="this.textContent='spot hit'"></div>
            <input id="name" aria-label="Name" onkeydown="if (event.key === 'Escape') this.value = 'escaped'">
            <div style="height:3000px"></div><p id="end">Bottom of page</p>
            <a href="/apply" target="_blank">Apply</a>`,
      ),
  };
  const key = 'desktop-style';
  await browser.open(key, 'http://localhost:3000/job', gates);
  const clicked = await browser.clickAt(key, 620, 310, gates);
  assert.match(clicked.text, /spot hit/);
  await browser.click(key, 1, gates);
  const pressed = await browser.press(key, 'Escape', gates);
  assert.equal(pressed.elements[0], '[1] text field "Name" = "escaped"');
  await assert.rejects(browser.press(key, 'Control+Hyper', gates), /isn’t supported/);
  await browser.scroll(key, { dy: 2500 }, gates);
  const marked = await browser.markedFrame(key);
  assert.ok(marked.length > 1000, 'a numbered screenshot is made for the agent');
  const applied = await browser.click(key, 2, gates);
  assert.equal(applied.title, 'Application', 'a link to a new tab takes the agent there');
});

test('a form is filled in one step, typing key by key, and its errors and suggestions show in the text', { skip: !chromium }, async (t) => {
  process.env.CONVOY_BROWSER_PATH = chromium;
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  const gates = {
    allow: () => false,
    local: async () =>
      page(`<title>Apply</title><form onsubmit="event.preventDefault(); error.textContent = 'Please choose a location from the list'">
        <label for="name">Name</label><input id="name">
        <label for="loc">Location</label><input id="loc" onkeyup="hints.textContent = this.value ? 'São Paulo, BRA' : ''">
        <div id="hints"></div>
        <label for="level">Level</label><select id="level"><option>Junior</option><option>Senior</option></select>
        <label><input type="checkbox" id="agree">I agree</label>
        <div role="alert" id="error"></div><button>Submit</button></form>`),
  };
  const key = 'one-step-form';
  await browser.open(key, 'http://localhost:3000/apply', gates);
  const filled = await browser.fill(key, [
    { ref: 1, text: 'Luke' },
    { ref: 2, text: 'Sao' },
    { ref: 3, option: 'Senior' },
    { ref: 4, checked: true },
  ], gates);
  assert.match(filled.text, /São Paulo, BRA/, 'suggestions that need real key presses appear');
  assert.deepEqual(filled.elements.slice(0, 4), [
    '[1] text field "Name" = "Luke"',
    '[2] text field "Location" = "Sao"',
    '[3] select "Level" = "Senior"',
    '[4] checkbox field "I agree" (checked)',
  ]);
  const submitted = await browser.click(key, 5, gates);
  assert.match(submitted.text, /Please choose a location from the list/, 'a form error inside the form is seen');
  await assert.rejects(browser.fill(key, [{ ref: 99, text: 'x' }], gates), /Field 1 \(ref 99\)/);
});

test('plain clickable suggestions get numbers the agent can click', { skip: !chromium }, async (t) => {
  process.env.CONVOY_BROWSER_PATH = chromium;
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  const gates = {
    allow: () => false,
    local: async () =>
      page(`<title>Apply</title><label for="loc">Location</label><input id="loc" onkeyup="hints.hidden = !this.value">
        <div id="hints" hidden style="cursor:pointer"><div onclick="loc.value = this.textContent; hints.hidden = true">São Paulo, BRA</div></div>
        <label><input type="checkbox"><span style="cursor:pointer">Remote</span></label>`),
  };
  const key = 'suggestions';
  await browser.open(key, 'http://localhost:3000/apply', gates);
  const typed = await browser.type(key, 1, 'Sao', false, gates);
  assert.deepEqual(typed.elements, [
    '[1] text field "Location" = "Sao"',
    '[2] checkbox field "Remote"',
    '[3] clickable "São Paulo, BRA"',
  ]);
  const picked = await browser.click(key, 3, gates);
  assert.equal(picked.elements[0], '[1] text field "Location" = "São Paulo, BRA"');
});

test('a click under a cookie banner says what covers it, and keys can be written in any case', { skip: !chromium }, async (t) => {
  process.env.CONVOY_BROWSER_PATH = chromium;
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  const gates = {
    allow: () => false,
    local: async () =>
      page(`<title>Apply</title><input aria-label="Name"><div style="height:2000px"></div><button>Submit</button>
        <div id="cookie-banner" style="position:fixed;inset:0;background:#fff8">We use cookies <button onclick="this.parentNode.remove()">Accept</button></div>`),
  };
  const key = 'covered';
  const opened = await browser.open(key, 'http://localhost:3000/apply', gates);
  const submit = opened.elements.find((line) => line.includes('"Submit"')).match(/\[(\d+)\]/)[1];
  await assert.rejects(browser.click(key, Number(submit), gates), /Something covers that element, such as a cookie banner or dialog: <div id="cookie-banner"/);
  await browser.press(key, 'END', gates);
  await browser.press(key, 'ctrl+a', gates);
});

test('fills a stable application form in one batch and watches one click for a delayed receipt',
  { skip: !chromium }, async t => {
    process.env.CONVOY_BROWSER_PATH = chromium;
    const browser = createAgentBrowser();
    t.after(() => browser.closeAll());
    let submitted = 0;
    let prepared = 0;
    const gates = { allow: () => false, local: async request => {
      if (request.path === '/apply') return page(`<form action="/receipt" method="post">
        <label>Full name <input name="name" required></label>
        <label>Location <select name="location" onchange="document.getElementById('city').hidden=false">
          <option>Choose</option><option>Brazil</option></select></label>
        <label id="city" hidden>City <input name="city" required></label>
        <button>Submit application</button></form>`);
      assert.equal(request.method, 'POST');
      assert.equal(request.path, '/receipt');
      assert.equal(prepared, 1, 'submit intent was persisted before the click');
      assert.equal(Buffer.from(request.body, 'base64').toString(), 'name=Fixture+Applicant&location=Brazil&city=Sao+Paulo');
      submitted++;
      return page(`<p>Checking your submission</p><script>
        setTimeout(() => document.body.textContent = 'Thank you for applying. Receipt TEST-42.', 350);
      </script>`);
    } };
    const key = 'batched-application';
    await browser.open(key, 'http://localhost:3000/apply', gates);
    const filled = await browser.fill(key, [{ ref: 1, text: 'Fixture Applicant' }, { ref: 2, option: 'Brazil' }], gates);
    assert.match(filled.elements[0], /Fixture Applicant/);
    assert.match(filled.elements[1], /Brazil/);
    assert.match(filled.elements[2], /City.*required/);
    const complete = await browser.fill(key, [{ ref: 3, text: 'Sao Paulo' }], gates);
    assert.match(complete.elements[0], /Fixture Applicant/);
    const receipt = await browser.submitForm(key, {
      ref: 4, label: 'Submit application', confirmationTexts: ['Thank you for applying'],
      timeoutSeconds: 3,
    }, gates, { beforeClick: async () => { prepared++; } });
    assert.equal(receipt.status, 'confirmed');
    assert.equal(receipt.text, 'Thank you for applying. Receipt TEST-42.');
    assert.equal(receipt.elements, undefined, 'the result does not include another full page snapshot');
    assert.equal(submitted, 1);
  });

test('a stale submit label never dispatches and a cleared form without a receipt is unconfirmed',
  { skip: !chromium }, async t => {
    const browser = createAgentBrowser();
    t.after(() => browser.closeAll());
    let submitted = 0;
    let prepared = 0;
    const gates = { allow: () => false, local: async request => {
      if (request.path === '/form') return page('<form method="post" action="/silent"><button>Submit application</button></form>');
      assert.equal(request.path, '/silent');
      submitted++;
      return page('<p>Back to careers</p>');
    } };
    const key = 'ambiguous-application';
    const opts = { ref: 1, label: 'Submit application', confirmationTexts: ['Thank you for applying'], timeoutSeconds: 1 };
    const checkpoint = { beforeClick: async () => { prepared++; } };
    await browser.open(key, 'http://localhost:3000/form', gates);
    await assert.rejects(browser.submitForm(key, { ...opts, label: 'Submit another form' }, gates, checkpoint));
    assert.equal(prepared, 0);
    assert.equal(submitted, 0);
    const result = await browser.submitForm(key, opts, gates, checkpoint);
    assert.equal(result.status, 'unconfirmed');
    assert.match(result.text, /No receipt was verified/);
    assert.equal(prepared, 1);
    assert.equal(submitted, 1);
  });

test('the browser returns a required-field validation error from the submit attempt',
  { skip: !chromium }, async t => {
    const browser = createAgentBrowser();
    t.after(() => browser.closeAll());
    const gates = {
      allow: () => false,
      local: async request => {
        assert.equal(request.method, 'GET', 'native form validation should prevent network submission');
        return page('<form method="post"><label>Email <input type="email" required></label><button>Submit</button></form>');
      },
    };
    await browser.open('validation', 'http://localhost:3000/form', gates);
    const result = await browser.submitForm('validation', {
      ref: 2, label: 'Submit', confirmationTexts: ['Thank you for applying'], timeoutSeconds: 1,
    }, gates, { beforeClick: async () => {} });
    assert.equal(result.status, 'blocked');
    assert.ok(result.text.length > 0);
  });

test('Yes and No buttons show the question they answer', { skip: !chromium }, async (t) => {
  process.env.CONVOY_BROWSER_PATH = chromium;
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  const gates = {
    allow: () => false,
    local: async () =>
      page(`<title>Apply</title><div><label>Will you require visa sponsorship?</label>
        <div><button type="button">Yes</button><button type="button">No</button><input type="checkbox" hidden></div></div>
        <button type="button">Submit</button>`),
  };
  const opened = await browser.open('yes-no', 'http://localhost:3000/apply', gates);
  assert.deepEqual(opened.elements, [
    '[1] button "Yes" in "Will you require visa sponsorship?"',
    '[2] button "No" in "Will you require visa sponsorship?"',
    '[3] button "Submit"',
  ]);
});

test('an emailed application code can be verified on the original submission without another application POST',
  { skip: !chromium }, async t => {
    const browser = createAgentBrowser();
    t.after(() => browser.closeAll());
    const posted = [];
    const gates = { allow: () => false, local: async request => {
      if (request.path === '/apply') return page('<form method="post" action="/challenge"><button>Submit application</button></form>');
      posted.push(request.path);
      if (request.path === '/challenge') return page(`<p>We sent a verification code to your email address.</p>
        <form method="post" action="/verify"><label>Email verification code <input autocomplete="one-time-code" name="code"></label>
        <button>Verify email</button><button>Submit application</button></form>`);
      assert.equal(request.path, '/verify');
      assert.equal(Buffer.from(request.body, 'base64').toString(), 'code=736214');
      return page('<p>Thank you for applying. Receipt TEST-736.</p>');
    } };
    const key = 'application-email-code';
    await browser.open(key, 'http://localhost:3000/apply', gates);
    const opts = { ref: 1, label: 'Submit application', confirmationTexts: ['Thank you for applying'], timeoutSeconds: 2 };
    const checkpoint = { beforeClick: async () => {} };
    const challenge = await browser.submitForm(key, opts, gates, checkpoint);
    assert.equal(challenge.status, 'awaiting_email_code');
    await browser.read(key, gates);
    const verification = { ...opts, ref: 2, label: 'Verify email', codeRef: 1, code: '736214' };
    const email = { ...checkpoint, emailChallengeUrl: challenge.url };
    await assert.rejects(browser.submitForm(key, { ...verification, ref: 3, label: 'Submit application' }, gates, email));
    const result = await browser.submitForm(key, verification, gates, email);
    assert.equal(result.status, 'confirmed');
    assert.match(result.text, /Receipt TEST-736/);
    assert.deepEqual(posted, ['/challenge', '/verify']);
  });

test('a submit button shown in capitals is found by its label, and a missing one says nothing was submitted',
  { skip: !chromium }, async t => {
    process.env.CONVOY_BROWSER_PATH = chromium;
    const browser = createAgentBrowser();
    t.after(() => browser.closeAll());
    let submitted = 0;
    const gates = { allow: () => false, local: async request => {
      if (request.path === '/form') return page('<form method="post" action="/done"><button style="text-transform:uppercase">Submit application</button></form>');
      submitted++;
      return page('<p>Thank you for applying. Receipt CAPS-1.</p>');
    } };
    const key = 'capital-label';
    await browser.open(key, 'http://localhost:3000/form', gates);
    const opts = { ref: 1, label: 'SUBMIT APPLICATION', confirmationTexts: ['Thank you for applying'], timeoutSeconds: 3 };
    await assert.rejects(browser.submitForm(key, { ...opts, ref: 9 }, gates, { beforeClick: async () => {} }), /Nothing was clicked or submitted/);
    assert.equal(submitted, 0);
    const result = await browser.submitForm(key, opts, gates, { beforeClick: async () => {} });
    assert.equal(result.status, 'confirmed');
    assert.equal(submitted, 1);
  });

test('a place search picks the suggestion that starts like the text, or lists the suggestions', { skip: !chromium }, async (t) => {
  process.env.CONVOY_BROWSER_PATH = chromium;
  const browser = createAgentBrowser();
  t.after(() => browser.closeAll());
  const gates = { allow: () => false, local: async () => page(`<title>Apply</title>
    <label for="loc">Location</label><input id="loc" role="combobox" aria-controls="places" autocomplete="off">
    <ul id="places" role="listbox"></ul>
    <script>
      const all = ['Londrina, State of Paraná, Brazil', 'London, United Kingdom'];
      loc.oninput = () => setTimeout(() => {
        const q = loc.value.split(',')[0].toLowerCase();
        places.innerHTML = all.filter(p => p.toLowerCase().startsWith(q.slice(0, 3))).map(p => '<li role="option">' + p + '</li>').join('');
        for (const li of places.children) li.onclick = () => { loc.value = li.textContent; places.innerHTML = ''; };
      }, 100);
    </script>`) };
  const key = 'place-search';
  await browser.open(key, 'http://localhost:3000/apply', gates);
  const chosen = await browser.select(key, 1, 'Londrina, PR, Brazil', gates);
  assert.match(chosen.elements[0], /Londrina, State of Paraná, Brazil/);
  await assert.rejects(browser.select(key, 1, 'Lonxyz', gates), /No o/);
});
