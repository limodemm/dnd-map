const assert = require('node:assert/strict');
const q = require('../src/map-tile-quality.js');
const z = require('../src/map-zoom.js');
for(const [w,h,dpr,desktop] of [[2560,1440,1,true],[2560,1440,1.25,true],[1920,1080,1,true],[390,844,3,false],[844,390,2,false],[3840,2160,1,true]]) {
  const min = Math.min(0,Math.log2(Math.min(.9*w/7016,.9*h/4960)));
  let zoom=min;
  let previous=-2;
  for(let i=0;i<=z.steps(min,0);i++){
    const level=q.level(zoom,dpr,desktop);
    assert.ok(level>=-2 && level<=0 && level>=previous);
    // No upsampling relative to the selected device-pixel budget,
    // except when the source's native resolution is already exhausted.
    if(level<0) assert.ok(2**level+1e-8>=2**zoom*Math.min(3,dpr));
    previous=level;
    zoom=z.target(zoom,min,0,1,1);
  }
  assert.equal(q.level(0,dpr,desktop),0);
}
assert.equal(q.level(-1.936,1,true),-1);
assert.equal(q.level(-.968,1,true),0);
assert.equal(q.level(-4.3,1,false),-2);
console.log('Tile quality tests passed');
