# sim_runner.py (legacy v1 telemetry helper)
import os
import time
import requests

APP_PORT = os.environ.get("APP_PORT", "8010")
API_BASE = f"http://127.0.0.1:{APP_PORT}"


def run_simulation():
    print("Starting GPS telemetry simulator for TRUCK-NER-01...")
    step_idx = 0
    while True:
        try:
            state = requests.get(f"{API_BASE}/api/state", timeout=5).json()
            route = state.get("active_route", [])
            rerouted = state.get("rerouted", False)
            if route:
                idx = step_idx % len(route)
                lat, lon = route[idx]
                status = "REROUTED_SAFE_PATH" if rerouted else "EN_ROUTE_NH6"
                requests.post(f"{API_BASE}/api/gps", json={
                    "vehicle_id": "TRUCK-NER-01",
                    "lat": lat,
                    "lon": lon,
                    "status": status
                }, timeout=5)
                print(f"[GPS] TRUCK-NER-01 -> ({lat:.4f}, {lon:.4f}) | Status: {status}")
                step_idx += 1
        except Exception as e:
            print(f"[Sim Waiting] Backend not reachable yet: {e}")
        time.sleep(2.0)


if __name__ == "__main__":
    run_simulation()
