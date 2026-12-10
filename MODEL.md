# Powertrain Workbench — what the numbers mean

This workbench estimates an **illustrative steady operating point**: thrust in newtons, power in kilowatts, gas temperatures in kelvin, and recoverable energy in kWh. It helps you learn how components exchange energy. It does not tell you that a real engine, fan, car, or aircraft is buildable or safe.

Changing a component in a model is not equivalent to physically compatible hardware. Port and latch rules are a separate interface check, not a proof of flange fit, shaft strength, pressure containment, thermal compatibility, or flightworthiness. The assembly display uses illustrative geometry. It does not simulate rotor motion or fluid flow.

## Model card

| Field | Meaning |
| --- | --- |
| Target | One steady turbojet operating point; instantaneous driveline power; energy from one stop to rest. No prediction of runtime or range. |
| Inputs | User-assumed mass flow, pressure ratio, gas temperature, ambient conditions, component efficiencies, torque, rpm, fuel power, battery power, vehicle mass and battery headroom. No input is measured hardware data. |
| Assumptions | Ideal gas with constant properties; steady one-dimensional station averages; one compressor/turbine spool; convergent nozzle; constant driveline efficiencies. These omit important losses and limits; error direction is not guaranteed. |
| Constraints | Explicit numeric domains, positive absolute temperatures/pressures, no efficiency above 100%, valid turbine work balance, nozzle pressure above ambient, no energy counted twice. |
| Uncertainty | Component maps, geometry, heat transfer, operating speed, realistic gas properties, chemistry, accessory loads, durability, battery power limits and state of charge are missing. |
| Validation | Algebraic hand checks, dimensional checks, conservation assertions, infeasible cases and deterministic scenario sweeps. Not calibrated against an engine test stand. |

## How the jet works

1. The intake brings air in. In forward motion an ideal inlet converts some incoming motion into pressure and temperature.
2. The compressor needs shaft power to raise air pressure; it also heats the air. Compression is not free cooling.
3. Fuel combustion adds energy. The hot gas then contains both the incoming air mass and added fuel mass.
4. The turbine takes energy from that gas to drive the compressor through a shaft. In this particular model **all turbine shaft output is already committed to the compressor and mechanical losses**.
5. The nozzle converts some remaining gas enthalpy into exhaust velocity. Momentum change and any remaining exit pressure produce net thrust. The remaining heat is not all converted into useful propulsion.

