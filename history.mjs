import { CATALOG, PRESETS, validateGraph } from './catalog.mjs';
import { JET_DEFAULTS, POWER_DEFAULTS, jetCycle, powerBudget, gearPair, regenEnergy } from './math.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const finiteFields = (value, keys) => keys.every(key => Number.isFinite(value[key]));
const version = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/.test(value);
const parameterKeys = new Set([
  ...Object.keys(JET_DEFAULTS), ...Object.keys(POWER_DEFAULTS),
  ...Object.values(CATALOG).flatMap(part => Object.keys(part.parameters)),
]);
const solvers = {
  combustion: { kind: 'Combustion', inputs: ['fuel', 'temperatureK', 'pressureBar', 'phi'], result: ['flameK', 'cpJkgK', 'densityKgM3', 'enthalpyResidualJkg'] },
  cooling: { kind: 'Cooling loop', inputs: ['inletC', 'outletC', 'pressureBar', 'massFlowKgS'], result: ['heatKW', 'densityKgM3', 'cpJkgK', 'viscosityPaS'] },
  battery: { kind: 'Battery discharge', inputs: ['cRate', 'durationS', 'initialSoc', 'temperatureC'], result: ['energyWh', 'actualDurationS', 'finalVoltageV', 'nominalCapacityAh'] },
  gears: { kind: 'Gears & shaft', inputs: ['inputRpm', 'inputTorqueNm', 'ratio', 'efficiency'], result: ['outputRpm', 'outputTorqueNm', 'outputKW', 'lossKW'] },
  regen: { kind: 'KERS / recovery', inputs: ['massKg', 'speedMS', 'efficiency', 'capacityKWh'], result: ['storedKWh', 'lossKWh', 'kineticKWh'] },
};

// Check parsed JSON before any restoration or HTML/selector interpolation.
function safeTree(value, depth = 0) {
  if (depth > 10) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 20000;
  if (Array.isArray(value)) return value.length <= 10000 && value.every(item => safeTree(item, depth + 1));
  return object(value) && Object.keys(value).length <= 200 && Object.entries(value).every(([key, item]) =>
    !['__proto__', 'constructor', 'prototype'].includes(key) && safeTree(item, depth + 1));
}

function safeGraph(graph) {
  if (!object(graph) || !Object.hasOwn(PRESETS, graph.architecture)
    || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)
    || graph.nodes.length > 20 || graph.edges.length > 100) return false;
  if (!graph.nodes.every(node => object(node) && id(node.id) && Object.hasOwn(CATALOG, node.type)
    && Number.isInteger(node.col) && Number.isInteger(node.row)
    && node.col >= 0 && node.col <= 4 && node.row >= 0 && node.row <= 3)) return false;
  if (!graph.edges.every(edge => object(edge) && ['id', 'from', 'out', 'to', 'in'].every(key => id(edge[key])))) return false;
  return validateGraph(graph).valid;
}

function bounded(inputs, ranges) {
  return Object.entries(ranges).every(([key, [low, high]]) => Number.isFinite(inputs[key]) && inputs[key] >= low && inputs[key] <= high);
}

function validExperiment(run) {
  if (!Object.hasOwn(solvers, run.solver) || run.graph !== undefined || run.model !== undefined) return false;
  const spec = solvers[run.solver], inputs = run.inputs, result = run.result;
  if (run.kind !== spec.kind || !version(run.version)
    || Object.keys(inputs).length !== spec.inputs.length
    || !spec.inputs.every(key => Object.hasOwn(inputs, key))
    || !Object.entries(inputs).every(([key, value]) => key === 'fuel' ? ['CH4', 'H2'].includes(value) : Number.isFinite(value))
    || !finiteFields(result, spec.result)) return false;
  if (run.solver === 'gears' || run.solver === 'regen') {
    return run.version === 'analytical-v1' && result.valid === true
      && (run.solver === 'gears' ? gearPair(inputs) : regenEnergy(inputs)).valid;
  }
  if (run.solver === 'combustion') {
    return bounded(inputs, { temperatureK: [250, 1200], pressureBar: [.5, 60], phi: [.15, 2.5] })
      && Array.isArray(result.topSpecies) && result.topSpecies.length <= 100
      && result.topSpecies.every(species => object(species) && typeof species.name === 'string'
        && bounded(species, { moleFraction: [0, 1] }));
  }
  if (run.solver === 'cooling') {
    return bounded(inputs, { inletC: [1, 180], outletC: [1, 180], pressureBar: [1, 20], massFlowKgS: [.01, 20] })
      && inputs.outletC > inputs.inletC;
  }
  return bounded(inputs, { cRate: [.1, 3], durationS: [1, 3600], initialSoc: [.05, 1], temperatureC: [10, 45] })
    && Array.isArray(result.timeS) && Array.isArray(result.voltageV) && result.timeS.length > 0
    && result.timeS.length === result.voltageV.length
    && result.timeS.every(Number.isFinite) && result.voltageV.every(Number.isFinite);
}

function validNetwork(run) {
  if (run.solver !== undefined || !safeGraph(run.graph) || run.result.valid !== true) return false;
  const architecture = run.graph.architecture;
  if (!Object.entries(run.inputs).every(([key, value]) => parameterKeys.has(key)
    && (key === 'architecture' ? Object.hasOwn(PRESETS, value) : Number.isFinite(value)))) return false;
  if (architecture === 'jet') {
    return run.kind === 'Turbojet' && run.model === 'constant-cp single-spool cycle v1'
      && finiteFields(run.inputs, Object.keys(JET_DEFAULTS)) && jetCycle(run.inputs).valid
      && finiteFields(run.result, ['thrustN', 'fuelKgS', 'compressorKW', 'turbineKW', 'jetPowerKW', 'exitVelocityMS', 'energyResidualKW']);
  }
  return run.kind === PRESETS[architecture].name && run.model === 'constant-efficiency power network v1'
    && run.inputs.architecture === architecture
    && finiteFields(run.inputs, Object.keys(POWER_DEFAULTS).filter(key => key !== 'architecture'))
    && powerBudget(run.inputs).valid && finiteFields(run.result, ['wheelKW', 'lossKW', 'inputKW', 'energyResidualKW']);
}

function validRun(run) {
  return object(run) && safeTree(run) && id(run.id) && typeof run.at === 'string'
    && Number.isFinite(Date.parse(run.at)) && object(run.inputs) && object(run.result)
    && (run.result.valid === undefined || run.result.valid === true)
    && (run.warnings === undefined || (Array.isArray(run.warnings) && run.warnings.every(w => typeof w === 'string')))
    && (run.elapsedMs === undefined || (Number.isFinite(run.elapsedMs) && run.elapsedMs >= 0))
    && (run.graph !== undefined ? validNetwork(run) : validExperiment(run));
}

/** Retain good app-created records in order; never execute or repair stored data. */
export function parseSavedRuns(rawString) {
  if (typeof rawString !== 'string') return [];
  let saved;
  try { saved = JSON.parse(rawString); } catch { return []; }
  if (!object(saved) || !Array.isArray(saved.runs)) return [];
  const runs = [], seen = new Set();
  for (const run of saved.runs) {
    try {
      if (!validRun(run) || seen.has(run.id)) continue;
      runs.push(run);
      seen.add(run.id);
      if (runs.length === 100) break;
    } catch { /* A malformed record must not discard its valid neighbors. */ }
  }
  return runs;
}
