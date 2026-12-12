import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../apps/daemon/src/bootstrap/runtime-factory.mjs';
test('field-backed column entry uses Work before/after facts and does not retrigger unchanged values', async t => {
 const directory = await mkdtemp(join(tmpdir(),'convoy-column-facts-'));
 const runtime = await createRuntime({directory,models:[{id:'fixture'}],auth:{token:async()=> 'fixture',status:async()=>({connected:false})},generate:async function*(){}});
 t.after(async()=>{await runtime.close();await rm(directory,{recursive:true,force:true});});
 const act=(action,input)=>runtime.command({action,client:'field-test',...input});
 const board=await act('saveBoard',{name:'Facilities',projectIds:['agent-platform'],columns:[{id:'new',name:'New',value:'New'},{id:'ready',name:'Scheduled',value:'Scheduled'}]});
 await act('saveWorkflow',{workflow:{id:'inspection',name:'Inspection',nodes:[{id:'review',name:'Review request',kind:'human'}]}});
 await act('saveAutomation',{organizationId:'personal',revision:0,rule:{name:'Schedule review',projectId:'agent-platform',when:{event:'ticket_moved',boardId:board.id,columnId:'ready'},if:[],then:{action:'start_workflow',workflowId:'inspection',workflowVersion:1},enabled:true}});
 const ticket=await act('createTicket',{requestId:'facility',projectId:'agent-platform',title:'Inspect ventilation',status:'New'});
 const changed=await act('updateTicket',{taskId:ticket.id,revision:ticket.revision,patch:{status:'Scheduled'}});
 let snapshot=await runtime.snapshot();assert.equal(snapshot.automationDecisions.filter(d=>d.status==='started').length,1);
 await act('updateTicket',{taskId:ticket.id,revision:changed.revision,patch:{status:'Scheduled'}});
 snapshot=await runtime.snapshot();assert.equal(snapshot.automationDecisions.length,1);
});

test('repeating a create after the ticket moved returns it without blocking later commands', async t => {
 const directory = await mkdtemp(join(tmpdir(),'convoy-repeat-create-'));
 const runtime = await createRuntime({directory,models:[{id:'fixture'}],auth:{token:async()=> 'fixture',status:async()=>({connected:false})},generate:async function*(){}});
 t.after(async()=>{await runtime.close();await rm(directory,{recursive:true,force:true});});
 const act=(action,input)=>runtime.command({action,client:'repeat-test',...input});
 await act('saveWorkflow',{workflow:{id:'triage',name:'Triage',nodes:[{id:'look',name:'Look',kind:'human'}]}});
 await act('saveAutomation',{organizationId:'personal',revision:0,rule:{name:'Triage new work',projectId:'agent-platform',when:{event:'ticket_created'},if:[],then:{action:'start_workflow',workflowId:'triage',workflowVersion:1},enabled:true}});
 const ticket=await act('createTicket',{requestId:'job-1',projectId:'agent-platform',title:'AI Engineer at Example',status:'Ready'});
 await act('updateTicket',{taskId:ticket.id,revision:ticket.revision,patch:{status:'Done'}});
 await runtime.tickWorkflowEvents();
 const again=await act('createTicket',{requestId:'job-1',projectId:'agent-platform',title:'AI Engineer at Example',status:'Ready'});
 assert.equal(again.id,ticket.id);
 const next=await act('createTicket',{requestId:'job-2',projectId:'agent-platform',title:'FDE at Example',status:'Ready'});
 assert.notEqual(next.id,ticket.id);
 const snapshot=await runtime.snapshot();
 assert.equal(snapshot.automationDecisions.length,2,'each ticket is announced once');
});
