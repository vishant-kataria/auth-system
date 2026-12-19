const test = require('node:test');
const assert = require('node:assert/strict');
const script = require('node:fs').readFileSync(require.resolve('../public/support.js'),'utf8');
test('support links follow valid publications and keep their fallback on failure',async()=>{
  for(const support of ['desk@example.org',null,'bad?bcc=x@example.org',false]){
    const link={href:'mailto:support@vishant.me'};
    await require('node:vm').runInNewContext(script,{
      AbortSignal,document:{querySelectorAll:()=>[link]},
      fetch:async()=>{if(!support)throw Error('offline');return {ok:true,json:async()=>({support})};}
    });
    assert.equal(link.href,support==='desk@example.org'?'mailto:desk@example.org':'mailto:support@vishant.me');
  }
});
