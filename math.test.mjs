import test from 'node:test';
import assert from 'node:assert/strict';
import { GAS, jetCycle, shaftPower, gearPair, powerBudget, regenEnergy } from './math.mjs';

const close = (actual, expected, tolerance = 1e-8) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${actual} != ${expected} (tolerance ${tolerance})`,
);

test('jet default closes energy, spool work, and nozzle mass flow independently', () => {
  const j = jetCycle();
  assert.equal(j.valid, true);
  close(j.turbineKW * .98, j.compressorKW);
  close(j.energyResidualKW, 0);
  close(j.heatInputKW, j.jetPowerKW + j.exhaustThermalKW + j.combustorLossKW + j.mechanicalLossKW);
  const e = j.stations.at(-1);
  close(e.Pa / (GAS.R * e.TK) * j.exitAreaM2 * j.exitVelocityMS, 8 + j.fuelKgS);
  close(j.thrustN, (8 + j.fuelKgS) * j.exitVelocityMS + j.pressureThrustN);
  assert.ok(j.warnings.length > 0);
});

test('hand-checkable fuel and turbine balance fixture (not a real fuel specification)', () => {
  const j = jetCycle({ massFlowKgS: 48, ambientK: 300, ambientPa: 100000,
    pressureRatio: 2 ** 3.5, turbineInletK: 1200, fuelLHV: GAS.cp * 30000,
    compressorEta: 1, turbineEta: 1, nozzleEta: 1, combustorEta: 1,
    pressureRecovery: 1, mechanicalEta: 1 });
  assert.equal(j.valid, true);
  close(j.stations[2].TK, 600);
  close(j.fuelKgS, 1);
  close(j.compressorKW, 14464.8);
  close(j.turbineKW, 14464.8);
  close(j.stations[4].TK, 1200 - 48 * 300 / 49);
  close(j.energyResidualKW, 0);
});

test('choked nozzle uses sonic exit and includes positive pressure thrust', () => {
  for (const nozzleEta of [.7, .95, 1]) {
    const j = jetCycle({ nozzleEta, turbineInletK: 1500 });
    assert.equal(j.valid, true);
    assert.equal(j.nozzleChoked, true);
    close(j.exitMach, 1);
    assert.ok(j.pressureThrustN > 0);
    assert.ok(j.stations.at(-1).Pa > 101325);
  }
});

test('unchoked nozzle expands to ambient and does not add pressure thrust', () => {
  const j = jetCycle({ pressureRatio: 1.5 });
  assert.equal(j.valid, true);
  assert.equal(j.nozzleChoked, false);
  assert.ok(j.exitMach > 0 && j.exitMach < 1);
  close(j.stations.at(-1).Pa, 101325);
  close(j.pressureThrustN, 0);
});

test('mass-flow scaling changes forces and sized area, not thermodynamic state', () => {
  const baseline = jetCycle();
  const twice = jetCycle({ massFlowKgS: 16 });
  for (const key of ['thrustN', 'fuelKgS', 'compressorKW', 'turbineKW', 'heatInputKW', 'exitAreaM2']) close(twice[key], 2 * baseline[key]);
  close(twice.exitVelocityMS, baseline.exitVelocityMS);
  assert.deepEqual(twice.stations, baseline.stations);
});

test('flight inlet ram temperature and momentum are included', () => {
  const j = jetCycle({ flightSpeedMS: 120 });
  assert.equal(j.valid, true);
  close(j.stations[1].TK, 288.15 + 120 ** 2 / (2 * GAS.cp));
  close(j.thrustN, (8 + j.fuelKgS) * j.exitVelocityMS - 8 * 120 + j.pressureThrustN);
  close(j.energyResidualKW, 0);
});

test('infeasible heating, spool work and nozzle pressure give no fabricated outputs', () => {
  for (const input of [{ turbineInletK: 500 }, { fuelLHV: 1000 }, { turbineEta: .05 },
    { mechanicalEta: .05 }, { pressureRatio: 1 }, { pressureRecovery: .01 }]) {
    const j = jetCycle(input);
    assert.equal(j.valid, false, JSON.stringify(input));
    assert.ok(j.errors.length);
    assert.equal(j.thrustN, null);
    assert.equal(j.energyResidualKW, null);
    assert.deepEqual(j.stations, []);
  }
});

test('invalid jet inputs are rejected rather than clamped', () => {
  for (const input of [{ massFlowKgS: 0 }, { pressureRatio: .9 }, { ambientK: -1 },
    { compressorEta: 0 }, { turbineEta: 1.1 }, { nozzleEta: NaN },
    { flightSpeedMS: Infinity }, { ambientPa: '101325' }, { fuelLHV: -1 }]) {
    assert.equal(jetCycle(input).valid, false, JSON.stringify(input));
  }
});

test('jet scenario grid conserves energy across nozzle regimes', () => {
  let validCount = 0;
  let invalidCount = 0;
  for (const pressureRatio of [1.2, 2, 4, 8, 16, 30]) {
    for (const turbineInletK of [800, 1100, 1400]) {
      for (const flightSpeedMS of [0, 100, 250]) {
        const j = jetCycle({ pressureRatio, turbineInletK, flightSpeedMS });
        if (!j.valid) { invalidCount++; continue; }
        validCount++;
        close(j.energyResidualKW, 0);
        assert.ok(j.exitMach <= 1 + 1e-12);
        assert.ok(j.exitAreaM2 > 0 && Number.isFinite(j.thrustN));
      }
    }
  }
  assert.ok(validCount > 20 && invalidCount > 0);
});

test('shaft power unit conversion has a hand-checkable 1000 rpm example', () => {
  const p = shaftPower({ torqueNm: 300, rpm: 1000 });
  close(p.kW, 10 * Math.PI);
  close(p.hp * .7456998715822702, p.kW);
  close(shaftPower({ torqueNm: 300, rpm: 0 }).kW, 0);
  assert.equal(shaftPower({ torqueNm: -1, rpm: 1000 }).valid, false);
  assert.equal(shaftPower().valid, false);
});

test('gear reduction multiplies torque, divides rpm, and loses power', () => {
  const g = gearPair({ inputRpm: 6000, inputTorqueNm: 100, ratio: 3, efficiency: .9 });
  close(g.outputRpm, 2000);
  close(g.outputTorqueNm, 270);
  close(g.outputKW, 18 * Math.PI);
  close(g.outputKW + g.lossKW, 20 * Math.PI);
  close(shaftPower({ torqueNm: g.outputTorqueNm, rpm: g.outputRpm }).kW, g.outputKW);
  assert.equal(gearPair({ inputRpm: 1000, inputTorqueNm: 10, ratio: 0 }).valid, false);
});

test('series fuel path is never added again as direct engine output', () => {
  const p = powerBudget({ architecture: 'series', fuelKW: 1000, batteryKW: 100 });
  close(p.wheelKW, (1000 * .35 * .94 + 100) * .97 * .93 * .96);
  close(p.details.mechanicalKW, p.details.motorKW);
  close(p.energyResidualKW, 0);
});

test('parallel paths combine shaft output, not raw chemical or DC input', () => {
  const p = powerBudget({ architecture: 'parallel', fuelKW: 1000, batteryKW: 100 });
  close(p.wheelKW, (1000 * .35 + 100 * .97 * .93) * .96);
  close(p.wheelKW, 422.6016);
  close(p.inputKW, 1100);
  close(p.energyResidualKW, 0);
});

test('all six architecture budgets conserve energy at zero and nonzero inputs', () => {
  for (const architecture of ['ice', 'series', 'parallel', 'electric', 'fuelcell', 'h2ice']) {
    for (const level of [0, 1, 1000]) {
      const p = powerBudget({ architecture,
        fuelKW: architecture === 'electric' ? 0 : level,
        batteryKW: ['ice', 'h2ice'].includes(architecture) ? 0 : level / 10 });
      assert.equal(p.valid, true);
      close(p.energyResidualKW, 0);
      close(p.wheelKW + p.lossKW, p.inputKW);
      assert.ok(p.wheelKW >= 0 && p.wheelKW <= p.inputKW);
    }
  }
});

test('100% efficiencies do not create energy; 0% efficiency does not create NaNs', () => {
  const perfect = powerBudget({ fuelKW: 1000, batteryKW: 100, engineEta: 1,
    generatorEta: 1, inverterEta: 1, motorEta: 1, gearEta: 1 });
  close(perfect.wheelKW, 1100);
  close(perfect.lossKW, 0);
  const stalled = powerBudget({ engineEta: 0, batteryKW: 0 });
  close(stalled.wheelKW, 0);
  close(stalled.lossKW, 1000);
});

test('contradictory architectures and efficiency errors are explicit', () => {
  for (const input of [{ architecture: 'electric', fuelKW: 1 },
    { architecture: 'ice', batteryKW: 1 }, { architecture: 'h2ice', batteryKW: 1 },
    { architecture: 'magic' }, { batteryKW: -10 }, { engineEta: 1.2 }, { motorEta: NaN }]) {
    const p = powerBudget(input);
    assert.equal(p.valid, false);
    assert.equal(p.wheelKW, null);
  }
});

test('regen kinetic-energy hand check and capacity headroom cap', () => {
  const r = regenEnergy({ massKg: 2000, speedMS: 30, efficiency: .8, capacityKWh: 1 });
  close(r.kineticKWh, .25);
  close(r.storedKWh, .2);
  close(r.lossKWh, .05);
  assert.equal(r.capped, false);
  const capped = regenEnergy({ massKg: 2000, speedMS: 30, efficiency: .8, capacityKWh: .1 });
  close(capped.storedKWh, .1);
  close(capped.lossKWh + capped.storedKWh, capped.kineticKWh);
  assert.equal(capped.capped, true);
});

test('regen stationary, full battery, impossible efficiency and absent headroom', () => {
  close(regenEnergy({ massKg: 1500, speedMS: 0, capacityKWh: 1 }).storedKWh, 0);
  close(regenEnergy({ massKg: 1500, speedMS: 20, capacityKWh: 0 }).storedKWh, 0);
  assert.equal(regenEnergy({ massKg: 1500, speedMS: 20, efficiency: 1.1, capacityKWh: 1 }).valid, false);
  assert.equal(regenEnergy({ massKg: 1500, speedMS: 20 }).valid, false);
});
