"""Real library integrations and physical/numerical invariants; no mocks."""

import json
import math
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import solvers
from server import JOB_LOCK, ThreadingHTTPServer, WorkbenchHandler


class SolverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.flame = solvers.solve({"solver": "combustion", "inputs": {"phi": 1}})
        cls.water = solvers.solve({"solver": "cooling", "inputs": {}})
        cls.cell = solvers.solve({"solver": "battery", "inputs": {}})

    def test_all_three_real_libraries_available(self):
        for status in solvers.availability().values():
            self.assertTrue(status["available"])
            self.assertTrue(status["version"])

    def test_methane_stoichiometric_equilibrium_and_conservation(self):
        result = self.flame["result"]
        # Independent engineering sanity range for ambient-pressure CH4-air.
        self.assertTrue(2150 < result["flameK"] < 2300)
        self.assertLess(abs(result["enthalpyResidualJkg"]), 0.1)
        self.assertLess(result["elementMassFractionResidual"], 1e-9)
        self.assertGreater(sum(s["moleFraction"] for s in result["topSpecies"]), 0.99)

    def test_lean_methane_is_cooler_than_stoichiometric(self):
        lean = solvers.solve({"solver": "combustion", "inputs": {"phi": 0.6}})
        self.assertLess(lean["result"]["flameK"], self.flame["result"]["flameK"])

    def test_hydrogen_equilibrium(self):
        hydrogen = solvers.solve(
            {"solver": "combustion", "inputs": {"fuel": "H2", "phi": 1}}
        )
        self.assertTrue(2200 < hydrogen["result"]["flameK"] < 2500)
        self.assertLess(abs(hydrogen["result"]["enthalpyResidualJkg"]), 0.1)

    def test_water_heat_pickup_matches_hand_baseline(self):
        # 0.5 kg/s × approx 4180 J/(kg K) × 30 K ≈ 62.7 kW.
        result = self.water["result"]
        self.assertAlmostEqual(result["heatKW"], 62.7, delta=0.5)
        self.assertTrue(4100 < result["cpJkgK"] < 4300)
        self.assertTrue(980 < result["densityKgM3"] < 1000)
        self.assertTrue(0.0004 < result["viscosityPaS"] < 0.001)

    def test_water_mass_flow_scales_heat_exactly(self):
        higher = solvers.solve({"solver": "cooling", "inputs": {"massFlowKgS": 1}})
        self.assertAlmostEqual(
            higher["result"]["heatKW"], 2 * self.water["result"]["heatKW"], places=9
        )

    def test_boiling_rejected_not_forced_to_liquid(self):
        with self.assertRaises(solvers.ModelError):
            solvers.solve(
                {
                    "solver": "cooling",
                    "inputs": {"inletC": 30, "outletC": 120, "pressureBar": 1},
                }
            )

    def test_battery_charge_balance_and_energy(self):
        result = self.cell["result"]
        self.assertEqual(result["parameterSet"], "Chen2020")
        self.assertEqual(result["nominalCapacityAh"], 5)
        self.assertAlmostEqual(result["actualDurationS"], 600)
        self.assertAlmostEqual(result["dischargeAh"][-1], 5 * 600 / 3600, places=6)
        self.assertLess(abs(result["chargeResidualAh"]), 1e-6)
        self.assertTrue(all(2.5 <= voltage <= 4.3 for voltage in result["voltageV"]))
        self.assertLess(result["voltageV"][-1], result["voltageV"][0])
        self.assertTrue(
            all(b > a for a, b in zip(result["timeS"], result["timeS"][1:]))
        )
        integral = sum(
            (b - a) * (va + vb) / 2 * result["currentA"] / 3600
            for a, b, va, vb in zip(
                result["timeS"],
                result["timeS"][1:],
                result["voltageV"],
                result["voltageV"][1:],
            )
        )
        self.assertAlmostEqual(result["energyWh"], integral, delta=0.003)

    def test_battery_event_stops_without_extrapolation(self):
        result = solvers.solve(
            {
                "solver": "battery",
                "inputs": {"initialSoc": 0.2, "cRate": 2, "durationS": 3600},
            }
        )["result"]
        self.assertLess(result["actualDurationS"], 3600)
        self.assertIn("event", result["termination"])
        self.assertAlmostEqual(result["timeS"][-1], result["actualDurationS"])
        self.assertTrue(all(math.isfinite(v) for v in result["voltageV"]))

    def test_battery_short_duration(self):
        result = solvers.solve({"solver": "battery", "inputs": {"durationS": 1}})[
            "result"
        ]
        self.assertAlmostEqual(result["dischargeAh"][-1], 5 / 3600, places=7)

    def test_strict_number_and_unknown_field_validation(self):
        bad = [
            {"solver": "battery", "inputs": {"cRate": True}},
            {"solver": "battery", "inputs": {"cRate": "1"}},
            {"solver": "battery", "inputs": {"durationS": 3601}},
            {"solver": "battery", "inputs": {"initialSoc": 0}},
            {"solver": "combustion", "inputs": {"phi": float("nan")}},
            {"solver": "combustion", "inputs": {"fuel": "gasoline"}},
            {"solver": "combustion", "inputs": {"pressure": 1}},
            {"solver": "cooling", "inputs": {"outletC": 20}},
            {"solver": "missing"},
            {"solver": []},
            {"solver": "battery", "inputs": []},
        ]
        for request in bad:
            with self.subTest(request=request), self.assertRaises(solvers.InputError):
                solvers.normalize(request)


class HTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), WorkbenchHandler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request(self, path, data=None, headers=None):
        request = Request(self.base + path, data=data, headers=headers or {})
        try:
            with urlopen(request, timeout=65) as response:
                return response.status, response.read()
        except HTTPError as error:
            return error.code, error.read()

    def test_health(self):
        status, body = self.request("/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(
            set(json.loads(body)["solvers"]), {"combustion", "cooling", "battery"}
        )

    def test_real_worker_http_for_all_repos(self):
        for solver in solvers.SOLVERS:
            with self.subTest(solver=solver):
                status, body = self.request(
                    "/api/solve",
                    json.dumps({"solver": solver}).encode(),
                    {"Content-Type": "application/json"},
                )
                result = json.loads(body)
                self.assertEqual(status, 200, result)
                self.assertTrue(result["ok"])
                self.assertEqual(result["solver"], solver)

    def test_cross_origin_and_rebinding_rejected(self):
        for headers in (
            {"Origin": "https://example.com"},
            {"Host": "attacker.example"},
        ):
            self.assertEqual(self.request("/api/health", headers=headers)[0], 403)

    def test_private_directories_not_served(self):
        for path in (
            "/backend/solvers.py",
            "/backend/.venv/pyvenv.cfg",
            "/.env",
            "/%2e%2e/backend/solvers.py",
        ):
            self.assertEqual(self.request(path)[0], 404)

    def test_rejects_oversize_and_wrong_content_type(self):
        self.assertEqual(
            self.request("/api/solve", b"{}", {"Content-Type": "text/plain"})[0], 415
        )
        self.assertEqual(
            self.request(
                "/api/solve", b"x" * 16385, {"Content-Type": "application/json"}
            )[0],
            413,
        )

    def test_invalid_inputs_have_useful_error(self):
        status, body = self.request(
            "/api/solve",
            b'{"solver":"battery","inputs":{"cRate":99}}',
            {"Content-Type": "application/json"},
        )
        self.assertEqual(status, 400)
        self.assertIn("cRate", json.loads(body)["error"])

    def test_concurrent_heavy_run_rejected(self):
        with JOB_LOCK:
            status, _ = self.request(
                "/api/solve",
                b'{"solver":"battery"}',
                {"Content-Type": "application/json"},
            )
        self.assertEqual(status, 409)

    def test_physical_failure_is_not_success(self):
        request = {"solver": "cooling", "inputs": {"pressureBar": 1, "outletC": 120}}
        status, body = self.request(
            "/api/solve",
            json.dumps(request).encode(),
            {"Content-Type": "application/json"},
        )
        self.assertEqual(status, 422)
        self.assertFalse(json.loads(body)["ok"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
