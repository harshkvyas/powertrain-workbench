"""Bounded, independent component experiments. Not a coupled powertrain model."""

import importlib.metadata
import importlib.util
import json
import math
import os
import sys
import time

# Set before PyBaMM is imported. No telemetry or first-run consent prompt.
os.environ["PYBAMM_DISABLE_TELEMETRY"] = "true"
os.environ["OMP_NUM_THREADS"] = "1"

SOLVERS = {
    "combustion": ("cantera", "cantera", "https://github.com/Cantera/cantera"),
    "cooling": ("CoolProp", "CoolProp", "https://github.com/CoolProp/CoolProp"),
    "battery": ("pybamm", "pybamm", "https://github.com/pybamm-team/PyBaMM"),
}


class InputError(ValueError):
    pass


class ModelError(ValueError):
    pass


def availability():
    result = {}
    for name, (distribution, module, repository) in SOLVERS.items():
        try:
            version = importlib.metadata.version(distribution)
            available = importlib.util.find_spec(module) is not None
        except importlib.metadata.PackageNotFoundError:
            version, available = None, False
        result[name] = {
            "available": available,
            "version": version,
            "repository": repository,
        }
    return result


def number(inputs, key, default, low, high):
    value = inputs.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise InputError(f"{key} must be a JSON number, not text or a boolean.")
    if not math.isfinite(value) or not low <= value <= high:
        raise InputError(f"{key} must be finite and between {low} and {high}.")
    return float(value)


def normalize(request):
    if not isinstance(request, dict) or set(request) - {"solver", "inputs"}:
        raise InputError("Expected an object with solver and inputs only.")
    name = request.get("solver")
    if not isinstance(name, str) or name not in SOLVERS:
        raise InputError("solver must be combustion, cooling, or battery.")
    raw = request.get("inputs", {})
    if not isinstance(raw, dict):
        raise InputError("inputs must be an object.")
    if name == "combustion":
        fuel = raw.get("fuel", "CH4")
        if fuel not in ("CH4", "H2"):
            raise InputError("fuel must be CH4 or H2.")
        values = {
            "fuel": fuel,
            "temperatureK": number(raw, "temperatureK", 300, 250, 1200),
            "pressureBar": number(raw, "pressureBar", 1, 0.5, 60),
            "phi": number(raw, "phi", 0.6, 0.15, 2.5),
        }
    elif name == "cooling":
        values = {
            "inletC": number(raw, "inletC", 30, 1, 180),
            "outletC": number(raw, "outletC", 60, 1, 180),
            "pressureBar": number(raw, "pressureBar", 2, 1, 20),
            "massFlowKgS": number(raw, "massFlowKgS", 0.5, 0.01, 20),
        }
        if values["outletC"] <= values["inletC"]:
            raise InputError(
                "outletC must exceed inletC for this coolant heat-pickup experiment."
            )
    else:
        values = {
            "cRate": number(raw, "cRate", 1, 0.1, 3),
            "durationS": number(raw, "durationS", 600, 1, 3600),
            "initialSoc": number(raw, "initialSoc", 0.9, 0.05, 1),
            "temperatureC": number(raw, "temperatureC", 25, 10, 45),
        }
    extra = set(raw) - set(values)
    if extra:
        raise InputError("Unknown inputs: " + ", ".join(sorted(extra)))
    return name, values


def combustion(inputs):
    import cantera as ct

    gas = ct.Solution("gri30.yaml")
    gas.TP = inputs["temperatureK"], inputs["pressureBar"] * 100_000
    gas.set_equivalence_ratio(inputs["phi"], inputs["fuel"], "O2:1,N2:3.76")
    initial_enthalpy = gas.enthalpy_mass
    elements = {name: gas.elemental_mass_fraction(name) for name in gas.element_names}
    gas.equilibrate("HP", rtol=1e-10, max_steps=5000)
    residual = gas.enthalpy_mass - initial_enthalpy
    element_residual = max(
        abs(gas.elemental_mass_fraction(name) - value)
        for name, value in elements.items()
    )
    if abs(residual) > 1 or element_residual > 1e-8:
        raise ModelError(
            "Equilibrium failed the enthalpy or elemental conservation check."
        )
    species = sorted(
        zip(gas.species_names, gas.X), key=lambda entry: entry[1], reverse=True
    )
    return {
        "flameK": float(gas.T),
        "cpJkgK": float(gas.cp_mass),
        "densityKgM3": float(gas.density),
        "enthalpyResidualJkg": float(residual),
        "elementMassFractionResidual": float(element_residual),
        "topSpecies": [
            {"name": name, "moleFraction": float(fraction)}
            for name, fraction in species[:8]
        ],
        "mechanism": "gri30.yaml",
    }, [
        "Adiabatic constant-pressure chemical equilibrium, not an actual combustor temperature, flame speed, emissions, horsepower, or thrust prediction.",
        "GRI-Mech 3.0 gas-species thermodynamics; dry air O2:N2 = 1:3.76. Methane is not gasoline. No soot/solid phase, wall cooling, residence time, mixing, pressure losses, or geometry.",
        "Hot gas alone does not determine useful shaft power; turbine/compressor/nozzle models and a mass-flow balance are separate.",
    ]


