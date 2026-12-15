import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { buildSync } from "esbuild";
import { randomUUID } from "node:crypto";

// Exercise the same bundled TypeScript modules without reading any installed profile.
const bundle = buildSync({
  stdin: { contents: [
    "client/directory", "server/revisions", "server/session", "server/sqlite", "server/feed", "server/history", "server/catalog", "client/library", "shared/codex",
  ].map(p => 'export * from "./' + p + '"').join("\n"), resolveDir: process.cwd(), loader: "ts" },
  format: "esm", platform: "node", bundle: true, write: false,
}).outputFiles[0].contents;
const { DirectoryBuffer, Revisions, catalog, Sessions, History, nativePath, normalPath, busy, diff, Feed, library, searchLibrary, bridge, readCatalog } =
  await import("data:text/javascript;base64," + Buffer.from(bundle).toString("base64"));

test("Windows extended paths are legal Paseo directories and share a project key", () => {
  assert.equal(nativePath("\\\\?\\D:\\Work\\Alpha"), "D:\\Work\\Alpha");
  assert.equal(nativePath("\\\\?\\UNC\\server\\share"), "\\\\server\\share");
  assert.equal(normalPath("\\\\?\\D:\\Work\\Alpha\\"), normalPath("D:/work/Alpha"));
});

test("the desktop order, aliases, loose threads, pins and hidden records survive the merge", () => {
  const a = randomUUID(), b = randomUUID(), c = randomUUID(), d = randomUUID();
  const raw = [a,b,c,d].map((id,i) => ({id, title:"Chat "+i, cwd:"D:/work", at:100-i}));
  const db = {
    has: () => true,
    rows: (name,sql) => {
      if (name === "settings") return Object.entries({
        "project-order":["legacy","p1"], "thread-project-assignments":{[a]:{projectKind:"local",projectId:"legacy"}},
        "projectless-thread-ids":[b], "pinned-thread-ids":[a],
        "app-server-project-id-by-legacy-project-id-by-host":{host:{legacy:"p2"}},
      }).map(([key,v]) => ({key,value:JSON.stringify(v)}));
      if (name === "desktop") return [{thread_id:b,display_title:"Named"},{thread_id:d,missing_candidate:1}];
      return sql.includes("FROM projects") ? [{id:"p1",path:"D:/work",name:"One"},{id:"p2",path:"D:/two",name:"Two"}] : raw;
    },
  };
  const result = readCatalog(db, {byThread:new Map([[a,{id:"agent"}],[c,{hidden:true}]])});
  assert.deepEqual(result.projects.map(x => x.id), ["p2","p1"]);
  assert.deepEqual([...result.threads.keys()],[a,b]);
  assert.equal(result.threads.get(a).row.project, "p2");
  assert.equal(result.threads.get(a).row.pinned, 1);
  assert.equal(result.threads.get(b).row.project, undefined);
  assert.equal(result.threads.get(b).row.title, "Named");
  assert.equal(diff(result, result).rows.length, 0);
  const after = { ...result, threads:new Map([[b, {row: {id:b, title:"Renamed", at:2}}]]) };
  assert.deepEqual(diff(result, after).remove,[a]);
  assert.deepEqual(diff(result, after).rows.map(m=>m.title),["Renamed"]);
});

test("same IDs on two hosts do not merge or duplicate after first import", () => {
  const t = randomUUID();
  const dirs = ["home","company"].map((hostId,i) => ({
    hostId, projects:[{id:"folder",name:hostId,roots:["D:/work"]}],
    threads:new Map([[t,{ id:t,title:"研发 记录",at:10+i,project:"folder",agent:"a" }]]),
  }));
  const initial=library(dirs,[],[]);
  const ref = (hostId,id) => ({key:hostId+":"+id,id,hostId});
  const folders=dirs.map(d=>({path:"d:/WORK/",ref:ref(d.hostId,"p"),name:"local"}));
  const rows=dirs.map(d=>({ref:ref(d.hostId,"a"),project:d.hostId+":p",at:1}));
  const merged=library(dirs,folders,rows);
  assert.equal(merged.projects.length,2);
  assert.deepEqual(merged.projects.map(p=>p.key),initial.projects.map(p=>p.key));
  assert.equal(merged.recent.length,2);
  assert.equal(merged.recent[0].agent.hostId,"company");
  assert.equal(searchLibrary("研发记录 company",new Set(),merged.recent).length,1);
  dirs[0].threads.get(t).pinned=1;
  assert.equal(library(dirs,folders,rows).pinned.length,1);
  rows[0].unpinned=true;
  assert.equal(library(dirs,folders,rows).pinned.length,0);
});

