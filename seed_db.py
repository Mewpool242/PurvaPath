from __future__ import annotations

import argparse
from backend.auth import seed_demo_users
from backend.config_loader import get_config
from backend.db import DEFAULT_DB_PATH, Database
from backend.simulator import SimulationManager


def seed_clean_database(force: bool = False) -> None:
    if DEFAULT_DB_PATH.exists() and not force:
        print(f"[seed_db] Database already exists at {DEFAULT_DB_PATH}; keeping existing state.")
        return

    config = get_config()
    db = Database(db_path=DEFAULT_DB_PATH)
    if force:
        db.clear_runtime_tables()
    seed_demo_users(db, config)
    sim = SimulationManager(db=db, config=config, fetch_osrm=False)
    if force:
        sim.update_settings(emergency_mode=False, auto_random=False, weather_provider="simulated", alpha=0.8, seed=42)
        sim._ensure_initial_seed()
        sim.recompute_all(record_metric=True)
    print(f"[seed_db] Clean demo database ready at {DEFAULT_DB_PATH} (4 demo accounts + MSN-SEED-00).")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Create or reset clean PurvaPath SQLite demo database.")
    parser.add_argument("--force", action="store_true", help="Clear runtime tables and re-seed baseline state.")
    args = parser.parse_args()
    seed_clean_database(force=args.force)
