import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
const reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop', timestamp: Date.now() });
const call = (name, args, id = name) => ({ role: 'assistant', content: [{ type: 'toolCall', id, name, arguments: args }], stopReason: 'toolUse', timestamp: Date.now() });
async function until(fn) { for (let i=0;i<400;i++) { const value=await fn(); if(value)return value; await new Promise(r=>setTimeout(r,10)); } throw new Error('Timed out'); }
async function fixture(t, generate) {
  const directory = await mkdtemp(join(tmpdir(), 'convoy-conversations-test-'));
  const prompts = [];
  const options = { directory, models: [{ id: 'test' }], auth: { token: async()=> 'fake', status: async()=>({ connected:true }) },
    generate: async function* (input) { prompts.push(structuredClone({ messages: input.prompt?.messages ?? input.messages, systemPrompt: input.prompt ? [input.prompt.stableInstructions, input.prompt.turnInstructions].filter(Boolean).join('\n\n') : input.systemPrompt, tools: input.tools })); const value = generate ? await generate(input, prompts.length) : reply('Done'); yield { type:'result', ...(value.role === 'assistant' ? { message: value } : value) }; },
    runners: { execute: async (_r, c) => c.action==='probe' ? {repository:'/fixture', tools:['read_file'], shell:false} : c.action==='provision' ? {path:'/fixture/'+c.workspaceId,branch:c.workspaceId} : c.action==='diff' ? {digest:'unchanged'} : {text:'File',sha256:'hash'} } };
  const runtime=await createRuntime(options); t.after(()=>runtime.close());
  const act=(action, data={})=>runtime.command({action,client:'conversation-test',...data});
  const c=await act('createConversation',{requestId:'new-chat'});
  await act('claim',{sessionId:c.sessionId,label:'Web'});
  const session=async()=> (await runtime.snapshot()).sessions.find(s=>s.id===c.sessionId);
  const chat=(action,data={})=>act(action,{sessionId:c.sessionId,...data});
  const ticket=title=>act('createTicket',{title,description:'Scope and acceptance criteria',projectId:'agent-platform',agent:'Unassigned',requestId:title});
  const done=()=>until(async()=> { const s=await session(); return !s.control.busy && ['awaiting_review','accepted','failed'].includes(s.status); });
  return {runtime,options,act,c,chat,session,ticket,prompts,done};
}

test('ticket-free workspace starts lazily and keeps history and agent when taking an ordinary ticket',async t=>{
  const f=await fixture(t);
  await f.act('registerRunner',{name:'Local repository',kind:'local',repository:'/fixture',projectIds:['agent-platform']});
  const runner=(await f.runtime.snapshot()).runners[0];
  const input={requestId:'workspace-chat',projectId:'agent-platform',placement:{mode:'pinned',runnerId:runner.id}};
  const c=await f.act('createConversation',input);
  const chat=(action,data={})=>f.act(action,{sessionId:c.sessionId,...data});
  const session=async()=>(await f.runtime.snapshot()).sessions.find(s=>s.id===c.sessionId);
  assert.equal((await session()).workspace,null);
  assert.equal((await session()).status,'idle');
  assert.equal((await f.runtime.snapshot()).tickets.length,0);
  assert.equal((await f.act('createConversation',input)).id,c.id);
  await assert.rejects(f.act('createConversation',{...input,placement:{mode:'none'}}),/different settings/);
  await chat('claim');await chat('start',{text:'Remember the blue architecture',model:'test',requestId:'first'});
  await until(async()=>{const s=await session();return s.workspace&&!s.control.busy;});
  const before=await session();assert.equal(before.runnerId,runner.id);
  assert.ok(f.prompts.at(-1).tools.some(t=>t.name==='read_file'));
  const ticket=await f.ticket('Ordinary-ticket');
  await chat('requestExecution',{ticketId:ticket.id,mode:'continue',brief:'Implement our earlier decision',requestId:'take'});
  await until(async()=>!(await session()).control.busy);
  const after=await session();
  assert.equal(after.currentAgentSessionId,before.currentAgentSessionId);
  assert.deepEqual(after.workspace,before.workspace);
  assert.equal(after.activeTicketId,ticket.id);
  assert.ok(JSON.stringify(f.prompts.at(-1).messages).includes('blue architecture'));
});

