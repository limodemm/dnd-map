const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const zoom = require('../src/map-zoom.js');
for (const [w,h] of [[351,702],[768,360],[1728,972],[2560,1440],[3440,1440],[9000,6000]]) {
  const min = Math.min(0,Math.log2(Math.min(w/7016,h/4960)));
  const max = 0, n = zoom.steps(min,max), step=zoom.stepSize(min,max);
  let current=min;
  for(let i=0;i<n;i++) {
    const next=zoom.target(current,min,max,1,1);
    assert.ok(Math.abs((next-current)-step)<1e-8);
    current=next;
  }
  assert.equal(current,max);
  for(let i=0;i<n;i++) current=zoom.target(current,min,max,-1,1);
  assert.equal(current,min);
  assert.equal(zoom.target(max,min,max,1,1),max);
  assert.equal(zoom.target(min,min,max,-1,1),min);
  if(step) {
    const mid=min+step*0.23;
    assert.ok(zoom.target(mid,min,max,1,1)>mid);
    assert.ok(zoom.target(mid,min,max,-1,1)<mid);
  }
}
const context={URL, self:{registration:{scope:'https://example.com/dnd-map/'},addEventListener(){}}};
vm.createContext(context);
vm.runInContext(fs.readFileSync(require.resolve('../map-tile-cache-sw.js'),'utf8'),context);
const accepts=(path,destination='image',method='GET')=>context.isTile({url:new URL(path,'https://example.com/dnd-map/').href,destination,method});
let count=0;
for(const [level,nx,ny] of [[-2,4,3],[-1,7,5],[0,14,10]]) {
  for(let x=0;x<nx;x++) for(let y=0;y<ny;y++){
    assert.ok(accepts('assets/map-tiles-v1/'+level+'/'+x+'_'+y+'.webp')); count++;
  }
  assert.equal(accepts('assets/map-tiles-v1/'+level+'/'+nx+'_0.webp'),false);
}
assert.equal(count,187);
assert.ok(accepts('assets/map-tiles-v1/overview.webp'));
for(const path of ['index.html','src/main.mjs','map.jpg','assets/map-tiles-v1/manifest.json','assets/map-tiles-v1/0/0_0.webp?v=2','https://other.example/dnd-map/assets/map-tiles-v1/overview.webp'])assert.equal(accepts(path),false);
assert.equal(accepts('assets/map-tiles-v1/overview.webp','script'),false);
assert.equal(accepts('assets/map-tiles-v1/overview.webp','image','POST'),false);
console.log('Zoom and tile-cache tests passed');
