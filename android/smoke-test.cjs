const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
for (const file of ['index.html', 'style.css', 'js/main.js', 'js/worker.js']) {
  assert(fs.statSync(path.join(root,file)).size > 0, file);
}
const html = fs.readFileSync(path.join(root,'index.html'),'utf8');
assert(html.includes('href="style.css"') && html.includes('src="js/main.js"'));
const messages = [];
const self = {postMessage: msg => messages.push(msg)};
const ctx = vm.createContext({self, performance, console});
vm.runInContext(fs.readFileSync(path.join(root,'js/worker.js'),'utf8'),ctx);
const initial = {p0:76,p1:4,w0:10,w1:10,turn:0,walls:[]};
self.onmessage({data:{type:'ANALYZE_POSITION',snapshot:initial,targetDepth:2,requestId:1}});
const done = messages.find(m => m.type === 'ANALYZE_DONE');
assert(done && done.bestMove && Number.isFinite(done.winRateWhite) && done.depth >= 1);
assert.equal(done.requestId,1);
const next = {p0:67,p1:4,w0:10,w1:10,turn:1,walls:[]};
self.onmessage({data:{type:'ANALYZE_FULL_GAME',snapshots:[initial,next],moves:[{kind:'P',to:67}],targetDepth:2}});
const review = messages.find(m => m.type === 'REVIEW_DONE');
assert(review && review.results.length===1);
console.log('Web assets, AI search and review smoke test passed.');