test('conversation assignment treats ticket status as project data', async t => {
  const f = await fixture(t);
  const ticket = await f.ticket('Archived-by-project');
  await f.act('updateTicket', { taskId: ticket.id, revision: ticket.revision, patch: { status: 'Done' } });
  const assigned = await f.chat('requestExecution', { ticketId: ticket.id, mode: 'continue', brief: 'Review this record', requestId: 'assign-project-status' });
  assert.equal(assigned.ticketId, ticket.id);
});

test('chat workspace validation is atomic and project restrictions cannot be bypassed',async t=>{
  const f=await fixture(t);
  await f.act('registerRunner',{name:'Restricted',kind:'local',repository:'/fixture',projectIds:[]});
  const runner=(await f.runtime.snapshot()).runners[0];
  const before=(await f.runtime.snapshot()).conversations.length;
  await assert.rejects(f.act('createConversation',{requestId:'no-project',placement:{mode:'pinned',runnerId:runner.id}}),/Choose a project/);
  await assert.rejects(f.act('createConversation',{requestId:'restricted',projectId:'agent-platform',placement:{mode:'pinned',runnerId:runner.id}}),/unavailable/);
  await assert.rejects(f.act('createConversation',{requestId:'invalid',projectId:'agent-platform',placement:{mode:'pinned',runnerId:'not-registered'}}),/Runner not found/);
  assert.equal((await f.runtime.snapshot()).conversations.length,before);
  const c=await f.act('createConversation',{requestId:'restricted',projectId:'agent-platform',placement:{mode:'none'}});
  assert.equal((await f.runtime.snapshot()).sessions.find(s=>s.id===c.id).placement.mode,'none');
});

test('selected remote chat workspace survives taking a ticket before the first message; explicit conflicts stay blocked',async t=>{
  const f=await fixture(t);
  const env=await f.act('saveEnvironment',{name:'Remote lab',kind:'ssh',host:'fixture-host'});
  await f.act('registerRunner',{name:'Remote repository',environmentId:env.id,repository:'/fixture',projectIds:['agent-platform']});
  const runner=(await f.runtime.snapshot()).runners[0];
  const c=await f.act('createConversation',{requestId:'remote-chat',projectId:'agent-platform',placement:{mode:'pinned',runnerId:runner.id}});
  const chat=(action,data={})=>f.act(action,{sessionId:c.id,...data});
  const session=async()=>(await f.runtime.snapshot()).sessions.find(s=>s.id===c.id);
  await chat('claim');
  const blocked=await f.ticket('Explicit-discussion-only');
  await f.act('setPlacement',{taskId:blocked.id,revision:blocked.revision,placement:{mode:'none'}});
  await assert.rejects(chat('requestExecution',{ticketId:blocked.id,mode:'continue',brief:'Do not start'}),/does not match/);
  assert.equal((await session()).activeTicketId,null);
  const ticket=await f.ticket('Remote-ticket');
  await chat('requestExecution',{ticketId:ticket.id,mode:'continue',brief:'Start in our selected repository'});
  await until(async()=>{const s=await session();return s.workspace&&!s.control.busy;});
  assert.equal((await session()).runnerId,runner.id);
  assert.equal((await session()).assignment.environmentId,env.id);
});

test('independent conversations persist without board items; legacy migration is idempotent',async t=>{
  const f=await fixture(t);
  assert.equal((await f.runtime.snapshot()).tickets.length,0);
  assert.equal((await f.act('createConversation',{requestId:'new-chat'})).id,f.c.id);
  await f.chat('start',{text:'Explore an idea without making tickets',model:'test',requestId:'message'});
  await f.done(); assert.equal((await f.runtime.snapshot()).tickets.length,0);
  await f.act('ensure',{taskId:42,title:'Legacy ticket'});
  await f.runtime.close();
  const restarted=await createRuntime(f.options);
  const state=await restarted.snapshot();
  assert.equal(state.tickets.length,1); assert.equal(state.conversations.length,2);
  assert.equal(state.sessions.find(s=>s.id===f.c.sessionId).events.filter(e=>e.type==='user').length,1);
  assert.equal(state.conversations.find(c=>c.sessionId==='42').linkedTicketIds[0],42);
  await restarted.close();
});

