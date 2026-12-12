// Explicit opt-in only. Sends synthetic speech to the configured ASR provider and
// its transcripts to the configured LLM. No microphone, profile or user documents.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { buildSync } from 'esbuild';
import { liveTerms, createCodingVoice } from '../src/lib/codingVoice.js';
import { codingStream, codingModel, warmCoding } from '../src/lib/codingModel.js';
import { createCodingEngine } from '../src/lib/codingEngine.js';

if (!process.argv.includes('--live')) throw new Error('Use --live for paid synthetic voice and model calls.');
const require = createRequire(import.meta.url);
require('dotenv').config({quiet:true});
const dir = '.cache/speech-check';
mkdirSync(dir,{recursive:true});
buildSync({ entryPoints:['src/lib/asrEngine.js'], bundle:true, packages:'external', platform:'node', outfile:dir+'/asr.cjs' });
const {startASR, feedAudio, stopASR} = require('../'+dir+'/asr.cjs');

// Evaluation fixtures only. The assistant never receives the expected answers.
const cases = [
  ['concept','interview','请解释一下进程和线程有什么区别？', /地址空间|资源分配|内存空间/],
  ['arithmetic','interview','一件商品原价两百元，先打八折，再减去三十元，最后多少钱？', /130|一百三十/],
  ['situation','interview','如果项目马上要延期了，你会怎么和客户沟通？', /风险|原因|进度|延[期迟]/],
  ['coding','coding','给定一个升序整数数组，请用二分查找目标值，找不到就返回负一。', /(?=[\s\S]*?return\s+-\s*1)(?=[\s\S]*?\x60\x60\x60)/],
  ['document','document','会议纪要写明周三提交初稿，周五完成评审。请问哪一天提交初稿？', /周三|星期三/],
  ['evidence','court','收据只写了收到五千元，没写付款日期。请问能确定是哪天付的吗？', /无法|不能|未注明|不足以|不可以|不确定/],
  ['reasoning','interview','一个盒子里只有红球和蓝球，至少取几个球才能保证有两个同色？', /三个|三颗|3/],
  ['follow','interview','那如果再增加一种颜色，至少要取几个呢？', /四个|四颗|4/],
];
const extended = [
  ['translate','coding','请把明天的会议取消了翻译成英语。', /meeting.{0,26}(?:was|is|has been|got|had been)\s+cancel(?:l)?ed/i],
  ['physics','interview','光从空气进入水中，速度会怎样变化？', /变慢|减慢|减小|降低|变小|下降|减速/],
  ['decimal','document','本月预算是二点五万元，已经用了八千元，请问还剩多少钱？', /1\.7\s*万|17,?000|一万七千/],
  ['correction','document','把已经使用的金额改为九千元，剩余预算是多少？', /1\.6\s*万|16,?000|一万六千/],
  ['negative','court','证人说他没有亲眼见到签字，只听同事说过。他能否证明自己亲眼看到了签字？', /不能|不可以|无法|否定|没有亲眼/],
  ['code2','coding','请写一个函数，判断一个字符串是不是回文，忽略大小写。', /lower|casefold|tolower|[Ll]ower[Cc]ase/],
];
const now = () => performance.now();
const r = Math.round;
function audio(id, text) {
  const file = dir+'/'+id;
  execFileSync('say',['-v','Tingting','-r','205','-o',file+'.aiff',text]);
  execFileSync('afconvert',['-f','WAVE','-d','LEI16@16000','-c','1',file+'.aiff',file+'.wav']);
  const b = readFileSync(file+'.wav'), index=b.indexOf('data');
  const pcm = new Int16Array(b.buffer,b.byteOffset+index+8,b.readUInt32LE(index+4)/2);
  let tail=pcm.length;
  while(tail>=160) {
    let energy=0;
    for(let j=tail-160;j<tail;j++) energy+=pcm[j]**2;
    if(Math.sqrt(energy/160)>100) break;
    tail-=160;
  }
  if (tail<1600) throw new Error('Empty synthesized speech');
  return {pcm,tail};
}
const useful = answer => answer.replace(/^## 当前题目[\s\S]*?(?=\n## |$)/,'').replace(/^#{1,4}[^\n]*(?:\n|$)/gm,'').replace(/[\s`*#]/g,'');
let report = [], outputs, end, attempts;
const engine = createCodingEngine({
  modelFor:codingModel,
  stream(...args) { attempts++; return codingStream(...args); },
  publish(state) {
    if (!outputs || !state.answer) return;
    outputs.push({ms:r(now()-end), id:state.id, tentative:state.tentative, text:useful(state.answer), stage:state.stage});
  }
});
async function run([id,scene,text,expect]) {
  if(!['follow','correction'].includes(id)) engine.reset();
  engine.configure(scene);
  const {pcm,tail}=audio(id,text);
  const transcript = [], timeline = [];
  attempts=0;
  let last, pending, finalAt;
  const voice=createCodingVoice(t=>{
    finalAt=r(now()-end);
    timeline.push([finalAt,'confirm',t]);
    pending=engine.submit(t,{voice:true,transcript:true});
  },160,{
    hasParent:()=>engine.snapshot().selected>=0,
    warm:warmCoding,
    prepare:t=>{timeline.push([r(now()-end),'draft',t]);engine.submit(t,{voice:true,transcript:true,draft:true});},
    cancel:()=>engine.cancelDraft()
  });
  await startASR({lang:'zh',asrEngine:'doubao',scene,extraHotwords:liveTerms(scene),enableSpeakerInfo:false},result=>{
    for(const [index,u] of result.utterances.entries()) {
      if(transcript[index]?.text===u.text && transcript[index]?.definite===u.definite) continue;
      transcript[index]=u;
      timeline.push([r(now()-end),u.definite?'final':'partial',u.text]);
      voice.accept({id:index,source:'system',speaker:'interviewer',text:u.text,finalized:u.definite,
        audioStartMs:u.startMs,audioEndMs:u.endMs});
    }
  },msg=>console.error('ASR failed',String(msg).slice(0,90)),'system');
  const start=now();
  end=start+tail/16;
  outputs=[];
  for(let i=0;i<pcm.length+30000;i+=1600) {
    const frame=new Int16Array(1600);
    if(i<pcm.length) frame.set(pcm.subarray(i,i+1600));
    await wait(Math.max(0,start+(i+1600)/16-now()));
    voice.level(Math.sqrt(frame.reduce((sum,sample)=>sum+sample*sample,0)/frame.length)/32768);
    feedAudio(frame,false,'system');
  }
  await stopASR('system');
  await wait(450);
  await pending;
  last=engine.snapshot();
  const accepted = outputs.filter(x=>x.id===last.id && !last.tentative && useful(last.answer).startsWith(x.text));
  const first=accepted.find(x=>x.text.length>=12 || (x.text.length && x.stage==='已完成'))?.ms;
  const done=accepted.find(x=>x.stage==='已完成'&&!x.tentative)?.ms;
  const confirmed=accepted.find(x=>!x.tentative && (x.text.length>=12 || x.stage==='已完成'))?.ms;
  const statement = last.answer.split(/^#{1,4}\s*思路/m)[0];
  const extraConstraints = id==='coding' && /无重复|不重复|元素唯一|10\s*(?:\^|\*\*)|范围在|长度为|互不相同/.test(statement);
  const extraFiltering = id==='code2' && /isalnum|isLetterOrDigit|is_alphanumeric|[^\w]replace(?:All)?\s*\(|[^\w]filter\s*\(/i.test(last.answer);
  const ok=done!=null && expect.test(last.answer) && !extraConstraints && !extraFiltering;
  const result={id,scene,text,heard:transcript.map(u=>u?.text).join(''),label:last.label,kind:last.kind,model:last.model,
    first,confirmed,done,finalAt,ok,attempts,notice:last.notice,answer:last.answer,timeline};
  outputs=null;
  voice.clear();
  console.log('MEASURE',id,first,confirmed,done,'check',ok,'calls',attempts,result.heard);
  report.push(result);
  writeFileSync(dir+'/report.json',JSON.stringify(report,null,2));
}
const selected = process.argv.includes('--all') ? [...cases,...extended] : process.argv.includes('--extended') ? extended : cases;
const casesToRun=process.argv.filter(arg=>arg.startsWith('--case=')).map(arg=>arg.slice(7));
const requested=casesToRun.length ? [...cases,...extended].filter(([id])=>casesToRun.includes(id)) : selected;
if (!requested.length) throw new Error('No matching test cases');
for (const item of requested) await run(item);
const ordered = report.map(t=>t.first).filter(Number.isFinite).sort((a,b)=>a-b);
const mid = (ordered.length-1)/2;
console.log('First usable content (ms)', { median: (ordered[Math.floor(mid)]+ordered[Math.ceil(mid)])/2,
  max: ordered.at(-1), answered: ordered.length, checks: report.filter(x=>x.ok).length, total: report.length });
if (report.some(x=>!x.ok)) process.exitCode=1;