This component sequence follows the [NASA turbojet explanation](https://www.grc.nasa.gov/www/k-12/airplane/turbth.html). The sandbox does **not** add bypass-fan thrust, accessory shaft output or an afterburner to this single-core cycle.

## Assumed values, not engine specifications

The initial jet example uses 8 kg/s incoming air, compressor pressure ratio 8, combustor outlet 1,250 K, ambient 288.15 K and 101,325 Pa, and zero flight speed. Constant gas properties are gamma = 1.4, R = 287 J/(kg K), and cp = gamma R/(gamma−1) = 1004.5 J/(kg K). Air and combustion products use the same approximate properties; fuel sensible enthalpy is neglected.

Chosen efficiencies: compressor 0.82, turbine 0.86, nozzle kinetic efficiency 0.95, burner heat-release efficiency 0.98, mechanical transmission 0.98. `pressureRecovery = 0.95` specifically means **combustor total-pressure retention**; inlet recovery is ideal. Fuel lower heating value is an illustrative 43 MJ/kg. None of these values are a supplier guarantee.

The driveline example assumes engine efficiency 0.35, generator 0.94, inverter 0.97, motor 0.93, gears 0.96, fuel cell system 0.55. They are independent adjustable assumptions, not measured averages or a promise of peak efficiency. A fuel cell's efficiency is net system efficiency here, so its air compressor and balance-of-plant power should be included in a replacement value.

## Equations in `math.mjs`

All temperatures in the compressor, burner and turbine equations are **total/stagnation temperatures**. Ambient and nozzle-exit stations are **static**. Pressure follows the same convention. K = °C + 273.15. A temperature is not a heat-flow rate, and kW is not kWh.

Let m be incoming air kg/s, f fuel/air mass ratio, cp heat capacity, gamma heat-capacity ratio, a = (gamma−1)/gamma, and eta the named efficiency. Subscripts 2, 3, 4, 5 denote inlet, compressor outlet, combustor outlet and turbine outlet. Subscript 0 is ambient; e is nozzle exit.

### Intake and compressor

```
T2 = T0 + V0²/(2 cp)
P2 = P0 (T2/T0)^(1/a)
T3 = T2 [1 + (PR^a − 1)/eta_compressor]
P3 = P2 PR
W_compressor = m cp (T3 − T2)
```

Power is in watts before dividing by 1,000. The ideal inlet omits shock, filter and duct losses. The compressor relation uses the [NASA compressor work and pressure-ratio equations](https://www.grc.nasa.gov/www/k-12/airplane/compth.html). Raising pressure costs shaft work; a less efficient compressor needs more work for the same pressure rise.

### Combustor and spool balance

```
f = cp (T4 − T3) / (eta_burner LHV − cp T4)
fuelFlow = m f
P4 = P3 pressureRecovery
W_turbine = W_compressor / eta_mechanical
T5 = T4 − W_turbine / [m (1+f) cp]
T5_isentropic = T4 − (T4 − T5)/eta_turbine
P5 = P4 (T5_isentropic/T4)^(1/a)
```

The fuel relation rearranges the [NASA burner energy balance](https://www.grc.nasa.gov/www/k-12/airplane/burnth.html), including fuel mass. The turbine extraction follows steady enthalpy/work balance and an isentropic efficiency definition; the ideal cycle is explained in [NASA's Brayton-cycle guide](https://www.grc.nasa.gov/www/k-12/BGP/brayton.html). The code rejects insufficient heating, impossible temperature drops and insufficient nozzle pressure; it does not invent a successful operating point.

### Nozzle, choking and thrust

For an assumed exit static pressure Pe, the kinetic-efficiency relation is:

```
Ve² = 2 cp T5 eta_nozzle [1 − (Pe/P5)^a]
Te = T5 − Ve²/(2 cp)
```

The velocity relation follows [NASA nozzle performance](https://www.grc.nasa.gov/www/k-12/airplane/nozzleh.html). The second line enforces adiabatic total-energy conservation for the actual exit state. This model derives its sonic pressure threshold by setting `Ve² = gamma R Te` using those same equations:

```
r_critical = [1 − (gamma−1)/(eta_nozzle (gamma+1))]^(1/a)
Pe = max(P0, P5 r_critical)
```

This is our **lumped-efficiency extension**, not a nozzle-design correlation. At eta = 1 it becomes the standard ideal sonic pressure ratio. If the bracket is nonpositive, the prescribed low-efficiency relation has no finite sonic threshold, and the code treats the expansion as unchoked. Such low efficiencies are warned about. A real convergent nozzle requires a loss model consistent with its geometry and tests.

```
exitDensity = Pe/(R Te)
exitArea = m (1+f)/(exitDensity Ve)
F = m (1+f) Ve − m V0 + (Pe−P0) exitArea
```

The [general momentum/pressure thrust equation](https://www.grc.nasa.gov/www/BGH/ramth.html) provides the final relation. Exit area is **sized from prescribed mass flow**, not used to predict it. The pressure term is retained for a choked, underexpanded exit. The model does not create a supersonic convergent-only exit.

### Jet energy audit

```
chemicalPower = fuelFlow LHV
netJetKineticPower = [m(1+f) Ve² − m V0²]/2
exhaustThermalPower = cp [m(1+f) Te − m T0]
burnerLoss = chemicalPower (1−eta_burner)
mechanicalLoss = W_turbine − W_compressor
residual = chemicalPower − netJetKineticPower − exhaustThermalPower
           − burnerLoss − mechanicalLoss
```

This is an accounting check under the stated neglected-fuel-enthalpy convention, not a validation of the hardware. Entropy-producing losses inside the compressor/nozzle remain in the gas state; they are not subtracted a second time. Pressure thrust is a force contribution, not an extra separately added energy source. The balance is based on [steady-flow total enthalpy conservation](https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/conservation-of-energy/).

`jetPowerKW` means net exhaust kinetic-energy flux, **not** shaft horsepower available to wheels. Propulsive power delivered to a vehicle moving at speed V is F×V; at rest that is zero even though static thrust can be nonzero. This distinction matters when comparing engines with fans.

### Shaft, gears and powertrain architectures

```
shaft kW = torque_Nm × rpm × 2 pi / 60000
mechanical hp = kW / 0.7456998715822702
gear output rpm = input rpm / ratio
gear output torque = input torque × ratio × eta_gear
```

`ratio > 1` is reduction. A gearbox can increase torque while reducing speed; it cannot increase power. This initial model uses nonnegative magnitudes, not reverse-gear sign conventions or torque transients.

Let Pf = fuel chemical power (LHV basis), Pb = battery DC-terminal discharge power, and E = eta_inverter×eta_motor:

| Architecture | Wheel power |
| --- | --- |
| ICE or hydrogen ICE | Pf × eta_engine × eta_gear |
| Series hybrid | (Pf × eta_engine × eta_generator + Pb) × E × eta_gear |
| Parallel hybrid | (Pf × eta_engine + Pb × E) × eta_gear |
| Battery electric | Pb × E × eta_gear |
| Hydrogen fuel cell | (Pf × eta_fuelcell + Pb) × E × eta_gear |

Parallel addition assumes an ideal combining mechanism and compatible shaft speeds. It is not a solved clutch/planetary system. Series power does not also get counted as direct engine output. The [DOE hybrid architecture explanation](https://afdc.energy.gov/vehicles/electric-basics-hev) distinguishes mechanical parallel drive from electric series drive. A hydrogen fuel cell converts chemical energy to electricity; it is distinct from burning hydrogen in an engine. See [DOE's fuel-cell vehicle explanation](https://afdc.energy.gov/vehicles/fuel-cell).

`batteryKW` is nonnegative discharge at the DC boundary; no battery internal losses, SOC decay or maximum current are solved. Electric mode rejects nonzero fuel power; pure ICE modes reject battery propulsion. Use `fuelKW: 0` explicitly when calling electric mode. Overall losses are the sum of the individual conversion losses, and `input − wheels − losses` must be approximately zero.

### Regeneration: an energy limit, not free energy

```
kinetic kWh = massKg × speedMS² / (2 × 3,600,000)
stored kWh = min(kinetic kWh × recoveryEfficiency, availableHeadroomKWh)
loss kWh = kinetic kWh − stored kWh
```

`capacityKWh` in the API means **remaining battery headroom**, not total battery capacity. One stop to rest is modeled. Rotating inertia, charge-power limits, deceleration time, tire grip, auxiliaries and brake blending are omitted. Capacity-rejected energy is part of the returned loss. Repeating the stop without updating headroom would be incorrect.

## Worked examples and sensitivity

With the initial assumptions the model calculates roughly **5.40 kN static thrust**, **0.133 kg/s fuel**, **2.29 MW compressor demand**, **2.34 MW turbine extraction**, and **1.31 MW net exhaust kinetic power**. Approximately 4.25 MW leaves as net sensible exhaust enthalpy, 0.114 MW is burner loss and 0.047 MW mechanical loss. Chemical input is 5.72 MW. These are illustrative steady-cycle results using the documented assumptions.

At fixed 8 kg/s mass flow and the other initial settings:

| Assumed combustor outlet | Calculated thrust | Calculated fuel flow |
| --- | --- | --- |
| 1,100 K | 4.48 kN | 0.103 kg/s |
| 1,250 K | 5.40 kN | 0.133 kg/s |
| 1,400 K | 6.18 kN | 0.163 kg/s |

More temperature is not a free design improvement: component cooling, chemistry, materials and life are absent. Doubling the prescribed mass flow doubles force, fuel flow and **sized nozzle area**; it does not prove the same fixed hardware can pass twice the flow.

Hand checks used by tests:

- 300 N m at 1,000 rpm = 10 pi kW ≈ 31.42 kW.
- 6,000 rpm, 100 N m, 3:1 reduction and 90% gear efficiency gives 2,000 rpm and 270 N m; output power is 90% of input.
- A parallel hybrid with 1,000 kW fuel input and 100 kW battery discharge, at the assumed efficiencies, gives `(350 + 90.21) × .96 = 422.6016 kW` at the wheels.
- A 2,000 kg vehicle at 30 m/s has 0.25 kWh translational kinetic energy. At 80% recovery it could store 0.20 kWh, or only 0.10 kWh if that is all the available headroom.
- A deliberately constructed algebra fixture uses 48 kg/s air, 300 K ambient, PR = 2^3.5, unit efficiencies, T4 = 1,200 K and LHV = cp×30,000. It gives exactly 600 K compressor outlet, 1 kg/s fuel and 14,464.8 kW spool power. This fixture's fuel value is chosen for hand arithmetic, not offered as a real fuel.

## Validation and next model boundary

Run `node --test aero-lab/powertrain-workbench/math.test.mjs` from the workspace root. The focused suite checks 18 cases, including a 54-point jet scenario sweep, mass continuity, energy/spool balance, sonic versus subsonic exit, invalid states, all six driveline paths, no double counting and regeneration headroom. They pass. The de-slop review retained the shared numeric-domain helper and explicit per-architecture flow because they protect behavior without introducing dependencies.

The selected method is a closed-form, constant-property baseline plus scenario checks. An off-design mapped engine model would need compressor/turbine maps, shaft-speed matching, fixed flow areas and measured losses; transient thermal/rotor simulation would additionally need inertias, heat capacities and control laws. Those stronger methods cannot honestly be filled in from a visual cutaway. The numeric ceilings in input checks are software-domain guards, not certified operating envelopes.

**Mathematically checked; software tests passed; not empirically validated.** This is not CFD, CAD interference checking, combustion design, a flight-performance guarantee, or a fabrication instruction.