test('chat snapshots retain provider-reported input, output and cache usage across turns', async t => {
  const f = await fixture(t, (_input, n) => ({
    message: reply('Done'),
    usage: { inputTokens: 1000 + n, outputTokens: 20, cachedInputTokens: n === 1 ? 0 : 800 },
  }));
  await f.chat('sendMessage', { text: 'First', model: 'test', mode: 'queue', requestId: 'usage-1' });
  await f.done();
  await f.chat('sendMessage', { text: 'Second', model: 'test', mode: 'queue', requestId: 'usage-2' });
  await f.done();
  assert.deepEqual((await f.session()).modelUsage, {
    requests: 2,
    inputTokens: 2003,
    outputTokens: 40,
    cachedInputTokens: 800,
  });
});

test('agent creates an approved unassigned ticket, reuses request key and links without execution',async t=>{
  const args={requestKey:'work-one',projectId:'agent-platform',title:'Implement search',description:'Scope: add search. Acceptance: matching results.'};
  const f=await fixture(t,(_input,n)=>n<3?call('create_ticket',args,'create-'+n):reply('Recorded'));
  await f.chat('start',{text:'Record work, do not execute it',model:'test',requestId:'create'});
  let previous='';
  for(let n=0;n<2;n++){const p=await until(async()=>{const p=(await f.session()).pending;return p?.id!==previous&&p;});previous=p.id;if(!n)assert.equal((await f.runtime.snapshot()).tickets.length,0);await f.chat('decide',{approvalId:p.id,allow:true});}
  await f.done();const state=await f.runtime.snapshot();
  assert.equal(state.tickets.length,1);assert.equal(state.tickets[0].agent,'Unassigned');assert.equal(state.tickets[0].status,'Backlog');assert.equal(state.sessions.length,1);assert.equal((await f.session()).activeTicketId,null);
  assert.deepEqual(state.conversations[0].linkedTicketIds,[state.tickets[0].id]);
  assert.ok(f.prompts[0].tools.some(t=>t.name==='create_ticket'));
});

test('denied ticket creation has no board side effects',async t=>{
  const f=await fixture(t,(_i,n)=>n===1?call('create_ticket',{requestKey:'denied',projectId:'agent-platform',title:'Denied',description:'No'}):reply('Not created'));
  await f.chat('start',{text:'Suggest work',model:'test',requestId:'deny'});
  const p=await until(async()=>(await f.session()).pending);await f.chat('decide',{approvalId:p.id,allow:false});await f.done();
  assert.equal((await f.runtime.snapshot()).tickets.length,0);
});

test('agent discovers a board and moves a ticket, setting its status, only after approval', async t => {
  let ticketId;
  let boardId;
  const f = await fixture(t, (_input, n) => n === 1
    ? call('list_work', {})
    : n === 2
      ? call('move_ticket', { ticketId, revision: 1, boardId, columnId: 'done', reason: 'Human review accepted the delivery.' })
      : reply('Moved the card explicitly.'));
  const ticket = await f.ticket('move-after-review');
  ticketId = ticket.id;
  const board = await f.act('saveBoard', {
    name: 'Delivery board',
    projectIds: ['agent-platform'],
    columns: [{ id: 'todo', name: 'To do', value: 'Backlog' }, { id: 'done', name: 'Done' }],
  });
  boardId = board.id;

  await f.chat('start', { text: 'Inspect the board, then move the reviewed ticket to Done.', model: 'test', requestId: 'move-card' });
  const pending = await until(async () => (await f.session()).pending);
  let state = await f.runtime.snapshot();
  assert.equal(pending.tool, 'move_ticket');
  assert.equal(state.tickets.find(value => value.id === ticket.id).status, 'Backlog');
  assert.equal(state.boards.find(value => value.id === board.id).tickets.find(value => value.ticketId === ticket.id).columnId, 'todo');
  assert.ok(f.prompts[0].tools.some(tool => tool.name === 'move_ticket'));
  const listed = JSON.parse(f.prompts[1].messages.find(message => message.role === 'toolResult').content[0].text);
  const listedBoard = listed.boards.find(value => value.id === board.id);
  assert.equal(listedBoard.name, 'Delivery board');
  assert.deepEqual(listedBoard.columns.map(column => column.id), ['todo', 'done']);
  assert.deepEqual(listedBoard.placements, [{ ticketId: ticket.id, columnId: 'todo' }]);

  await f.chat('decide', { approvalId: pending.id, allow: true });
  await f.done();
  state = await f.runtime.snapshot();
  assert.equal(state.boards.find(value => value.id === board.id).tickets.find(value => value.ticketId === ticket.id).columnId, 'done');
  assert.equal(state.tickets.find(value => value.id === ticket.id).status, 'Done');
  const moveResult = JSON.parse(f.prompts[2].messages.filter(message => message.role === 'toolResult').at(-1).content[0].text);
  assert.deepEqual(moveResult, {
    ticketId: ticket.id,
    boardId: board.id,
    placement: { columnId: 'done' },
    fromColumnId: 'todo',
    toColumnId: 'done',
    ticketFieldsChanged: [{ field: 'status', from: 'Backlog', to: 'Done' }],
    revision: 2,
  });
});

