const assert = require('node:assert/strict');
const g = require('../src/map-ui-geometry.js');
assert.deepEqual(g.place(235,0,0,1368,1440,32),{zoomLeft:180,zoomTop:10,panelBottom:59});
assert.deepEqual(g.place(0,0,0,1368,1440,32),{zoomLeft:10,zoomTop:10,panelBottom:59});
assert.deepEqual(g.place(44,55,120,760,800,32),{zoomLeft:54,zoomTop:65,panelBottom:147});
assert.deepEqual(g.place(0,0,0,800,800,32),{zoomLeft:10,zoomTop:10,panelBottom:0});
// Landscape mobile browser with visible toolbar and side system controls.
assert.deepEqual(g.viewport(900,400,900,400,{width:820,height:320,scale:1,offsetLeft:0,offsetTop:0}),{width:820,height:320,left:0,top:0});
assert.deepEqual(g.viewport(900,400,900,400,{width:450,height:200,scale:2}),{width:900,height:400,left:0,top:0});
assert.deepEqual(g.viewport(2560,1440,2560,1440,null),{width:2560,height:1440,left:0,top:0});
assert.deepEqual(g.viewport(390,840,390,840,{width:390,height:680,scale:1,offsetLeft:0,offsetTop:10}),{width:390,height:680,left:0,top:10});
assert.deepEqual(g.place(120,0,0,297,320,26),{zoomLeft:71,zoomTop:10,panelBottom:10});
// A rotation must not mix a stale portrait width with a landscape height.
assert.deepEqual(g.viewport(840,390,390,840,{width:390,height:780,scale:1}),{width:840,height:390,left:0,top:0});
assert.deepEqual(g.viewport(840,390,840,390,{width:820,height:320,scale:1}),{width:820,height:320,left:0,top:0});
const center=[2480,3508], previousCenter=[2000,3100];
assert.deepEqual(g.resizedView({overview:true,zoom:-4,center:previousCenter},-3.5,0,center),{zoom:-3.5,center});
assert.deepEqual(g.resizedView({overview:true,zoom:-3.5,center},-4,0,center),{zoom:-4,center});
assert.deepEqual(g.resizedView({overview:false,zoom:-1,center:previousCenter},-3.5,0,center),{zoom:-1,center:previousCenter});
assert.deepEqual(g.resizedView({overview:false,zoom:-4,center:previousCenter},-3.5,0,center),{zoom:-3.5,center});
// Symmetric panel joins never collide with the painted corners, including
// the CSS-scaled mobile travel panel.
assert.deepEqual(g.jointWidth(100,1100,400,800,80,1,29),73);
assert.deepEqual(g.jointWidth(20,380,45,355,50,1,25),0);
assert.deepEqual(g.jointWidth(100,700,245,555,42,.6,25),64);
assert.deepEqual(g.jointWidth(0,400,36,364,42,1,29),0);
assert.deepEqual(g.jointWidth(0,400,0,0,0,0,29),0);
console.log('Map UI geometry, viewport, rotation and atlas join tests passed');
