import test from 'node:test';
import assert from 'node:assert/strict';
import {PRESETS,presetGraph,validateGraph,connect,replacePart,moveNode,graphParameters} from './catalog.mjs';
for(const key of Object.keys(PRESETS)) test(`${key} topology is complete`,()=>assert.equal(validateGraph(presetGraph(key)).valid,true));
test('an open spool invalidates the jet, even with a complete air path',()=>{
 const g=presetGraph();g.edges=g.edges.filter(e=>e.from!=='spool');assert.equal(validateGraph(g).valid,false);
});
test('mismatched energy ports cannot latch',()=>{
 const g=presetGraph();assert.equal(connect(g,{from:'fuel',out:'fuelOut',to:'comp',in:'airIn'}).ok,false);
});
test('no occupied mount overwrite',()=>{
 const g=presetGraph();assert.equal(moveNode(g,'intake',1,0).ok,false);assert.equal(g.nodes[0].col,0);
});
test('replacement changes actual calculation parameters',()=>{
 const g=presetGraph();assert.equal(replacePart(g,'comp','compressorHigh').ok,true);assert.equal(graphParameters(g).pressureRatio,12);assert.equal(validateGraph(g).valid,true);
});
test('incompatible replacement is rolled back',()=>{
 const g=presetGraph('ice');assert.equal(replacePart(g,'engine','h2ice').ok,false);assert.equal(g.nodes.find(n=>n.id==='engine').type,'i4');
});
test('additional source is not given unmodeled power credit',()=>{
 const g=presetGraph('ice');g.nodes.push({id:'extra',type:'v8',col:0,row:2});assert.equal(validateGraph(g).valid,false);
});
test('a serial duct preserves an air path',()=>{
 const g=presetGraph();g.edges=g.edges.filter(e=>e.from!=='intake');g.nodes.push({id:'tube',type:'duct',col:0,row:2});
 assert.equal(connect(g,{from:'intake',out:'airOut',to:'tube',in:'airIn'}).ok,true);
 assert.equal(connect(g,{from:'tube',out:'airOut',to:'comp',in:'airIn'}).ok,true);assert.equal(validateGraph(g).valid,true);
});
test('a disconnected shaft loop is not a usable power network',()=>{
 const g=presetGraph('ice');g.nodes.push({id:'a',type:'shaft',col:0,row:2},{id:'b',type:'shaft',col:1,row:2});
 connect(g,{from:'a',out:'shaftOut',to:'b',in:'shaftIn'});connect(g,{from:'b',out:'shaftOut',to:'a',in:'shaftIn'});
 assert.equal(validateGraph(g).valid,false);
});
test('duplicate edge IDs cannot hide branching power paths',()=>{
 const g=presetGraph('electric');g.nodes.push({id:'extra',type:'shaft',col:0,row:2});
 g.edges.push({id:'e2',from:'motor',out:'shaftOut',to:'extra',in:'shaftIn'},{id:'e2',from:'extra',out:'shaftOut',to:'gear',in:'shaftIn'});
 assert.equal(validateGraph(g).valid,false);
});
test('prototype keys are not components',()=>{
 const g=presetGraph();assert.equal(replacePart(g,'comp','toString').ok,false);assert.equal(g.nodes.find(n=>n.id==='comp').type,'compressor');
});

test('electric alternatives preserve the topology and change the input efficiencies', () => {
  const graph = presetGraph('electric');
  assert.equal(replacePart(graph, 'inv', 'inverterLowLoss').ok, true);
  assert.equal(replacePart(graph, 'motor', 'motorHighEfficiency').ok, true);
  assert.equal(validateGraph(graph).valid, true);
  assert.deepEqual([graphParameters(graph).inverterEta, graphParameters(graph).motorEta], [.985, .97]);
});