test('agent takes a ticket during a live conversation and gains tools without replacing context', async t=>{
  let ticketId;
  const f=await fixture(t,(_input,n)=>n===1?call('request_execution',{ticketId,mode:'continue',brief:'Implement here'}):reply('Same agent continuing'));
  ticketId=(await f.ticket('agent-takes-work')).id;
  await f.act('registerRunner',{name:'Fixture',kind:'local',repository:'/fixture'});
  await f.act('setPlacement',{projectId:'agent-platform',revision:1,placement:{mode:'pinned',runnerId:(await f.runtime.snapshot()).runners[0].id}});
  await f.chat('start',{text:'You implement this ticket, retaining this decision: blue',model:'test',requestId:'take'});
  const pending=await until(async()=>(await f.session()).pending);
  const identity=(await f.session()).currentAgentSessionId;
  await f.chat('decide',{approvalId:pending.id,allow:true}); await f.done();
  assert.equal((await f.session()).activeTicketId,ticketId);
  assert.equal((await f.session()).currentAgentSessionId,identity);
  assert.ok(f.prompts[1].tools.some(t=>t.name==='read_file'));
  assert.match(f.prompts[1].messages[0].content,/blue/);
  assert.match(JSON.stringify(f.prompts[1].messages),/agent-takes-work/);
  assert.doesNotMatch(f.prompts[1].systemPrompt,/agent-takes-work/);
});

test('continue here retains history and agent identity, uses placement and enforces one assignment',async t=>{
  const f=await fixture(t);await f.chat('start',{text:'Remember the blue architecture decision',model:'test',requestId:'plan'});await f.done();
  const identity=(await f.session()).currentAgentSessionId;
  const ticket=await f.ticket('first');const second=await f.ticket('second');
  await f.act('registerRunner',{name:'Fixture',kind:'local',repository:'/fixture'});
  const runner=(await f.runtime.snapshot()).runners[0];
  await f.act('setPlacement',{projectId:'agent-platform',revision:1,placement:{mode:'pinned',runnerId:runner.id}});
  await f.chat('requestExecution',{ticketId:ticket.id,mode:'continue',brief:'Implement the blue decision',requestId:'execute'});await f.done();
  assert.equal((await f.session()).currentAgentSessionId,identity);assert.equal((await f.session()).activeTicketId,ticket.id);assert.ok((await f.session()).workspace);
  assert.match(f.prompts[1].messages[0].content,/blue architecture/);assert.ok(f.prompts[1].tools.some(t=>t.name==='read_file'));
  assert.equal((await f.runtime.snapshot(ticket.id)).sessions[0].id,f.c.sessionId);
  await assert.rejects(f.chat('requestExecution',{ticketId:second.id,mode:'continue',brief:'Do second'}),/another ticket/);
  await until(async()=>{try{await f.chat('releaseTicket');return true;}catch(e){if(!/Finish/.test(e.message))throw e;}});
  await f.chat('requestExecution',{ticketId:second.id,mode:'continue',brief:'Do second'});await f.done();
  assert.equal((await f.session()).currentAgentSessionId,identity);assert.equal((await f.session()).activeTicketId,second.id);
  await f.act('updateTicket',{taskId:ticket.id,revision:(await f.runtime.snapshot()).tickets.find(t=>t.id===ticket.id).revision,patch:{description:'Independent prior ticket'}});
  assert.notEqual((await f.session()).description,'Independent prior ticket');
});

