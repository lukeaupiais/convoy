import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWebRuntime } from '../support/load-web-runtime.mjs';

// A fake EventSource the tests drive frame by frame.
class FakeSource {
  static all = [];
  static CLOSED = 2;
  constructor(url) { this.url = url; this.listeners = {}; this.readyState = 0; FakeSource.all.push(this); }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  close() { this.readyState = FakeSource.CLOSED; }
  send(type, data) { for (const listener of this.listeners[type] ?? []) listener({ data: JSON.stringify(data) }); }
  fail(closed = false) { if (closed) this.readyState = FakeSource.CLOSED; this.onerror?.(); }
}
const tick = () => new Promise(resolve => setImmediate(resolve));

// Minimal hook runtime: one component, re-rendered by the test.
function hooks() {
  const values = []; let index = 0; let cleanup; let deps; let started = false;
  return {
    values,
    fixture: {
      useState(initial) {
        const at = index++;
        if (!(at in values)) values[at] = initial;
        return [values[at], value => { values[at] = typeof value === 'function' ? value(values[at]) : value; }];
      },
      useEffect(effect, next) {
        index++;
        if (!started || next.some((value, at) => !Object.is(value, deps[at]))) { cleanup?.(); started = true; deps = next; cleanup = effect(); }
      },
    },
    begin() { index = 0; },
    unmount() { cleanup?.(); },
  };
}

async function setup(t, client) {
  const original = globalThis.EventSource;
  FakeSource.all = [];
  globalThis.EventSource = FakeSource;
  const component = hooks();
  globalThis.__runtimeHookFixture = component.fixture;
  t.after(() => { component.unmount(); globalThis.EventSource = original; delete globalThis.__runtimeHookFixture; });
  const runtime = await loadWebRuntime({ client, react: 'globalThis.__runtimeHookFixture' });
  const render = (...args) => { component.begin(); return runtime.useRuntime(...args); };
  return { runtime, render, latest: () => FakeSource.all.at(-1) };
}

test('a runtime view is pushed over one live connection and patched in place', async t => {
  const { render, latest } = await setup(t, 'push-test');
  let view = render(undefined, true);
  await tick();
  assert.equal(FakeSource.all.length, 1);
  assert.equal(latest().url, '/api/runtime/live?client=push-test&patches=items&view=overview');
  assert.equal(view.isStale, true, 'No snapshot yet means mutations stay unavailable.');
  latest().send('snapshot', { view: 'overview', state: { tickets: [], projects: ['p'] } });
  view = render(undefined, true);
  assert.deepEqual(view.state, { tickets: [], projects: ['p'] });
  assert.equal(view.isStale, false);
  latest().send('patch', { view: 'overview', set: { tickets: [{ id: 1 }, { id: 2, title: 'Two' }] }, unset: ['projects'] });
  view = render(undefined, true);
  assert.deepEqual(view.state, { tickets: [{ id: 1 }, { id: 2, title: 'Two' }] });
  const unchanged = view.state.tickets[0];
  latest().send('patch', { view: 'overview', set: {}, unset: [], items: { tickets: { set: [{ id: 2, title: 'Renamed' }], unset: [] } } });
  view = render(undefined, true);
  assert.deepEqual(view.state.tickets, [{ id: 1 }, { id: 2, title: 'Renamed' }]);
  assert.equal(view.state.tickets[0], unchanged, 'an unchanged record keeps its object');
  latest().send('patch', { view: 'overview', set: {}, unset: [], items: { tickets: { set: [{ id: 3 }], unset: ['1'], order: ['3', '2'] } } });
  view = render(undefined, true);
  assert.deepEqual(view.state.tickets, [{ id: 3 }, { id: 2, title: 'Renamed' }]);
});

test('context selection clears old state and ignores frames from the old connection', async t => {
  const { runtime, render, latest } = await setup(t, 'context-test');
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ result: {} }) });
  render(undefined, true);
  await tick();
  const old = latest();
  old.send('snapshot', { view: 'overview', state: { marker: 'previous' } });
  await runtime.command('selectActiveContext', { context: { organizationId: 'editorial' } });
  assert.equal(old.readyState, FakeSource.CLOSED);
  assert.notEqual(latest(), old);
  assert.equal(render(undefined, true).state, null);
  old.send('snapshot', { view: 'overview', state: { marker: 'previous' } });
  assert.equal(render(undefined, true).state, null, 'A frame from the old context is discarded.');
  latest().send('snapshot', { view: 'overview', state: { marker: 'editorial' } });
  assert.equal(render(undefined, true).state.marker, 'editorial');
});

