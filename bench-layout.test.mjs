import test from 'node:test';
import assert from 'node:assert/strict';
import { mountPoint,nearestMount,portPoint,connectionPoints } from './bench-layout.mjs';
import { CATALOG,PRESETS,presetGraph } from './catalog.mjs';
test('every 3D mount maps back to the original 2D cell',()=>{
 for(let col=0;col<5;col++)for(let row=0;row<4;row++){
  const [x,,z]=mountPoint(col,row);assert.deepEqual(nearestMount(x,z),{col,row});
  assert.deepEqual(nearestMount(x+.2,z-.2),{col,row});
 }
 assert.equal(nearestMount(20,20),null);
});
test('every preset connection terminates on its actual display port',()=>{
 for(const key of Object.keys(PRESETS)){
  const g=presetGraph(key);
  for(const [i,e] of g.edges.entries()){
   const points=connectionPoints(g,e,i),a=g.nodes.find(n=>n.id===e.from),b=g.nodes.find(n=>n.id===e.to);
   assert.deepEqual(points[0],portPoint(a,CATALOG[a.type].ports.find(p=>p.id===e.out)));
   assert.deepEqual(points.at(-1),portPoint(b,CATALOG[b.type].ports.find(p=>p.id===e.in)));
   assert.ok(points.flat().every(Number.isFinite));
  }
 }
});
test('moving a component moves its connections without mutating the graph',()=>{
 const g=presetGraph('jet'),e=g.edges[0],before=connectionPoints(g,e);
 g.nodes[0].row=3;const snapshot=JSON.stringify(g),after=connectionPoints(g,e);
 assert.notDeepEqual(after[0],before[0]);assert.deepEqual(after.at(-1),before.at(-1));
 assert.equal(JSON.stringify(g),snapshot);
 assert.equal(connectionPoints(g,{from:'missing',to:'comp'}),null);
});