test("the reader pages visible messages only and ignores non-chat events for refresh", () => {
  const sql=new DatabaseSync(":memory:");
  sql.exec(`CREATE TABLE thread_items(thread_id, turn_id, item_id, rollout_ordinal, created_at_ms, item_json, item_type, updated_at_ordinal);
    CREATE TABLE thread_turns(thread_id,turn_id,status,rollout_ordinal,started_at);
    CREATE TABLE timeline_scopes(id,agent_id,subagent_id);
    CREATE TABLE timeline_rows(scope_id,seq_start,row,turn_id,retired_by,item_type);
    INSERT INTO thread_turns VALUES ('t','run','completed',0,1);
    INSERT INTO timeline_scopes VALUES (1,'a',NULL);`);
  const h=new History({has:()=>true,one:(n,q,...args)=>sql.prepare(q).get(...args),
    rows:(n,q,...args)=>sql.prepare(q).all(...args)});
  const add=(seq, type, text) => sql.prepare("INSERT INTO thread_items VALUES ('t','run',?,?,?,?,?,?)")
    .run("id"+seq,seq,seq*1000,JSON.stringify({id:"id"+seq,type,text}),type,seq);
  for(let i=1;i<=42;i++) add(i,i%2===0?"agentMessage":"userMessage","M"+i);
  const page=h.page("t");
  assert.equal(page.messages.length,36);
  assert.equal(page.messages.at(-1).text,"M42");
  assert.equal(h.page("t",page.before).messages.length,6);
  const mark=h.version("t");
  add(43,"reasoning","PRIVATE");add(44,"mcpToolCall","PRIVATE");
  assert.equal(h.version("t"),mark);
  assert(!JSON.stringify(h.page("t")).includes("PRIVATE"));
  assert(!h.changed("t","a"));
  sql.prepare("INSERT INTO timeline_rows VALUES (1,1,?,'run',NULL,'assistant_message')").run(
    JSON.stringify({item:{type:"assistant_message",messageId:"id42"},timestamp:new Date(42000).toISOString()}));
  assert(!h.changed("t","a"));
  add(45,"agentMessage","new");
  assert(h.changed("t","a"));
  assert.notEqual(h.version("t"),mark);
  sql.close();
});