test('a lost connection keeps the last state stale until Reconnect gets a fresh snapshot', async t => {
  const { render, latest } = await setup(t, 'reconnect-test');
  render();
  await tick();
  assert.match(latest().url, /view=full$/);
  latest().send('snapshot', { view: 'full', state: { marker: 'first' } });
  latest().fail();
  let view = render();
  assert.equal(view.state.marker, 'first', 'A dropped stream retains the last known snapshot.');
  assert.equal(view.isStale, true);
  assert.match(view.error, /may still be running/);
  view.refresh();
  view = render();
  assert.equal(view.isRefreshing, true);
  assert.equal(FakeSource.all.length, 2);
  latest().send('snapshot', { view: 'full', state: { marker: 'refreshed' } });
  view = render();
  assert.equal(view.state.marker, 'refreshed');
  assert.equal(view.error, '');
  assert.equal(view.isRefreshing, false);
  assert.equal(view.isStale, false);
});

test('switching scope keeps the old state visible but stale until the new view arrives', async t => {
  const { render, latest } = await setup(t, 'scope-test');
  render();
  await tick();
  latest().send('snapshot', { view: 'full', state: { marker: 'overview' } });
  let view = render(9);
  await tick();
  assert.match(latest().url, /view=session%3A9$/);
  assert.equal(view.state.marker, 'overview', 'The old snapshot stays visible while the new scope loads.');
  assert.equal(view.isStale, true, 'A snapshot from another scope cannot authorize actions.');
  latest().send('snapshot', { view: 'session:9', state: { marker: 'ticket-9' } });
  view = render(9);
  assert.equal(view.state.marker, 'ticket-9');
  assert.equal(view.isStale, false);
});

test('an unreadable view is reported as lost without dropping the connection', async t => {
  const { render, latest } = await setup(t, 'unavailable-test');
  render('chat-12345678-1234-1234-1234-123456789abc');
  await tick();
  latest().send('unavailable', { view: 'session:chat-12345678-1234-1234-1234-123456789abc' });
  const view = render('chat-12345678-1234-1234-1234-123456789abc');
  assert.equal(view.isStale, true);
  assert.match(view.error, /Connection lost/);
  assert.equal(FakeSource.all.length, 1);
});

test('runtime failures retain an uncertainty code for explicit save recovery', async t => {
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch;});
  globalThis.fetch=async()=>({ok:false,json:async()=>({error:'Save outcome is uncertain.',code:'UNCERTAIN'})});
  const {api,RuntimeApiError}=await loadWebRuntime({client:'uncertainty-test'});
  await assert.rejects(api('/api/runtime',{action:'saveSkillSource'}),error=>error instanceof RuntimeApiError && error.code==='UNCERTAIN' && error.message==='Save outcome is uncertain.');
});

test('unknown file-backed skill mutation outcomes require inspection without replaying the request', async t => {
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch;});
  const {command,RuntimeApiError}=await loadWebRuntime({client:'lost-reply-test'});
  for(const action of ['saveSkillSource','createSkillSource','provisionSkillSnapshot','saveStoredSkillToFolder']) {
    let calls=0;
    globalThis.fetch=async()=>{calls++;throw new TypeError('Failed to fetch');};
    await assert.rejects(command(action,{requestId:'exact-request'}),error=>error instanceof RuntimeApiError && error.code==='UNCERTAIN');
    assert.equal(calls,1,'An unknown mutation must never be retried automatically.');
  }
  for(const response of [
    {ok:true,status:200,json:async()=>{throw new SyntaxError('Truncated response');}},
    {ok:true,status:200,json:async()=>({ok:true})},
    {ok:false,status:500,json:async()=>({error:'Local backend error.'})},
    {ok:false,status:409,json:async()=>{throw new SyntaxError('Truncated recovery response');}},
    {ok:false,status:409,json:async()=>({error:'Unknown recovery outcome.'})},
  ]) {
    globalThis.fetch=async()=>response;
    await assert.rejects(command('saveSkillSource',{requestId:'exact-request'}),error=>error instanceof RuntimeApiError && error.code==='UNCERTAIN');
  }
  globalThis.fetch=async()=>({ok:false,status:400,json:async()=>({error:'Skill path denied.'})});
  await assert.rejects(command('saveSkillSource',{}),error=>error instanceof RuntimeApiError && error.code===undefined && error.status===400 && error.message==='Skill path denied.');
  for(const response of [{ok:false,status:400,json:async()=>null},{ok:false,status:400,json:async()=>{throw new SyntaxError('Malformed rejection');}}]) {globalThis.fetch=async()=>response;await assert.rejects(command('saveSkillSource',{}),error=>error instanceof RuntimeApiError && error.code===undefined && error.status===400);}
  globalThis.fetch=async()=>({ok:false,status:409,json:async()=>({error:'Source changed.',code:'CONFLICT'})});
  await assert.rejects(command('saveSkillSource',{}),error=>error instanceof RuntimeApiError && error.code==='CONFLICT' && error.status===409);
  const readFailure=new TypeError('Read connection failed');
  globalThis.fetch=async()=>{throw readFailure;};
  await assert.rejects(command('readSkillSource',{sourceId:'source'}),error=>error===readFailure);
});
