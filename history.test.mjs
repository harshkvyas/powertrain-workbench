import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSavedRuns } from './history.mjs';
import { PRESETS, presetGraph, graphParameters, connect } from './catalog.mjs';
import { JET_DEFAULTS, POWER_DEFAULTS, jetCycle, powerBudget, gearPair, regenEnergy } from './math.mjs';

const clone = value => structuredClone(value);
const parse = runs => parseSavedRuns(JSON.stringify({ runs }));
const meta = id => ({ id, at: '2026-10-13T21:00:00.000Z' });
function network(architecture = 'jet') {
  const graph = presetGraph(architecture);
  if (architecture === 'jet') return { ...meta('jet-run'), kind: 'Turbojet', graph,
    model: 'constant-cp single-spool cycle v1', inputs: { ...JET_DEFAULTS }, result: jetCycle() };
  const inputs = { ...POWER_DEFAULTS, ...graphParameters(graph), architecture, fuelKW: 700, batteryKW: 80 };
  if (architecture === 'electric') inputs.fuelKW = 0;
  if (['ice', 'h2ice'].includes(architecture)) inputs.batteryKW = 0;
  return { ...meta(`${architecture}-run`), kind: PRESETS[architecture].name, graph,
    model: 'constant-efficiency power network v1', inputs, result: powerBudget(inputs) };
}
const gearInputs = { inputRpm: 6000, inputTorqueNm: 250, ratio: 4, efficiency: .96 };
const regenInputs = { massKg: 1500, speedMS: 27.78, efficiency: .65, capacityKWh: .15 };
const experiments = [
  { ...meta('gears-run'), kind: 'Gears & shaft', solver: 'gears', version: 'analytical-v1', warnings: [], elapsedMs: 0,
    inputs: gearInputs, result: gearPair(gearInputs) },
  { ...meta('regen-run'), kind: 'KERS / recovery', solver: 'regen', version: 'analytical-v1', warnings: [], elapsedMs: 0,
    inputs: regenInputs, result: regenEnergy(regenInputs) },
  { ...meta('combustion-run'), kind: 'Combustion', solver: 'combustion', version: '3.2.0', warnings: ['Test fixture'], elapsedMs: 20,
    inputs: { fuel: 'CH4', temperatureK: 300, pressureBar: 1, phi: .6 },
    result: { flameK: 1600, cpJkgK: 1200, densityKgM3: .25, enthalpyResidualJkg: 0,
      topSpecies: [{ name: 'N2', moleFraction: .7 }], mechanism: 'gri30.yaml' } },
  { ...meta('cooling-run'), kind: 'Cooling loop', solver: 'cooling', version: '7.2.0', warnings: [], elapsedMs: 20,
    inputs: { inletC: 30, outletC: 60, pressureBar: 2, massFlowKgS: .5 },
    result: { heatKW: 62.7, cpJkgK: 4180, densityKgM3: 990, viscosityPaS: .001, phase: 'liquid' } },
  { ...meta('battery-run'), kind: 'Battery discharge', solver: 'battery', version: '26.6.0', warnings: [], elapsedMs: 200,
    inputs: { cRate: 1, durationS: 600, initialSoc: .9, temperatureC: 25 },
    result: { energyWh: 3, actualDurationS: 600, finalVoltageV: 3.6, nominalCapacityAh: 5,
      timeS: [0, 300, 600], voltageV: [4.1, 3.9, 3.6], termination: 'final time', parameterSet: 'Chen2020' } },
];

test('preserves app-shaped records for all seven networks and five experiment types', () => {
  const runs = [...Object.keys(PRESETS).map(network), ...experiments];
  assert.deepEqual(parse(runs), runs);
});

test('malformed JSON and wrong top-level shapes cannot throw', () => {
  for (const raw of [undefined, null, 1, '', '{', 'null', 'false', '2', '"text"', '[]', '{}', '{"runs":null}', '{"runs":{}}']) {
    assert.doesNotThrow(() => parseSavedRuns(raw));
    assert.deepEqual(parseSavedRuns(raw), []);
  }
});

test('bad neighbors are skipped, valid ordering is retained, and IDs are unique', () => {
  const good = network(), other = clone(experiments[0]);
  const rows = [null, {}, good, { id: 'x', kind: 'Turbojet' }, 'garbage', other, clone(good)];
  assert.deepEqual(parse(rows), [good, other]);
});

test('returns at most 100 valid records without letting earlier bad records use the limit', () => {
  const good = Array.from({ length: 105 }, (_, i) => ({ ...network(), id: `run-${i}` }));
  const result = parse([...Array(20).fill(null), ...good]);
  assert.equal(result.length, 100);
  assert.equal(result[0].id, 'run-0');
  assert.equal(result.at(-1).id, 'run-99');
});

