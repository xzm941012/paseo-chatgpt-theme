import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { buildSync } from "esbuild";
import { randomUUID } from "node:crypto";
import { inflateSync } from "node:zlib";

const bundle = buildSync({
  stdin: {contents: ["server/sleep","server/activity","client/clock","client/infinity-mask","shared/activity","shared/preferences"]
    .map(m => 'export * from "./' + m + '"').join("\n"), resolveDir:process.cwd(), loader:"ts"},
  bundle:true, write:false, format:"esm", platform:"node",
}).outputFiles[0].contents;
const { SleepCache, pendingSleep, Activity, sample, anchor, phase, nextTick, displayTime, mask, isDark, traceStep, ClockMemory,
  activity } =
    await import("data:text/javascript;base64,"+Buffer.from(bundle).toString("base64"));

test("two devices with different clocks resume one turn, even across an OS suspension", () => {
  const time=sample({started:12000},12000+2088000);
  assert.deepEqual(time,{elapsed:2088000});
  const phone=anchor(time,970000);
  assert.deepEqual(phase(phone,970000),{label:"Working",seconds:2088});
  assert.equal(displayTime(2088),"34分钟 48秒");
  assert.equal(displayTime(60),"1分钟 0秒");
  assert.equal(displayTime(3647),"1小时 0分钟");
  assert.equal(displayTime(86399),"23小时 59分钟");
  assert.equal(displayTime(86400),"24小时 0分钟");
  assert.equal(phase(phone,970000+17033).seconds,2105);
  assert.equal(phase(anchor(sample({started:12000},12000+2105033),32000),32000).seconds,2105);
  assert.equal(nextTick(phone,970000+17033),967);
  assert.equal(nextTick({start:0},3600099),59901);
  assert.equal(phase({start:99999},3).seconds,0);
  assert.deepEqual(activity.event.parse({sample:time}),{sample:time});
  assert.throws(()=>activity.event.parse({sample:{elapsed:-100}}));
});

test("a sleep is an absolute countdown and resumes the original clock without drift", () => {
  const device=anchor(sample({started:5000,until:68101},8000),3000);
  assert.deepEqual(phase(device,3000),{label:"Sleeping",seconds:61});
  assert.equal(nextTick(device,3000),101);
  assert.equal(phase(device,3101).seconds,60);
  assert.equal(phase(device,63100).seconds,1);
  assert.deepEqual(phase(device,63101),{label:"Working",seconds:63});
  assert.equal(sample({started:0,until:50},55).remaining,undefined);
});
test("the native texture contains a stationary cell and 120 smooth, closed-loop steps", () => {
  const png=Buffer.from(mask.uri.split(",")[1],"base64");
  assert(png.length<11000);
  assert.equal(png.readUInt32BE(16),48);
  assert.equal(png.readUInt32BE(20),3660);
  const pos=png.indexOf("IDAT");
  const bytes=inflateSync(png.subarray(pos+4,pos+4+png.readUInt32BE(pos-4)));
  const frames=Array.from({length:122},(_,i)=>bytes.subarray(i*49*30,(i+1)*49*30));
  assert.deepEqual(frames[1],frames[121]);
  // Sampling just outside a frame must never pick up the adjacent purple arc.
  for(const cell of frames){
    assert(cell.subarray(0,49*4).every(a=>a===0));
    assert(cell.subarray(-49*4).every(a=>a===0));
  }
  const coverage=a=>a.reduce((v,b)=>v+b,0);
  assert(coverage(frames[0])>coverage(frames[1])*1.41);
  assert.equal(new Set(frames.slice(1,-1).map(a=>a.toString("base64"))).size,120);
  for (let i=0;i<=120;i++) assert.equal(Math.round(traceStep(i/120)*120),i);
  assert.equal(traceStep(.500001),.5);
  assert(isDark("#16181a") && isDark("rgb(30,32,33)") && !isDark("#fafbfc"));
});