function mock({linked=true,kind="external",inUse=false}={}) {
  const thread=randomUUID(),hostId="h", agent="agent", row={id:thread,at:1,title:"Test",...(linked?{agent}:{})};
  const entry={row,cwd:process.cwd()}, calls=[];
  const stamp=[111,"12345",[thread],kind];
  const snapshot={id:agent,provider:"codex",status:inUse?"running":"idle",persistence:{sessionId:thread}};
  const client={
    fetchAgent:async()=>({agent:snapshot}),
    importAgent:async()=>{calls.push("import");row.agent=agent;return snapshot},
    refreshAgent:async()=>{calls.push("refresh");return {historyDiverged:false}},
  };
  const service=new Sessions({info:{serverId:hostId,pid:1},connect:async()=>client});
  const owner={kind,stamp};
  service.probe={inspect:async(id,expected)=>{
    assert.equal(id,thread);
    if(!expected)return owner;
    assert.deepEqual(expected,stamp);calls.push("end");owner.kind="free";return {kind:"released"};
  }};
  service.feed={hostId,snapshot:async()=>({threads:new Map([[thread,entry]])}),invalidate:()=>{},
    forHandoff:async(id,expected)=>(await service.feed.snapshot(!expected)).threads.get(id)};
  service.history={page:()=>({messages:[]}),version:()=>"v",changed:()=>false,lastTurn:()=>undefined,active:()=>[]};
  return {service,call:(op,extra={})=>service.request({op,hostId,thread,...extra}),owner,calls,agent,thread};
}
test("a tap never takes over. Unknown owners and fabricated or cross-host requests fail closed", async () => {
  for(const kind of ["unknown","external"]){
    const m=mock({kind});
    assert.equal((await m.call("open")).kind,"reader");
    assert.equal((await m.call("take",{token:randomUUID()})).kind,"error");
    assert.equal((await m.call("prepare",{hostId:"other"})).kind,"error");
    assert.deepEqual(m.calls,[]);
    assert.throws(()=>bridge.input.parse({op:"take",hostId:"h",thread:m.thread,pid:42}));
    assert.throws(()=>bridge.input.parse({op:"open",hostId:"h",thread:"../../file"}));
  }
});
test("handoff tickets are single use and reject expiry, owner drift, another thread or another active turn",async()=>{
  for (const scenario of ["extra","newPID","expired","turn","other"]) {
    const m=mock();
    const {token}=await m.call("prepare");assert(token);
    if (scenario==="extra") m.owner.stamp=[111,"12345",[m.thread,randomUUID()],"external"];
    if (scenario==="newPID") m.owner.stamp=[111,"67891",[m.thread],"external"];
    if (scenario==="expired") m.service.tokens.get(token).expires=0;
    if (scenario==="turn") m.service.history.lastTurn=()=>({turn_id:"other",status:"inProgress"});
    if (scenario==="other") m.service.tokens.get(token).thread=randomUUID();
    assert.equal((await m.call("take",{token})).kind,"error");
    assert.deepEqual(m.calls,[]);
  }
  const m=mock(), {token}=await m.call("prepare");
  assert.equal((await m.call("take",{token})).agent,m.agent);
  assert.equal((await m.call("take",{token})).kind,"error");
  assert.deepEqual(m.calls,["end","refresh"]);
});
test("single-flight import, no redundant reload, refresh only on confirmed change", async()=>{
  const m=mock({linked:false,kind:"free"});
  const result=await Promise.all(Array.from({length:10},()=>m.call("open")));
  assert(result.every(x=>x.agent===m.agent));
  await m.call("open");
  assert.deepEqual(m.calls,["import"]);
  m.service.history.changed=()=>true;
  assert((await m.call("open")).refreshed);
  assert.deepEqual(m.calls,["import","refresh"]);
});
test("release rejects shared and busy Paseo workers, never archives or stops the service",async()=>{
  for(const field of [{activeTurn:{}},{backgroundWork:{count:1}},{pendingPermissions:[1]},{status:"initializing"},{status:"running"}])
    assert(busy(field));
  const m=mock({kind:"paseo",inUse:true});
  m.service.history.changed=()=>true;
  assert.equal((await m.call("open")).kind,"open");
  assert.equal((await m.call("release",{agent:m.agent})).kind,"error");
  assert.deepEqual(m.calls,[]);
  const free=mock({kind:"paseo"});
  free.owner.stamp[2].push(randomUUID());
  assert.equal((await free.call("release",{agent:free.agent})).kind,"error");
  assert.deepEqual(free.calls,[]);
  free.owner.stamp[2].pop();
  assert.equal((await free.call("release",{agent:free.agent})).kind,"released");
  assert.deepEqual(free.calls,["end"]);
});
test("unchanged resumes transfer no catalog rows, deleted and re-created rows replay in their final state", () => {
  const log=new Revisions(), [a,b,c]=[randomUUID(),randomUUID(),randomUUID()];
  const item=(id,title)=>({id,title,at:100});
  const snapshot=(items,name="First")=>({
    projects:[{id:"1",name,roots:["D:/P"]}],threads:new Map(items.map(row=>[row.id,{row}]))
  });
  const initial=snapshot([item(a,"A"),item(b,"B")]);
  const changed=snapshot([item(a,"A"),item(c,"C")],"Next");
  const final=snapshot([item(b,"New B"),item(c,"New C")],"Final");
  const cursor=log.current;
  log.record(diff(initial,initial));
  assert.equal(log.current,cursor);
  assert.deepEqual(log.since(cursor,initial),{rows:[],remove:[]});
  assert.equal(log.since(undefined,initial),undefined);
  log.record(diff(initial,changed));
  const intermediate=log.current;
  log.record(diff(changed,final));
  const delta=log.since(cursor,final);
  assert.deepEqual(delta.projects,final.projects);
  assert.deepEqual(delta.remove,[a]);
  assert.deepEqual(new Set(delta.rows.map(r=>r.title)),new Set(["New B","New C"]));
  const packet=catalog.event.parse({hostId:"h",begin:true,...delta,revision:log.current,done:true});
  assert.equal(catalog.input.parse({since:intermediate}).since,intermediate);
  assert(!catalog.input.safeParse({since:"damaged"}).success);
  assert.equal(new Revisions().since(cursor,initial),undefined);
  const client=new DirectoryBuffer();
  client.receive({hostId:"h",begin:true,reset:true,...diff(undefined,initial),revision:cursor,done:true});
  const original=client.value;
  assert(client.receive(packet));
  assert.deepEqual(new Map([...client.value.threads]),new Map([...final.threads].map(([k,v])=>[k,v.row])));
  assert.equal(original.threads.get(b).title,"B");
  assert.equal(client.receive({hostId:"h",begin:true,rows:[],revision:log.current,done:true}),false);
  assert.equal(client.receive({...packet,hostId:"foreign"}),false);
  assert.equal(client.value.hostId,"h");
});