test('rejects invalid identity, dates, result shapes, model kinds and solver mismatches', () => {
  const edits = [r => r.id = '" onfocus="alert(1)', r => r.at = 'not a date',
    r => r.result = null, r => r.result = [], r => r.result = {}, r => r.result.valid = false,
    r => r.inputs = null, r => r.kind = 'Invented engine', r => r.model = 'future-model',
    r => r.solver = 'combustion', r => r.warnings = [5], r => r.elapsedMs = -1];
  for (const edit of edits) { const run = network(); edit(run); assert.deepEqual(parse([run]), []); }
  const mixed = clone(experiments[0]); mixed.solver = 'battery';
  assert.deepEqual(parse([mixed]), []);
});

test('restored inputs must be complete finite numbers, never executable strings or objects', () => {
  const edits = [r => r.inputs.massFlowKgS = '8', r => r.inputs.pressureRatio = {},
    r => r.inputs.ambientK = true, r => r.inputs.fuelLHV = null,
    r => r.inputs.turbineInletK = -1, r => delete r.inputs.nozzleEta,
    r => r.inputs.unrecognized = 10];
  for (const edit of edits) { const run = network(); edit(run); assert.deepEqual(parse([run]), []); }
  const combustion = clone(experiments[2]); combustion.inputs.fuel = '<img>';
  assert.deepEqual(parse([combustion]), []);
  const backend = clone(experiments[3]); backend.inputs.massFlowKgS = '0.5';
  assert.deepEqual(parse([backend]), []);
});

test('rejects invalid graph shapes and topology before restoration', () => {
  const edits = [r => r.graph = null, r => r.graph.nodes = null, r => r.graph.edges = {},
    r => r.graph.nodes[0] = null, r => r.graph.edges[0] = 2,
    r => r.graph.architecture = 'toString', r => r.graph.nodes[0].type = 'toString',
    r => r.graph.nodes[0].id = 'bad"]', r => r.graph.nodes[0].col = .5,
    r => r.graph.nodes[0].row = 6, r => r.graph.edges[0].in = 'shaftIn',
    r => r.graph.edges.pop(), r => r.graph.edges[0].id = r.graph.edges[1].id,
    r => r.graph.nodes[0].col = 1];
  for (const edit of edits) { const run = network(); edit(run); assert.deepEqual(parse([run]), []); }
});

test('retains supported serial links and catalog parameter extras produced by existing app state', () => {
  const run = network();
  run.graph.nodes.push({ id: 'duct-ab123', type: 'duct', col: 0, row: 2 });
  run.graph.edges = run.graph.edges.filter(edge => edge.from !== 'intake');
  connect(run.graph, { from: 'intake', out: 'airOut', to: 'duct-ab123', in: 'airIn' });
  connect(run.graph, { from: 'duct-ab123', out: 'airOut', to: 'comp', in: 'airIn' });
  assert.deepEqual(parse([run]), [run]);
  const power = network('series'); power.inputs.ratio = 4; power.inputs.pressureRatio = 8;
  assert.deepEqual(parse([power]), [power]);
});

test('rejects inconsistent network architecture and contradictory power inputs', () => {
  const wrongKind = network('electric'); wrongKind.kind = 'Combustion';
  const wrongArchitecture = network('electric'); wrongArchitecture.inputs.architecture = 'ice';
  const fuelEV = network('electric'); fuelEV.inputs.fuelKW = 100;
  assert.deepEqual(parse([wrongKind, wrongArchitecture, fuelEV]), []);
});

test('prototype keys and deeply nested data are rejected without losing the next valid record', () => {
  const unsafe = JSON.parse(JSON.stringify(network()).replace('"inputs":{', '"inputs":{"__proto__":{"polluted":true},'));
  const deep = network(); let nested = {}; deep.result.extra = nested;
  for (let i = 0; i < 30; i++) nested = nested.child = {};
  const good = network('ice');
  assert.deepEqual(parse([unsafe, deep, good]), [good]);
  assert.equal({}.polluted, undefined);
});

test('invalid external solver data is not presented as a saved successful experiment', () => {
  const invalid = clone(experiments[4]); invalid.result.voltageV = ['3.5'];
  const badSpecies = clone(experiments[2]); badSpecies.result.topSpecies = null;
  const badVersion = clone(experiments[0]); badVersion.version = 'unknown-model';
  const badCooling = clone(experiments[3]); badCooling.inputs.outletC = 20;
  const failedBackend = clone(experiments[2]); failedBackend.result.valid = false;
  assert.deepEqual(parse([invalid, badSpecies, badVersion, badCooling, failedBackend]), []);
});