test('delegation uses separate history and returns results; queue creates no session',async t=>{
  const f=await fixture(t);const one=await f.ticket('delegated');const two=await f.ticket('queued');
  await f.chat('start',{text:'Private exploratory discussion',model:'test',requestId:'talk'});await f.done();
  await f.chat('rememberContext',{summary:'Decision: implement accessible search. Artifact: design.md (source workspace only).'});
  const delegated=await f.chat('requestExecution',{ticketId:one.id,mode:'delegate',brief:'Implement accessible search; review design.md if available',requestId:'delegate-once'});
  await until(async()=>(await f.session()).events.some(e=>e.type==='delegation_result'));
  const state=await f.runtime.snapshot();const child=state.sessions.find(s=>s.id===delegated.sessionId);
  assert.notEqual(child.id,f.c.sessionId);assert.equal(child.activeTicketId,one.id);assert.equal((await f.session()).activeTicketId,null);
  assert.equal(f.prompts[1].messages.length,2);assert.doesNotMatch(f.prompts[1].messages[0].content,/Private exploratory/);assert.match(f.prompts[1].messages[0].content,/No source worktree/);assert.match(f.prompts[1].messages[1].content,/convoy_runtime_snapshot/);
  const again=await f.chat('requestExecution',{ticketId:one.id,mode:'delegate',brief:'Same retry',requestId:'delegate-once'});assert.equal(again.sessionId,child.id);
  await f.chat('requestExecution',{ticketId:two.id,mode:'queue'});assert.equal((await f.runtime.snapshot()).sessions.length,2);
  assert.equal((await f.runtime.snapshot()).tickets.find(t=>t.id===two.id).executionSessionId,undefined);
});

test('project context cannot leak through reassignment; workflow decisions and release do not control ticket status',async t=>{
  const f=await fixture(t);const one=await f.ticket('one');
  await f.chat('requestExecution',{ticketId:one.id,mode:'continue',brief:'Plan'});await f.done();
  await f.act('saveWorkflow',{workflow:{id:'same-agent',name:'Review',steps:[{id:'review',kind:'human',name:'Review',prompt:'Approve',phase:'In review'}]}});
  await f.chat('configure',{workflow:'same-agent'});const identity=(await f.session()).currentAgentSessionId;await f.chat('startWorkflow');
  assert.equal((await f.runtime.snapshot()).tickets[0].status,'Backlog');
  const instance=(await f.session()).flow.instance;
  await f.act('updateTicket',{taskId:one.id,revision:(await f.runtime.snapshot()).tickets[0].revision,patch:{status:'Ready'}});
  assert.equal((await f.session()).flow.instance,instance);
  assert.equal((await f.session()).flow.status,'waiting_gate');
  await f.chat('approveGate',{instance:(await f.session()).flow.instance});
  await f.chat('releaseTicket');assert.equal((await f.runtime.snapshot()).tickets[0].status,'Ready');
  assert.equal((await f.runtime.snapshot()).tickets[0].executionSessionId,undefined);
  const p=await f.act('saveProject',{name:'Other'});
  const other=await f.act('createTicket',{title:'Other work',projectId:p.id,requestId:'other'});
  await assert.rejects(f.chat('requestExecution',{ticketId:other.id,mode:'continue',brief:'Other'}),/another project/);
  assert.equal((await f.session()).currentAgentSessionId,identity);
});

test('context compaction retains full history and a durable checkpoint',async t=>{
  const f=await fixture(t,(input)=>{
    if (input.systemPrompt?.startsWith('Summarize conversation')) {
      assert.equal(JSON.stringify(input.messages).includes('opaque-test-signature'), false);
      return reply('Decision: blue architecture; do not deploy.');
    }
    return reply('Continuing');
  });
  await f.runtime.close();
  const path=join(f.options.directory,'state.json');const data=JSON.parse(await readFile(path,'utf8'));
  const s=data.sessions[f.c.sessionId];s.messages=Array.from({length:24},(_,i)=>i%2?reply('Evidence '+ 'x'.repeat(95)):{role:'user',content:'Blue architecture '+ 'y'.repeat(95),timestamp:Date.now()});
  s.messages[1].content.push({type:'thinking',thinking:'Useful observation',thinkingSignature:'opaque-test-signature'});
  s.currentAgentSessionId='context-agent';s.agentSessions={'context-agent':{id:'context-agent',name:'Agent',messages:s.messages,createdAt:new Date().toISOString()}};
  s.contextUsage={model:'test',agentSessionId:s.currentAgentSessionId,checkpointThrough:0,inputTokens:200000,contextWindow:240000,compactAtTokens:192000,observedAt:new Date().toISOString()};
  await writeFile(path,JSON.stringify(data));
  const runtime=await createRuntime(f.options);
  try {
    await runtime.command({action:'claim',sessionId:s.id,client:'context-test'});
    await runtime.command({action:'start',sessionId:s.id,client:'context-test',model:'test',text:'Continue',requestId:'continue'});
    await until(async()=>(await runtime.snapshot()).sessions[0].status==='awaiting_review');
    assert.ok(f.prompts.at(-1).messages.length<24);assert.match(f.prompts.at(-1).messages[0].content,/blue architecture/);
  } finally { await runtime.close(); }
  const saved=JSON.parse(await readFile(path,'utf8')).sessions[s.id];
  assert.equal(saved.messages.length,27);assert.ok(saved.agentSessions[saved.currentAgentSessionId].checkpoint.summary);
});