test("interrupted catalog pages cannot corrupt a confirmed cursor or resurrect removed rows",()=>{
  const b=new DirectoryBuffer();
  const packet=(rows,extra={})=>({hostId:"h",rows:rows.map(id=>({id,title:id,at:1})),...extra});
  const first=randomUUID(),second=randomUUID();
  b.receive(packet(["a"],{reset:true,begin:true}));
  assert(!b.value.revision);
  const firstPage=b.value;
  b.receive(packet(["b"],{done:true,revision:first}));
  assert.equal(firstPage.threads.size,1);
  assert.equal(b.value.threads.size,2);
  assert(!b.receive(packet(["uncommitted"],{begin:true,remove:["a"]})));
  assert.equal(b.value.revision,first);
  assert.equal(b.value.threads.size,2);
  assert(!b.value.threads.has("uncommitted"));
  b.discard();
  b.receive(packet(["c"],{begin:true,remove:["b"],revision:second,done:true}));
  assert.deepEqual([...b.value.threads.keys()],["a","c"]);
  b.receive(packet(["bad"],{begin:true,reset:true}));
  b.receive(packet([],{warning:"unavailable",done:true}));
  assert.equal(b.value.revision,second);
  assert.deepEqual([...b.value.threads.keys()],["a","c"]);
  b.receive(packet([],{begin:true,revision:second,done:true}));
  assert.equal(b.value.warning,undefined);
  b.receive(packet(["x"],{begin:true,reset:true,done:true,revision:randomUUID()}));
  assert.deepEqual([...b.value.threads.keys()],["x"]);
});
test("catalog journal eviction always requests a clean reset on expired cursors",()=>{
  const log=new Revisions(),cursor=log.current,empty={threads:new Map(),projects:[]};
  for(let i=0;i<65;i++)log.record({rows:[],remove:[String(i)]});
  assert.equal(log.since(cursor,empty),undefined);
  const midway=log.current;
  log.record({rows:[],remove:Array.from({length:2049},(_,i)=>String(i))});
  assert.equal(log.since(midway,empty),undefined);
  assert.deepEqual(log.since(log.current,empty),{rows:[],remove:[]});
});

test("read-only clock changes and resume return an anchor without resending chat pages",async()=>{
  const m=mock();
  let pages=0, phase={started:Date.now()-12000};
  m.service.history.page=()=>{pages++;return {messages:[{key:7,role:"assistant",text:"A"}]}};
  m.service.history.lastTurn=()=>({turn_id:"now",status:"inProgress"});
  m.service.activity.desktop=()=>phase;
  const first=await m.call("read");
  assert.equal(first.messages.length,1);
  const restored=await m.call("read",{known:first.version});
  assert.equal(restored.kind,"unchanged");
  assert.equal(restored.version,first.version);
  assert(restored.activity.elapsed>=12000);
  phase.until=Date.now()+32000;
  const sleep=await m.call("read",{known:restored.version});
  assert.equal(sleep.kind,"unchanged");
  assert(!sleep.messages && sleep.activity.remaining>31000);
  assert.notEqual(sleep.version,first.version);
  delete phase.until;
  const awake=await m.call("read",{known:sleep.version});
  assert(!awake.activity.remaining && awake.version===first.version);
  assert.equal(pages,1);
  m.service.history.version=()=>"another";
  const appended=await m.call("read",{known:awake.version});
  assert(appended.messages && pages===2);
  m.owner.kind="free";
  assert.equal((await m.call("read",{known:appended.version})).owner,"free");
  assert.equal(pages,3);
  assert.deepEqual(m.calls,[]);
});

