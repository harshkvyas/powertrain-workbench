# Powertrain Workbench

Swap engines, trace their connections, and compare what changes. The workbench models seven example architectures in a shared 3D and schematic editor. Each completed test saves its layout, inputs and outputs in the browser notebook.

[Try the live demo](https://harshkapilvyas-portfolio.vercel.app/engineering/powertrain-workbench/index.html)

## Try a component swap

1. Choose **Combustion**, select the **Inline-four engine**, and run **Test network and save**.
2. In **Selected module**, replace it with the **Rotary engine** or **Diesel engine** and run the test again.
3. Open **Run notebook** and check both runs to compare axle power and the engine efficiency used.

For a turbojet run, swap the default axial compressor for the high-ratio compressor. **Cycle analysis** shows how that changes the assumed pressure ratio, predicted thrust and compressor demand. In either architecture, an open or incompatible required connection blocks a test.

To start on the battery-electric example, open `?architecture=electric`. Replace the traction motor with **High-efficiency traction motor**, or the inverter with **Low-loss inverter**. The parts use the same teaching ports and different assumed efficiencies so you can compare outputs at the same battery power.

The component drawings and mount grid are illustrative. The results come from the selected inputs and the model's equations. See the [model notes](MODEL.md) for the equations, assumptions and examples.

## Run locally

Python 3.12 can serve the browser models without additional packages. The same server can run the optional numerical experiments when their dependencies are installed.

```sh
python3 backend/server.py
```

Open [http://127.0.0.1:8768](http://127.0.0.1:8768). Layout editing, the analytical calculations and the notebook also work on a static host. The 3D view uses WebGL and falls back to the schematic when WebGL is unavailable.

## Optional component solvers

Create an isolated Python environment to run Cantera methane or hydrogen combustion equilibrium, CoolProp liquid-water heat pickup, and PyBaMM reference-cell discharge.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
.venv/bin/python backend/server.py
```

**Component lab** runs these on the local Python server. Gear reduction and brake recovery run in the browser. These experiments have independent inputs and do not feed directly into the assembly model. See the [solver notes](backend/README.md) for input ranges and numerical checks.

## Verify

```sh
node --test *.test.mjs
.venv/bin/python -m unittest discover -s backend -p test_solvers.py
```

Three.js and OrbitControls are included under their [MIT license](vendor/three/LICENSE).