test('large stored history below measured token threshold does not compact', async t => {
  const f = await fixture(t, input => {
    assert.notEqual(input.systemPrompt?.startsWith('Summarize conversation'), true);
    return { message: reply('Done'), usage: { inputTokens: 44000, outputTokens: 5 } };
  });
  await f.runtime.close();
  const path = join(f.options.directory, 'state.json');
  const data = JSON.parse(await readFile(path, 'utf8'));
  const s = data.sessions[f.c.sessionId];
  s.messages = [{ role: 'user', content: 'x'.repeat(200000), timestamp: Date.now() }];
  s.currentAgentSessionId = 'context-agent';
  s.agentSessions = { 'context-agent': { id: 'context-agent', name: 'Agent', messages: s.messages, createdAt: new Date().toISOString() } };
  s.contextUsage = { model: 'test', agentSessionId: s.currentAgentSessionId, checkpointThrough: 0, inputTokens: 42670, contextWindow: 272000, compactAtTokens: 217600, observedAt: new Date().toISOString() };
  s.modelUsage = { requests: 30, inputTokens: 1000000 };
  await writeFile(path, JSON.stringify(data));
  const runtime = await createRuntime({ ...f.options, models: [{ id: 'test', contextWindow: 272000 }] });
  try {
    await runtime.command({ action: 'claim', sessionId: s.id, client: 'context-test' });
    await runtime.command({ action: 'start', sessionId: s.id, client: 'context-test', model: 'test', text: 'Continue', requestId: 'continue' });
    await until(async () => (await runtime.snapshot()).sessions[0].status === 'awaiting_review');
    const current = (await runtime.snapshot()).sessions[0];
    assert.equal(current.events.some(e => e.type === 'context_compacted'), false);
    assert.equal(current.contextUsage.inputTokens, 44000);
    assert.equal(current.contextUsage.contextWindow, 272000);
    assert.ok(f.prompts.at(-1).messages.some(m => m.content?.length === 200000));
  } finally { await runtime.close(); }
});

test('the same person can take over a chat from another tab or device', async t => {
  const f = await fixture(t);
  // The fixture's window holds control. Another window of the same person, such as the Inbox
  // on a phone, answers without waiting for the first window's control to lapse.
  const phone = (action, data = {}) =>
    f.runtime.command({ action, sessionId: f.c.sessionId, client: 'inbox-on-phone', ...data });
  await phone('claim', { label: 'Inbox' });
  await assert.rejects(f.chat('release'), /Claim session control first/);
  await phone('release');
  await f.chat('claim', { label: 'Web' });
});

