import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {createRuntime} from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
import {createApp} from '../../apps/daemon/src/http/app.mjs';

async function until(fn){for(let i=0;i<400;i++){const v=await fn();if(v)return v;await new Promise(r=>setTimeout(r,10));}throw new Error('Timed out');}
async function fixture(t){
  const options={directory:await mkdtemp(join(tmpdir(),'convoy-live-test-')),models:[{id:'test'}],auth:{token:async()=>'fake',status:async()=>({connected:true})},generate:async function*(){}};
  const runtime=await createRuntime(options);t.after(()=>runtime.close());
  const app=createApp({...options,runtime});await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>{app.closeAllConnections();app.close();});
  const open=(query='',headers={})=>new Promise((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port:app.address().port,path:`/api/runtime/live${query}`,headers:{Host:'127.0.0.1:4317',...headers}},res=>{
      const frames=[];let buffer='';
      res.on('data',chunk=>{buffer+=chunk;let end;while((end=buffer.indexOf('\n\n'))!==-1){const part=buffer.slice(0,end);buffer=buffer.slice(end+2);const type=/event: (.+)/.exec(part)?.[1];const data=/data: (.+)/.exec(part)?.[1];if(type&&data)frames.push({type,data:JSON.parse(data)});}});
      res.on('error',()=>{});resolve({frames,status:res.statusCode,headers:res.headers,close:()=>{res.destroy();req.destroy();}});
    });req.on('error',reject);req.end();
  });
  return {runtime,open,command:(action,input={})=>runtime.command({action,client:'live-test-client',...input})};
}

test('live channel sends a snapshot, then only the keys that changed',async t=>{
  const f=await fixture(t);
  const stream=await f.open('?client=live-test-client');t.after(stream.close);
  assert.equal(stream.status,200);assert.match(stream.headers['content-type'],/event-stream/);
  const first=await until(()=>stream.frames.find(frame=>frame.type==='snapshot'));
  assert.equal(first.data.view,'full');assert.deepEqual(first.data.state.tickets,[]);
  const project=first.data.state.projects[0].id;
  await f.command('createTicket',{projectId:project,title:'Pushed, not polled',requestId:'live-1'});
  const patch=await until(()=>stream.frames.find(frame=>frame.type==='patch'&&frame.data.set.tickets?.length));
  assert.equal(patch.data.set.tickets[0].title,'Pushed, not polled');
  assert.ok(!('projects' in patch.data.set),'unchanged keys are not resent');
  assert.deepEqual(patch.data.unset,[]);assert.equal(patch.data.view,'full');
});

test('one connection carries several views, each patched on its own',async t=>{
  const f=await fixture(t);
  const stream=await f.open('?client=live-test-client&view=overview&view=attention');t.after(stream.close);
  await until(()=>stream.frames.filter(frame=>frame.type==='snapshot').length===2);
  assert.deepEqual(stream.frames.map(frame=>frame.data.view),['overview','attention']);
  const project=stream.frames[0].data.state.projects[0].id;
  await f.command('createTicket',{projectId:project,title:'Both views',requestId:'live-2'});
  await until(()=>stream.frames.some(frame=>frame.type==='patch'&&frame.data.view==='overview'&&frame.data.set.tickets));
});

test('tabs showing the same view share one read per change',async t=>{
  const f=await fixture(t);
  const snapshot=f.runtime.snapshot;let reads=0;
  f.runtime.snapshot=(...args)=>{reads++;return snapshot(...args);};
  const tabs=[await f.open('?client=live-test-client&view=overview'),await f.open('?client=live-test-client&view=overview')];
  for(const tab of tabs)t.after(tab.close);
  await until(()=>tabs.every(tab=>tab.frames.some(frame=>frame.type==='snapshot')));
  assert.equal(reads,1);
  const project=tabs[0].frames[0].data.state.projects[0].id;
  await f.command('createTicket',{projectId:project,title:'Shared',requestId:'live-shared'});
  await until(()=>tabs.every(tab=>tab.frames.some(frame=>frame.type==='patch'&&frame.data.set.tickets?.length)));
  assert.equal(reads,2);
});

test('a client that asks for record patches gets only the changed records of a list',async t=>{
  const f=await fixture(t);
  for(const [index,title] of ['One','Two','Three'].entries())await f.command('createTicket',{projectId:'agent-platform',title,requestId:`live-item-${index}`});
  const stream=await f.open('?client=live-test-client&view=overview&patches=items');t.after(stream.close);
  const first=await until(()=>stream.frames.find(frame=>frame.type==='snapshot'));
  assert.equal(first.data.state.tickets.length,3);
  await f.command('createTicket',{projectId:'agent-platform',title:'Four',requestId:'live-item-4'});
  const patch=await until(()=>stream.frames.find(frame=>frame.type==='patch'&&frame.data.items?.tickets));
  assert.ok(!('tickets' in patch.data.set),'the whole list is not resent');
  assert.deepEqual(patch.data.items.tickets.set.map(ticket=>ticket.title),['Four']);
  assert.equal(patch.data.items.tickets.order.length,4);
  const plain=await f.open('?client=live-test-client&view=overview');t.after(plain.close);
  await until(()=>plain.frames.find(frame=>frame.type==='snapshot'));
  await f.command('createTicket',{projectId:'agent-platform',title:'Five',requestId:'live-item-5'});
  const whole=await until(()=>plain.frames.find(frame=>frame.type==='patch'&&frame.data.set.tickets));
  assert.equal(whole.data.set.tickets.length,5);assert.equal(whole.data.items,undefined);
});

test('a view that cannot be read is reported without closing the others',async t=>{
  const f=await fixture(t);
  const stream=await f.open('?client=live-test-client&view=full&view=session:99');t.after(stream.close);
  assert.equal(stream.status,200);
  await until(()=>stream.frames.length===2);
  assert.deepEqual(stream.frames.map(frame=>[frame.type,frame.data.view]),[['snapshot','full'],['unavailable','session:99']]);
});

test('live channel validates its view and origin and survives disconnects',async t=>{
  const f=await fixture(t);
  const denied=await f.open('',{Origin:'https://evil.example'});assert.equal(denied.status,403);denied.close();
  const bad=await f.open('?view=everything');assert.equal(bad.status,400);bad.close();
  const tooMany=await f.open('?view=full&view=overview&view=attention&view=session:1&view=session:2');assert.equal(tooMany.status,400);tooMany.close();
  const missing=await f.open('?view=session:99');assert.equal(missing.status,404);missing.close();
  const stream=await f.open();await until(()=>stream.frames.length);stream.close();
  await new Promise(r=>setTimeout(r,50));
  await f.command('createTicket',{projectId:'agent-platform',title:'After disconnect',requestId:'live-3'});
});