def cooling(inputs):
    from CoolProp.CoolProp import PhaseSI, PropsSI

    pressure = inputs["pressureBar"] * 100_000
    inlet = inputs["inletC"] + 273.15
    outlet = inputs["outletC"] + 273.15
    saturation = PropsSI("T", "P", pressure, "Q", 0, "Water")
    if outlet >= saturation - 1:
        raise ModelError(
            f"Liquid-only test: outlet must be at least 1 K below saturation ({saturation - 273.15:.2f} °C at this pressure)."
        )
    for temperature in (inlet, outlet):
        if PhaseSI("T", temperature, "P", pressure, "Water") != "liquid":
            raise ModelError(
                "Both coolant states must be liquid water; no forced phase or boiling fallback."
            )
    enthalpy_in = PropsSI("Hmass", "T", inlet, "P", pressure, "Water")
    enthalpy_out = PropsSI("Hmass", "T", outlet, "P", pressure, "Water")
    midpoint = (inlet + outlet) / 2
    return {
        "heatKW": inputs["massFlowKgS"] * (enthalpy_out - enthalpy_in) / 1000,
        "densityKgM3": PropsSI("Dmass", "T", midpoint, "P", pressure, "Water"),
        "cpJkgK": PropsSI("Cpmass", "T", midpoint, "P", pressure, "Water"),
        "viscosityPaS": PropsSI("VISCOSITY", "T", midpoint, "P", pressure, "Water"),
        "enthalpyInJkg": enthalpy_in,
        "enthalpyOutJkg": enthalpy_out,
        "saturationC": saturation - 273.15,
        "propertyTemperatureC": midpoint - 273.15,
        "phase": "liquid",
    }, [
        "Coolant heat pickup Q = mass flow × (outlet enthalpy − inlet enthalpy). This is not a radiator heat-rejection or engine-temperature prediction.",
        "Pure liquid water at constant absolute pressure; no glycol, pump curve, pressure-drop network, boiling, radiator airflow, or coupled thermal transient.",
        "Density, heat capacity and viscosity are reported at the mean coolant temperature.",
    ]


def battery(inputs):
    import numpy as np
    import pybamm

    pybamm.set_logging_level("ERROR")
    model = pybamm.lithium_ion.SPM(options={"calculate discharge energy": "true"})
    parameters = pybamm.ParameterValues("Chen2020")
    capacity = float(parameters["Nominal cell capacity [A.h]"])
    current = capacity * inputs["cRate"]
    parameters.update(
        {
            "Current function [A]": current,
            "Ambient temperature [K]": inputs["temperatureC"] + 273.15,
            "Initial temperature [K]": inputs["temperatureC"] + 273.15,
        }
    )
    solver = pybamm.IDAKLUSolver(rtol=1e-7, atol=1e-8)
    simulation = pybamm.Simulation(model, parameter_values=parameters, solver=solver)
    solution = simulation.solve(
        [0, inputs["durationS"]], initial_soc=inputs["initialSoc"]
    )
    actual_end = float(solution.t[-1])
    # Sample only the solved domain, including an early voltage cutoff exactly.
    times = np.linspace(0, actual_end, 121)
    voltage = np.asarray(solution["Voltage [V]"](times)).reshape(-1)
    charge = np.asarray(solution["Discharge capacity [A.h]"](times)).reshape(-1)
    energy = float(solution["Discharge energy [W.h]"](actual_end))
    if (
        not np.all(np.isfinite(voltage))
        or not np.all(np.isfinite(charge))
        or not math.isfinite(energy)
    ):
        raise ModelError("Battery integration returned non-finite states.")
    coulomb_residual = float(charge[-1] - current * actual_end / 3600)
    if abs(coulomb_residual) > 1e-5:
        raise ModelError(
            "Battery integration failed the constant-current charge balance."
        )
    warnings = [
        "Single Chen2020 reference cell, SPM with isothermal constant-current discharge; not your battery pack or an automotive drive-cycle validation.",
        "SPM neglects electrolyte concentration gradients; high-rate predictions need SPMe/DFN and measured-cell validation. No degradation, self-heating, BMS, cell imbalance, or thermal-runaway model.",
        "Temperature changes use the parameter set's available temperature dependence; this is not evidence of calibrated performance across the full temperature range.",
    ]
    if actual_end < inputs["durationS"] - 1e-5:
        warnings.append(
            "Stopped before the requested duration at a model event: "
            + str(solution.termination)
        )
    return {
        "timeS": times.tolist(),
        "voltageV": voltage.tolist(),
        "dischargeAh": charge.tolist(),
        "energyWh": energy,
        "termination": str(solution.termination),
        "actualDurationS": actual_end,
        "finalVoltageV": float(voltage[-1]),
        "nominalCapacityAh": capacity,
        "currentA": current,
        "chargeResidualAh": coulomb_residual,
        "parameterSet": "Chen2020",
        "model": "SPM, isothermal",
    }, warnings


def solve(request):
    started = time.perf_counter()
    name, inputs = normalize(request)
    info = availability()[name]
    if not info["available"]:
        raise ModuleNotFoundError(
            f"{name} dependency is not installed in this Python environment."
        )
    result, warnings = {
        "combustion": combustion,
        "cooling": cooling,
        "battery": battery,
    }[name](inputs)
    return {
        "ok": True,
        "solver": name,
        "version": info["version"],
        "inputs": inputs,
        "result": result,
        "warnings": warnings,
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
    }


if __name__ == "__main__":
    try:
        response = solve(json.load(sys.stdin))
    except InputError as error:
        response = {"ok": False, "code": "invalid_input", "error": str(error)}
    except ImportError as error:
        response = {"ok": False, "code": "unavailable", "error": str(error)}
    except Exception as error:
        # Preserve failure as failure. Never substitute a fabricated numerical result.
        response = {"ok": False, "code": "model_failure", "error": str(error)[:2000]}
    print(json.dumps(response, allow_nan=False))