test('chats can be renamed, pinned, archived and deleted', async t => {
  const f = await fixture(t);
  const renamed = await f.act('updateChat', { conversationId: f.c.id, title: '  Release notes  ' });
  assert.equal(renamed.title, 'Release notes');
  assert.equal((await f.session()).title, 'Release notes');
  await f.act('updateChat', { conversationId: f.c.id, pinned: true, archived: true });
  let listed = (await f.runtime.snapshot()).conversations.find(c => c.id === f.c.id);
  assert.equal(listed.pinned, true); assert.equal(listed.archived, true);
  await f.act('updateChat', { conversationId: f.c.id, pinned: false, archived: false });
  listed = (await f.runtime.snapshot()).conversations.find(c => c.id === f.c.id);
  assert.equal(listed.pinned, undefined); assert.equal(listed.archived, undefined);
  await assert.rejects(async () => f.act('updateChat', { conversationId: f.c.id, pinned: 'yes' }), /Invalid field/);
  const ticket = await f.ticket('Held-ticket');
  await f.chat('requestExecution', { ticketId: ticket.id, mode: 'continue', brief: 'Look', requestId: 'hold' });
  await f.done();
  await assert.rejects(f.act('deleteChat', { conversationId: f.c.id }), /Release it/);
  await f.chat('releaseTicket');
  await f.act('deleteChat', { conversationId: f.c.id });
  const after = await f.runtime.snapshot();
  assert.ok(!after.conversations.some(c => c.id === f.c.id));
  assert.ok(!after.sessions.some(s => s.id === f.c.sessionId));
  await assert.rejects(async () => f.act('deleteChat', { conversationId: f.c.id }), /Not authorized/);
});

test('editing a sent message drops what came after it and sends it again', async t => {
  const f = await fixture(t, async input => reply(`Reply to ${JSON.stringify((input.prompt?.messages ?? input.messages).filter(m => m.role === 'user').map(m => m.content))}`));
  const send = (text, requestId) => f.chat('sendMessage', { text, requestId, model: 'test', mode: 'queue' });
  await send('first', 'm1'); await f.done();
  await send('second', 'm2'); await f.done();
  const second = (await f.session()).events.find(e => e.type === 'user' && e.text === 'second');
  await f.chat('editMessage', { seq: second.seq, text: 'second, edited', requestId: 'e1', model: 'test' });
  await f.done();
  const s = await f.session();
  const said = s.events.filter(e => ['user', 'assistant'].includes(e.type)).map(e => e.text);
  assert.deepEqual(said.filter((_, i) => i % 2 === 0), ['first', 'second, edited']);
  assert.match(said.at(-1), /"second, edited"\]$/);
  assert.doesNotMatch(said.at(-1), /"second"/);
  assert.ok(!said.some(text => text === 'second'));
  await assert.rejects(f.chat('editMessage', { seq: second.seq, text: 'again', requestId: 'e2', model: 'test' }), /no longer in this chat/);
});

test('a chat with a workspace saves a checkpoint per message and can rewind files and chat to one', async t => {
  const f = await fixture(t);
  const calls = [];
  const original = f.options.runners.execute;
  f.options.runners.execute = async (runner, c, ...rest) => {
    if (c.action === 'checkpoint') { calls.push({ operation: c.operation, name: c.name }); return c.operation === 'save' ? { commit: 'abc' } : { restored: 1, removed: 2 }; }
    return original(runner, c, ...rest);
  };
  await f.act('registerRunner', { name: 'Local repository', kind: 'local', repository: '/fixture', projectIds: ['agent-platform'] });
  const runner = (await f.runtime.snapshot()).runners[0];
  const c = await f.act('createConversation', { requestId: 'rewind-chat', projectId: 'agent-platform', placement: { mode: 'pinned', runnerId: runner.id } });
  const chat = (action, data = {}) => f.act(action, { sessionId: c.sessionId, ...data });
  const session = async () => (await f.runtime.snapshot()).sessions.find(s => s.id === c.sessionId);
  const idle = () => until(async () => { const s = await session(); return s.workspace && !s.control.busy && s.status !== 'running' ? s : null; });
  await chat('claim');
  await chat('sendMessage', { text: 'Add a README', requestId: 'r1', model: 'test', mode: 'queue' }); await idle();
  await chat('sendMessage', { text: 'Now add tests', requestId: 'r2', model: 'test', mode: 'queue' }); await idle();
  const s = await session();
  const second = s.events.find(e => e.type === 'user' && e.text === 'Now add tests');
  assert.ok(s.checkpoints[second.seq]);
  assert.equal(calls.filter(call => call.operation === 'save').length, 2);
  const result = await chat('rewindChat', { seq: second.seq });
  assert.deepEqual(result, { text: 'Now add tests', attachments: [], restored: 1, removed: 2 });
  assert.deepEqual(calls.find(call => call.operation === 'restore'), { operation: 'restore', name: s.checkpoints[second.seq] });
  const after = await session();
  assert.ok(!after.events.some(e => e.text === 'Now add tests'));
  assert.ok(after.events.some(e => e.text === 'Add a README'));
  assert.equal(after.checkpoints[second.seq], undefined);
  await assert.rejects(chat('rewindChat', { seq: second.seq }), /no saved copy/);
  // Snapshots the chat no longer reaches are dropped from the workspace.
  await until(() => calls.some(call => call.operation === 'drop' && call.name === s.checkpoints[second.seq]));
  const first = after.events.find(e => e.type === 'user' && e.text === 'Add a README');
  await chat('release');
  await f.act('deleteChat', { conversationId: c.id });
  await until(() => calls.some(call => call.operation === 'drop' && call.name === s.checkpoints[first.seq]));
});