test("resume displays the cached time before calibration including a sleep that ended in the background",()=>{
  const c=new ClockMemory();
  c.put("home","a",anchor({elapsed:12000,remaining:30000},50000));
  assert.deepEqual(phase(c.get("home","a",60000),60000),{label:"Sleeping",seconds:20});
  assert.deepEqual(phase(c.get("home","a",93000),93000),{label:"Working",seconds:55});
  assert(!c.get("company","a",60000));
  c.clear("home","a");
  assert(!c.get("home","a",93000));
});
test("clock memory cannot leak between hosts, grow unbounded or reuse a stale anchor",()=>{
  const c=new ClockMemory();
  for(let i=0;i<50;i++)c.put("h",String(i),{start:5000});
  assert(!c.get("h","0",6000));
  assert(c.get("h","49",6000));
  assert(!c.get("h","49",86406000));
  c.put("h","x",{start:7000}); assert(!c.get("h","x",6000));
});
test("only an activity pill is registered, never a draft, model lookup or setting change",async()=>{
  const {readFileSync}=await import("node:fs");
  const pkg=buildSync({entryPoints:["index.client.tsx"],platform:"node",packages:"external",format:"cjs",bundle:true,write:false});
  const code=pkg.outputFiles[0].text;
  assert(!/setThinking\(|listModels\(|addComposerItem\(|codex-effort|codex-draft-effort|codex\.watch/.test(code));
  assert.match(code,/addComposerPillItem/);
  assert(!readFileSync("client/infinity.tsx","utf8").includes("同步中"));
});

function store() {
  const db=new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE threads(id TEXT PRIMARY KEY,reasoning_effort TEXT, archived INT);
    CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,root_turn_id TEXT,status TEXT,started_at INT,
      first_user_item_id TEXT,rollout_ordinal INT,PRIMARY KEY(thread_id,turn_id));
    CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,rollout_ordinal INT,created_at_ms INT,
      started_at_ms INT,completed_at_ms INT,item_json TEXT,item_type TEXT,PRIMARY KEY(thread_id,turn_id,item_id));
    INSERT INTO threads VALUES ('t','persistent',0);
    INSERT INTO thread_turns VALUES ('t','one','one','inProgress',10,'u',1);
    INSERT INTO thread_items VALUES ('t','one','u',1,10500,10500,10500,'{}','userMessage');`);
  const meter=new Activity({has:()=>true,one:(_,sql,...args)=>db.prepare(sql).get(...args)});
  return {meter,db};
}
test("desktop read-only uses the first user item of the original turn, with indexed sleep detection",()=>{
  const {db,meter}=store();
  try{
    assert.deepEqual(meter.desktop("t"),{started:10500});
    assert.equal(meter.desktop("missing"),undefined);
    db.exec(`UPDATE thread_turns SET status='completed';
      INSERT INTO thread_turns VALUES ('t','two','one','inProgress',14,NULL,2);
      INSERT INTO thread_items VALUES ('t','two','s',2,18000,18500,NULL,'{"durationMs":15000}','sleep');`);
    assert.deepEqual(meter.timing("t",20000),{started:10500,until:33500});
    assert.deepEqual(meter.timing("t",34000),{started:10500});
    db.exec("UPDATE thread_items SET completed_at_ms=19000 WHERE item_id='s'");
    assert.deepEqual(meter.timing("t",20000),{started:10500});
    db.exec("UPDATE threads SET reasoning_effort='high'");
    assert.equal(meter.desktop("t"),undefined);
    db.exec("UPDATE thread_turns SET status='interrupted'");
    assert.equal(meter.timing("t",21000),undefined);
  }finally{db.close()}
});
test("active turn snapshot is host-scoped, emits no messages, cancels in flight and never resumes a writer",async()=>{
  let reads=0;
  const emitted=[];
  const db={has:()=>false};
  const meter=new Activity(db),a={id:"a",provider:"codex",status:"running",thinkingOptionId:"persistent",
    persistence:{sessionId:randomUUID()},activeTurn:{startedAt:new Date(Date.now()-5500).toISOString()},
    lastUserMessageAt:new Date(Date.now()-2300).toISOString()};
  const local={info:{serverId:"X"},connect:async()=>{reads++;return {fetchAgent:async()=>({agent:a})}}};
  const run=async (hostId,abort=false)=>{
    const ac=new AbortController();
    meter.watch(local,{hostId,agent:"a"},ac.signal,async e=>{emitted.push(e)});
    if(abort)ac.abort();
    await new Promise(r=>setImmediate(r));
    ac.abort();
  };
  await run("Y");assert.equal(reads,0);
  await run("X",true);assert.equal(emitted.length,0);
  await run("X");assert.equal(emitted.length,1);
  assert.deepEqual(Object.keys(emitted[0].sample),["elapsed"]);
  assert(emitted[0].sample.elapsed>=5500);
  a.effectiveThinkingOptionId="high";
  await run("X");assert.equal(emitted.at(-1).sample,null);
  a.effectiveThinkingOptionId="persistent";a.status="idle";
  const idleCount=emitted.length;
  await run("X");assert.equal(emitted.length,idleCount);
});

const pending = {timestamp:new Date(19_000).toISOString(),ordinal:47,type:"response_item",
  payload:{type:"function_call",name:"sleep",namespace:"clock",call_id:"fixture",arguments:'{"duration_ms":42000}'}};
const usage = {type:"token_usage_record",ordinal:48,payload:{}};
const tailOf = (...rows)=>Buffer.from(rows.map(x=>JSON.stringify(x)+"\n").join(""));
test("live Codex sleep is visible before indexing, only at a complete committed tool call",()=>{
  assert.equal(pendingSleep(tailOf(pending,usage),49,18100),61000);
  assert.equal(pendingSleep(tailOf(pending),48,19000),61000);
  assert.equal(pendingSleep(tailOf(pending),48,19001),undefined);
  assert.equal(pendingSleep(tailOf(pending,usage),52,18000),undefined);
  assert.equal(pendingSleep(tailOf(pending,usage).subarray(0,-3),49,18000),undefined);
  for(const replace of [{name:"other"},{namespace:"custom"},{call_id:""},{type:"message"},
    {arguments:"{"},{arguments:'{"duration_ms":-2}'},{arguments:'{"duration_ms":45000000}'}]){
    assert.equal(pendingSleep(tailOf({...pending,payload:{...pending.payload,...replace}},usage),49,18000),undefined);
  }
  for(const type of ["event_msg","response_item","turn_context"]){
    assert.equal(pendingSleep(tailOf(pending,usage,{type,ordinal:49,payload:{type:"function_call_output"}}),50,18000),undefined);
  }
});
test("repeated clock reads use the committed offset, ignore uncommitted content and reject outside files",async()=>{
  const {mkdirSync,mkdtempSync,writeFileSync,rmSync}=await import("node:fs");
  const {join}=await import("node:path");
  const {tmpdir}=await import("node:os");
  const home=mkdtempSync(join(process.env.FASTCTX_SCRATCH||tmpdir(),"paseo-clock-"));
  const thread=randomUUID(),rollout="rollout-"+thread+".jsonl";
  const inner=join(home,"sessions",rollout),outside=join(home,rollout);
  const bytes=tailOf(pending,usage),done=tailOf({ordinal:49,type:"event_msg",payload:{type:"item_completed"}});
  let reads=0, pos={end:bytes.length,next:49},source=inner;
  const cache=new SleepCache({home,one:name=>{
    if(name==="history")return pos;
    reads++;
    return {rollout_path:source};
  }});
  try{
    mkdirSync(join(home,"sessions"));
    writeFileSync(inner,Buffer.concat([bytes,done]));
    writeFileSync(outside,bytes);
    for(let i=0;i<20;i++)assert.equal(cache.until(thread,"a",18000),61000);
    assert.equal(reads,1);
    pos={end:bytes.length+done.length,next:50};
    assert.equal(cache.until(thread,"a",18000),undefined);
    assert.equal(reads,2);
    source=outside;pos={end:bytes.length,next:49};
    assert.equal(cache.until(thread,"b",18000),undefined);
    assert.equal(cache.until("../invalid","b",18000),undefined);
  }finally{rmSync(home,{recursive:true,force:true})}
});

test("one stale idle snapshot cannot erase the current timer, a confirmed idle clears it",async()=>{
  const a={id:"a",provider:"codex",status:"idle",thinkingOptionId:"persistent",
    activeTurn:{startedAt:new Date(Date.now()-10000).toISOString()}};
  const simulate=async resume=>{
    const ac=new AbortController(),emitted=[];let reads=0;
    const local={info:{serverId:"h"},connect:async()=>({fetchAgent:async()=>({agent:{
      ...a,status:++reads>=2 && resume ? "running" : "idle"
    }})})};
    const meter=new Activity({has:()=>false});
    try {
      const result=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error("no result")),3600);
        meter.watch(local,{hostId:"h",agent:"a"},ac.signal,async e=>{
          emitted.push(e);
          clearTimeout(timer);
          resolve(e);
        });
      });
      assert.equal(emitted.length,1);
      assert.equal(reads,resume?2:3);
      if(resume)assert(result.sample.elapsed>=10000);
      else assert.equal(result.sample,null);
    }finally{ac.abort()}
  };
  await Promise.all([simulate(true),simulate(false)]);
});
