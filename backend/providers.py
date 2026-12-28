from __future__ import annotations

import time
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any, Dict, Tuple

import requests

from backend.config_loader import PlatformConfig

SEASON_BASE_RAINFALL_MM = {
    "pre_monsoon": 18.0,
    "monsoon": 46.0,
    "winter": 8.0,
}


class DataProviderInterface(ABC):
    """Extensible interface for weather, road status, and telemetry feeds."""

    provider_id: str = "base"
    display_name: str = "Base Provider"
    is_simulated: bool = True

    @abstractmethod
    def get_weather_snapshot(self, config: PlatformConfig, season: str) -> Dict[str, Any]:
        """Returns {district_rain_mm: {district_id: float}, source_name: str, is_simulated: bool, fetched_at: str}."""


class SimulatedDataProvider(DataProviderInterface):
    provider_id = "simulated"
    display_name = "Built-In Simulation Weather Engine"
    is_simulated = True

    def get_weather_snapshot(self, config: PlatformConfig, season: str) -> Dict[str, Any]:
        base = SEASON_BASE_RAINFALL_MM.get(season, 18.0)
        district_rain = {}
        for did, d in config.districts.items():
            # Mild deterministic spatial variation by cluster
            district_rain[did] = round(base * (1.1 if d["cluster"] == "A" else 0.95), 1)
        return {
            "provider_id": self.provider_id,
            "source_name": self.display_name,
            "is_simulated": True,
            "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
            "district_rain_mm": district_rain,
        }


class OpenMeteoWeatherProvider(DataProviderInterface):
    """
    Optional real-weather adapter querying Open-Meteo API with TTL cache and graceful fallback
    to SimulatedDataProvider when offline or unreachable.
    """

    provider_id = "open_meteo"
    display_name = "Open-Meteo Live 24h Precipitation API"
    is_simulated = False

    def __init__(self, cache_ttl_sec: int = 900) -> None:
        self.cache_ttl_sec = cache_ttl_sec
        self._cache: Tuple[float, Dict[str, Any]] | None = None
        self._fallback = SimulatedDataProvider()

    def get_weather_snapshot(self, config: PlatformConfig, season: str) -> Dict[str, Any]:
        now = time.time()
        if self._cache and (now - self._cache[0]) < self.cache_ttl_sec:
            return self._cache[1]

        districts = list(config.districts.values())
        lats = ",".join(str(round(d["centroid"][0], 3)) for d in districts)
        lons = ",".join(str(round(d["centroid"][1], 3)) for d in districts)
        url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lats}&longitude={lons}"
            "&daily=precipitation_sum&forecast_days=1&timezone=Asia%2FKolkata"
        )
        try:
            resp = requests.get(url, timeout=4)
            resp.raise_for_status()
            payload = resp.json()
            items = payload if isinstance(payload, list) else [payload]
            district_rain = {}
            for d, item in zip(districts, items):
                vals = item.get("daily", {}).get("precipitation_sum", [0.0])
                district_rain[d["id"]] = float(vals[0] or 0.0)
            result = {
                "provider_id": self.provider_id,
                "source_name": self.display_name,
                "is_simulated": False,
                "fetched_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
                "district_rain_mm": district_rain,
            }
            self._cache = (now, result)
            return result
        except Exception as exc:
            fb = self._fallback.get_weather_snapshot(config, season)
            fb["source_name"] = f"Simulated Fallback (Open-Meteo unavailable: {type(exc).__name__})"
            fb["is_simulated"] = True
            return fb


PROVIDER_REGISTRY: Dict[str, DataProviderInterface] = {
    "simulated": SimulatedDataProvider(),
    "open_meteo": OpenMeteoWeatherProvider(),
}


def get_weather_provider(provider_id: str) -> DataProviderInterface:
    return PROVIDER_REGISTRY.get(provider_id, PROVIDER_REGISTRY["simulated"])