test('a side question is answered from the chat without joining it', async t => {
  let seen;
  const f = await fixture(t, async input => {
    const messages = input.prompt?.messages ?? input.messages;
    const last = messages.at(-1)?.content;
    if (typeof last === 'string' && last.includes('"question"')) { seen = JSON.parse(last); return reply('Postgres, decided earlier.'); }
    return reply('Noted: we use Postgres.');
  });
  await f.chat('sendMessage', { text: 'We will use Postgres', requestId: 'p1', model: 'test', mode: 'queue' }); await f.done();
  const before = (await f.session()).events.length;
  const { answer } = await f.chat('askAside', { question: 'Which database did we pick?' });
  assert.equal(answer, 'Postgres, decided earlier.');
  assert.equal(seen.question, 'Which database did we pick?');
  assert.ok(seen.conversation.some(m => m.from === 'person' && m.text === 'We will use Postgres'));
  assert.equal((await f.session()).events.length, before);
  await assert.rejects(f.chat('askAside', { question: '   ' }), /Ask a question/);
});

test('after a reply the chat suggests one next message, once per reply', async t => {
  let asked = 0;
  const f = await fixture(t, async input => {
    const last = (input.prompt?.messages ?? input.messages).at(-1)?.content;
    if (typeof last === 'string' && last.startsWith('{"title"')) { asked++; return reply('"Add tests for the parser"\nextra'); }
    return reply('Parser written.');
  });
  await f.chat('sendMessage', { text: 'Write a parser', requestId: 's1', model: 'test', mode: 'queue' }); await f.done();
  assert.deepEqual(await f.chat('suggestNext'), { suggestion: 'Add tests for the parser' });
  assert.deepEqual(await f.chat('suggestNext'), { suggestion: 'Add tests for the parser' });
  assert.equal(asked, 1);
  const s = await f.session();
  assert.equal(s.suggestion.seq, s.events.findLast(e => e.type === 'assistant').seq);
});

test('a project chat lists only its project\'s work and creates cards in its first column when there is no Backlog', async t => {
  let projectId;
  const f = await fixture(t, (_input, n) => n === 1
    ? call('list_work', {})
    : n === 2
      ? call('create_ticket', { requestKey: 'role-1', projectId, title: 'AI Engineer at Example', description: 'Posting: https://jobs.example.com/1' })
      : reply('Recorded the role.'));
  const other = await f.ticket('Other-project-secret');
  const project = await f.act('saveProject', { name: 'Job Search' });
  projectId = project.id;
  const board = (await f.runtime.snapshot()).boards.find(value => value.projectIds?.includes(projectId));
  await f.act('saveBoard', { id: board.id, revision: board.revision, name: 'Applications', projectIds: [projectId],
    columns: [{ id: 'ready', name: 'Ready', value: 'Ready' }, { id: 'applied', name: 'Applied', value: 'Applied' }] });
  const c = await f.act('createConversation', { requestId: 'job-chat', projectId });
  await f.act('claim', { sessionId: c.sessionId, label: 'Web' });
  await f.act('setChatAccess', { sessionId: c.sessionId, access: { files: 'read', internet: 'off', approvals: 'never' } });
  await f.act('start', { sessionId: c.sessionId, text: 'Record the role.', model: 'test', requestId: 'record-role' });
  const created = await until(async () => (await f.runtime.snapshot()).tickets.find(value => value.title === 'AI Engineer at Example'));
  assert.equal(created.status, 'Ready', 'a new card starts in the first column');
  const listed = JSON.parse(f.prompts[1].messages.find(message => message.role === 'toolResult').content[0].text);
  assert.deepEqual(listed.projects.map(value => value.id), [projectId]);
  assert.ok(!listed.tickets.some(value => value.id === other.id), 'other projects\' tickets stay out');
});
