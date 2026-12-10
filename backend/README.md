# Three real solver backends — local powertrain workbench

These are **independent component experiments**, not a coupled engine, hybrid system, CFD, flyability, safety, or manufacturing validation. An animation and a matched software connector do not prove a real mechanical connection. Do not build or operate hot, rotating, pressurized or high-voltage hardware from these results.

## Installed and actually executed

| Upstream repository | Installed release | Used here |
| --- | --- | --- |
| [Cantera/cantera](https://github.com/Cantera/cantera) | 3.2.0 | Constant-pressure adiabatic chemical equilibrium for methane/hydrogen and air |
| [CoolProp/CoolProp](https://github.com/CoolProp/CoolProp) | 8.0.0 | Liquid-water properties and steady coolant heat pickup |
| [pybamm-team/PyBaMM](https://github.com/pybamm-team/PyBaMM) | 26.10.0.0 | Transient, isothermal single-particle lithium-ion cell discharge |

Installed release distributions from PyPI using binary wheels, **not cloned source checkouts**. The upstream repository links identify the real open-source engines being called. Nothing is a mock numerical backend. The solver sources and native binaries are in `backend/.venv`; the original CFD environment was not changed. Python 3.12.14, macOS arm64; environment size 565 MB when installed. `requirements.txt` pins the three direct dependencies; `requirements-lock.txt` records all resolved versions. PyBaMM telemetry is disabled by environment variable **before import**.

Installed metadata identifies Cantera and PyBaMM as BSD-3-Clause and CoolProp as MIT; upstream notices remain with the packages. Transitive dependencies have their own licenses. Local installation is not an audit of redistribution obligations.

## Run

From the workbench folder:

```sh
backend/.venv/bin/python backend/server.py
```

Open **http://127.0.0.1:8768**. The server binds only loopback and serves the workbench static files plus `/api/*`. No accounts, cloud jobs or uploads. The solver's first cold import can take longer than subsequent runs.

To recreate the isolated environment with a compatible Python 3.12:

```sh
python3.12 -m venv backend/.venv
backend/.venv/bin/python -m pip install --only-binary=:all: -r backend/requirements-lock.txt
```

To test, from `backend/`:

```sh
.venv/bin/python -m unittest -v test_solvers.py
.venv/bin/python -m pip check
```

The integration tests call **all three real installed libraries**, including through the HTTP handler and an isolated subprocess. No mock replaces numerical work. The HTTP test server uses a temporary loopback port and shuts itself down.

## API

`GET /api/health` returns installed-library availability and versions, repository links, the one-job busy state and an explicit independent-experiment scope. This package-availability check is not a rerun of the numerical test suite.

`POST /api/solve`, `Content-Type: application/json`:

```json
{"solver":"combustion","inputs":{"fuel":"CH4","temperatureK":300,"pressureBar":1,"phi":0.6}}
```

Success:

```json
{"ok":true,"solver":"combustion","version":"3.2.0","inputs":{},"result":{},"warnings":[],"elapsedMs":123}
```

The actual response includes normalized inputs, physical outputs and limitation warnings. Input units are explicit in each field name. All pressures are **absolute**, not gauge. Repeated runs are independent, starting from their supplied initial conditions.

Failure is `{ "ok": false, "code": "...", "error": "..." }`, never a fabricated result. Status codes: 400 input, 403 origin/host, 409 already busy, 413 body limit, 415 content type, 422 physical/model failure, 503 missing package, 504 60-second timeout. Unknown fields and numeric strings/booleans/nonfinite numbers are rejected. One heavy job at a time; JSON maximum 16 KiB; no arbitrary code/file execution endpoint. Worker failure remains failure. The child is terminated on timeout.

### Combustion inputs and outputs

Defaults and accepted exploration bounds:

| Field | Default | Range |
| --- | --- | --- |
| `fuel` | `CH4` | `CH4` or `H2` |
| `temperatureK` | 300 K | 250–1200 K |
| `pressureBar` | 1 bar absolute | 0.5–60 bar |
| `phi` | 0.6 | 0.15–2.5 |

Outputs: `flameK`, `cpJkgK`, `densityKgM3`, `enthalpyResidualJkg`, `elementMassFractionResidual`, `topSpecies` as `{name,moleFraction}` entries, `mechanism`.

**Model card:** Target is equilibrium gas temperature/composition at one operating point. User-supplied inputs are scenarios, not measured engine data. Cantera equilibrates `gri30.yaml` holding specific enthalpy and pressure fixed. Equivalence ratio is actual fuel/oxidizer ratio divided by the stoichiometric ratio. Oxidizer is dry O2:N2 = 1:3.76 by mole. Element mass fractions and specific enthalpy must be conserved. Equilibrium assumes unlimited chemical adjustment, uniform mixing, no heat loss and no pressure loss. That can differ substantially from a real combustor; it is not a finite-rate flame-stability or emissions calculation. The allowed range is a software exploration bound, not a hardware certification envelope.

**Equations:** `h(products, T_equilibrium, p) = h(reactants, T_in, p)` with elemental conservation and equilibrium composition. This gives no mass flow or output horsepower by itself. Flow-path geometry, mixing, combustion efficiency, cooling, compressor/turbine maps and nozzle expansion are missing.

Methane is not a gasoline surrogate here. The selected mechanism contains gaseous species only, so rich-mixture output does not include a soot/solid-carbon phase.

**Numerical check:** Standard CH4-air near 300 K and 1 bar at phi 1 must be within the broad independent 2150–2300 K sanity range, lean phi 0.6 must be cooler, absolute enthalpy residual below 0.1 J/kg and elemental residual below 1e-9. These verify implementation consistency, not an actual engine.

Official basis: [Cantera HP equilibrium tutorial](https://cantera.org/3.1/userguide/python-tutorial.html), [equivalence-ratio example](https://www.cantera.org/dev/examples/python/thermo/equivalenceRatio.html). The installed 3.2.0 API and actual execution were checked; latest development documentation is not a claim that a development build was installed.

### Cooling inputs and outputs

| Field | Default | Range |
| --- | --- | --- |
| `inletC` | 30 °C | 1–180 °C |
| `outletC` | 60 °C | 1–180 °C, greater than inlet |
| `pressureBar` | 2 bar absolute | 1–20 bar |
| `massFlowKgS` | 0.5 kg/s | 0.01–20 kg/s |

Outputs: `heatKW`, `densityKgM3`, `cpJkgK`, `viscosityPaS`, `enthalpyInJkg`, `enthalpyOutJkg`, `saturationC`, `propertyTemperatureC`, `phase`.

**Model card:** Target is heat picked up by water between specified temperatures. This is a steady constant-pressure stream, pure water only. Q = mass flow × (h_out − h_in); W = kg/s × J/kg. Enthalpies come from CoolProp's water equation of state, not fixed heat capacity. Density, heat capacity and viscosity are evaluated at the mean temperature. Both endpoints must be identified as liquid and the outlet must remain at least 1 K below saturation. No forced-liquid phase bypass is used.

**Baseline and limitations:** `0.5 × 4180 × (60−30) / 1000 = 62.7 kW` is an independent approximate hand check. Exact enthalpy difference gives 62.709529 kW for the default case. Doubling the mass flow doubles heat pickup. This is **not** a radiator's ability to reject that heat: radiator conductance, air flow, pump curve, pipe losses, glycol content and transient storage are absent. A requested boiling state is rejected, not disguised as a liquid result.

Official basis: [CoolProp high-level property and phase API](https://coolprop.org/coolprop/HighLevelAPI.html).

### Battery inputs and outputs

| Field | Default | Range |
| --- | --- | --- |
| `cRate` | 1 C | 0.1–3 C |
| `durationS` | 600 s | 1–3600 s |
| `initialSoc` | 0.9 | 0.05–1 |
| `temperatureC` | 25 °C | 10–45 °C |

Outputs: `timeS`, `voltageV`, `dischargeAh` equal-length arrays; `energyWh`, `termination`, `actualDurationS`, `finalVoltageV`, `nominalCapacityAh`, `currentA`, `chargeResidualAh`, `parameterSet`, `model`.

**Model card:** Target is the time-varying voltage of **one Chen2020 reference cell**, not a pack. Nominal reference capacity is 5 Ah; positive current means discharge. PyBaMM's SPM integrates radial lithium diffusion within representative electrode particles, using the parameter set's voltage and kinetic relationships. Constant current I = C-rate × nominal capacity. Temperature is prescribed, with no self-heating. IDAKLU integrates at relative tolerance 1e-7 and absolute tolerance 1e-8. Output is sampled at 121 times only within the actually solved domain. A voltage cutoff event stops the run before the requested duration; no extension of the voltage curve is invented.

**Independent invariants:** Discharged charge Ah = I × elapsed seconds / 3600. Electrical energy Wh = integral(V I dt) / 3600; the test compares PyBaMM's integrated energy with trapezoidal integration of the returned curve. Increasing rate changes voltage and cutoff behavior; the response reports the actual event rather than assuming every experiment completes its requested duration.

**Missing physics and uncertainty:** Electrolyte concentration gradients, cell aging, pack connections and imbalance, BMS, electrical interconnect losses and thermal runaway are absent. SPM becomes less adequate at high rates; a finer SPMe/DFN study and real-cell measurements are required. Parameter temperature dependence does not demonstrate empirical calibration across the chosen temperature range. This is a numerical model, not evidence that the user's intended battery works.

Official basis: [SPM equations and examples](https://docs.pybamm.org/en/v26.4.2/source/examples/notebooks/models/SPM.html), [parameter sets](https://docs.pybamm.org/en/v26.4.2/source/api/parameters/parameter_sets.html). The installed newer API was inspected and actually executed.

## Verified results, 2026-10-13

- 19 tests passed, including actual HTTP runs of all three libraries, event-cutoff handling, conservation, invalid inputs, boiling rejection, busy handling, cross-origin/Host rejection and private-path blocking.
- `pip check`: no broken requirements.
- Default combustion: **1665.94335 K**, enthalpy residual **−7.86e-7 J/kg**.
- Default water: **62.70953 kW**, mean-temperature cp **4179.91 J/(kg K)**.
- Default cell: **3.80414 V** at 600 s, **0.833333 Ah** discharged and **3.23662 Wh** delivered.
- These are actual software/numerical checks, **not experimental hardware validation or coupled vehicle CFD**.

De-slop review retained only the input boundary, explicit three-model dispatch, isolated job timeout and one-job guard. No generic plugin framework, fake backup solver, database or cloud infrastructure was added.