test("takeover revalidates before and after release without redundant body comparisons or a second catalog scan",async()=>{
  for (const linked of [true,false]) {
    const m=mock({linked});
    const p=await m.call("prepare");
    let scans=0;
    const orig=m.service.feed.snapshot;
    m.service.feed.snapshot=async force=>{if(force)scans++;return orig()};
    m.service.history.changed=()=>{throw Error("unexpected timeline read")};
    const r=await m.call("take",{token:p.token});
    assert.equal(r.kind,"open");
    assert.equal(scans,linked ? 0 : 1);
    assert.deepEqual(m.calls,["end",linked?"refresh":"import"]);
  }
});
test("invalid tickets do no work, a competing writer after release always prevents refresh",async()=>{
  const m=mock();
  const p=await m.call("prepare");
  const original=m.service.probe.inspect;
  let probes=0;
  m.service.probe.inspect=async(...args)=>{
    probes++;
    const r=await original(...args);
    if(r.kind==="released")m.owner.kind="external";
    return r;
  };
  assert.equal((await m.call("take",{token:randomUUID()})).kind,"error");
  assert.equal(probes,0);
  const res=await m.call("take",{token:p.token});
  assert.equal(res.kind,"reader");assert.equal(res.owner,"external");
  assert.deepEqual(m.calls,["end"]);
});

test("a watched handoff verifies just the linked thread, rejecting archived, moved, or hidden rows",async()=>{
  const db=new DatabaseSync(":memory:");
  const thread=randomUUID(),agent="a",cwd="D:/test";
  db.exec("CREATE TABLE threads(id TEXT PRIMARY KEY,cwd TEXT,archived INT,source TEXT,attached_thread_parent_id TEXT,thread_source TEXT)");
  db.prepare("INSERT INTO threads VALUES (?,?,0,'cli',NULL,'user')").run(thread,cwd);
  let scans=0,lookups=0;
  const feed=new Feed({paseo:cwd,one:(name,sql,id)=>{
    assert.equal(name,"state");assert.equal(id,thread);lookups++;
    return db.prepare(sql).get(id);
  }},"home");
  const entry={row:{id:thread,agent,at:1,title:"Test"},cwd};
  const link={id:agent,thread,hidden:false};
  feed.current={threads:new Map([[thread,entry]])};
  feed.snapshot=async refresh=>{assert(refresh);scans++;return feed.current};
  feed.links.byThread.set(thread,link);feed.links.byAgent.set(agent,link);
  feed.full=false;feed.consumers.add({});feed.agentWatch=true;
  try{
    assert.equal(await feed.forHandoff(thread,agent),entry);
    assert.equal(lookups,1);
    for(const what of ["archived=1","source='exec'","cwd='D:/other'","attached_thread_parent_id='p'","thread_source='agent'"]){
      db.exec("SAVEPOINT changeRow;UPDATE threads SET "+what);
      assert.equal(await feed.forHandoff(thread,agent),undefined);
      db.exec("ROLLBACK TO changeRow;RELEASE changeRow");
    }
    link.hidden=true;assert.equal(await feed.forHandoff(thread,agent),undefined);
    assert.equal(scans,0);link.hidden=false;
    await feed.forHandoff(thread,undefined);
    feed.dirty.add("agent.json");await feed.forHandoff(thread,agent);
    feed.dirty.clear();feed.agentWatch=false;await feed.forHandoff(thread,agent);
    feed.agentWatch=true;feed.consumers.clear();await feed.forHandoff(thread,agent);
    assert.equal(scans,4);
  }finally{db.close()}
});
test("a change in working folder or agent identity invalidates the old confirmation before release",async()=>{
  for(const change of [{cwd:"D:/elsewhere"},{row:{agent:"new"}}]){
    const m=mock(),{token}=await m.call("prepare");
    const current=await m.service.feed.forHandoff(m.thread,m.agent);
    m.service.feed.forHandoff=async()=>({...current,...change});
    assert.equal((await m.call("take",{token})).kind,"error");
    assert.deepEqual(m.calls,[]);
  }
});
