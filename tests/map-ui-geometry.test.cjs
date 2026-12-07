const assert = require('node:assert/strict');
const g = require('../src/map-ui-geometry.js');
assert.deepEqual(g.place(235,0,0,1368,1440,32),{zoomLeft:180,zoomTop:10,panelBottom:59});
assert.deepEqual(g.place(0,0,0,1368,1440,32),{zoomLeft:10,zoomTop:10,panelBottom:59});
assert.deepEqual(g.place(44,55,120,760,800,32),{zoomLeft:54,zoomTop:65,panelBottom:147});
assert.deepEqual(g.place(0,0,0,800,800,32),{zoomLeft:10,zoomTop:10,panelBottom:0});
console.log('Map UI geometry tests passed');
