from __future__ import annotations

import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import joblib
import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from sklearn.metrics import accuracy_score, brier_score_loss, f1_score, roc_auc_score
from sklearn.model_selection import train_test_split

from backend.config_loader import DATA_DIR, PlatformConfig
from backend.risk_engine import SegmentState, compute_base_risk, normalize_rainfall

FEATURE_NAMES = [
    "rainfall_intensity",
    "slope_terrain",
    "district_vulnerability",
    "historical_incident_freq",
    "river_proximity",
    "road_bridge_condition",
    "active_upstream_events",
]

FEATURE_LABELS = {
    "rainfall_intensity": "Normalized Rainfall W(s,t)",
    "slope_terrain": "Slope / Terrain Difficulty",
    "district_vulnerability": "District Vulnerability V(d)",
    "historical_incident_freq": "Simulated Historical Frequency",
    "river_proximity": "River / Floodplain Proximity",
    "road_bridge_condition": "Road / Bridge Condition",
    "active_upstream_events": "Active Upstream Events",
}

DEFAULT_MODEL_PATH = DATA_DIR / "ml_disruption_model.joblib"


def _historical_freq_prior(edge: Dict[str, Any], dist: Dict[str, Any]) -> float:
    base = float(dist["v_score"]) * 3.2 + (float(edge["terrain_difficulty"]) - 0.85) * 1.4
    if edge["cluster"] == "A":
        base += 0.6
    return round(max(0.1, base), 3)


def _segment_feature_vector(seg: SegmentState, config: PlatformConfig) -> List[float]:
    edge = config.edges[seg.edge_id]
    dist = config.districts[seg.district_id]
    hist_freq = _historical_freq_prior(edge, dist)
    return [
        float(seg.w_rain),
        float(seg.terrain_difficulty),
        float(seg.v_score),
        float(hist_freq),
        float(seg.river_proximity),
        float(seg.condition_rating) / 100.0,
        float(seg.upstream_event_count),
    ]


def generate_simulated_training_history(
    config: PlatformConfig,
    n_samples: int = 2400,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """
    Generates simulated 6–12h disruption training history grounded in the simulator's physics.
    Returns (X, y, rule_scores_baseline).
    """
    rng = random.Random(seed)
    np_rng = np.random.default_rng(seed)
    road_edges = [e for e in config.edges.values() if e["mode"] == "road"]

    X_rows: List[List[float]] = []
    y_rows: List[int] = []
    rule_scores: List[float] = []

    for _ in range(n_samples):
        edge = rng.choice(road_edges)
        dist = config.districts[edge["district_id"]]
        v = float(dist["v_score"])
        terrain = float(edge["terrain_difficulty"])
        hist_freq = _historical_freq_prior(edge, dist)
        river_prox = float(edge.get("river_proximity", 0.5))

        season_rain = rng.choice([12.0, 24.0, 55.0, 110.0, 165.0])
        rain_mm = max(0.0, season_rain + float(np_rng.normal(0.0, 22.0)))
        w = normalize_rainfall(rain_mm)
        alpha = rng.choice([0.6, 0.8, 1.0, 1.2])
        cond = max(0.2, min(1.0, float(edge.get("condition_rating", 80)) / 100.0 - rng.uniform(0.0, 0.25)))
        upstream = rng.choices([0, 1, 2], weights=[0.74, 0.20, 0.06])[0]

        r_rule = compute_base_risk(v, alpha, w) + upstream * 0.14 + max(0.0, 0.7 - cond) * 0.4
        # Latent hazard probability for 6-12h window with non-linear terrain/upstream interaction + realistic noise
        logit = (
            -2.75
            + 1.95 * w
            + 1.65 * v
            + 0.75 * max(0.0, terrain - 1.0)
            + 0.30 * hist_freq
            + 0.65 * river_prox * w
            + 1.35 * max(0.0, 0.75 - cond)
            + 0.85 * upstream
            + float(np_rng.normal(0.0, 0.55))
        )
        prob_event = 1.0 / (1.0 + np.exp(-logit))
        disrupted = 1 if rng.random() < prob_event else 0

        X_rows.append([w, terrain, v, hist_freq, river_prox, cond, float(upstream)])
        y_rows.append(disrupted)
        rule_scores.append(r_rule)

    return np.array(X_rows, dtype=float), np.array(y_rows, dtype=int), np.array(rule_scores, dtype=float)


class DisruptionMLPredictor:
    """
    Small scikit-learn GradientBoosting disruption predictor trained on simulated simulator history,
    with SHAP-style perturbation feature attribution and honest comparison vs the rule baseline.
    """

    def __init__(self, config: PlatformConfig, model_path: Path | None = None) -> None:
        self.config = config
        self.model_path = model_path or DEFAULT_MODEL_PATH
        self.bundle: Dict[str, Any] = {}
        if self.model_path.exists():
            try:
                self.bundle = joblib.load(self.model_path)
            except Exception:
                self.bundle = {}
        if not self.bundle or "model" not in self.bundle:
            self.retrain(seed=42)

    def retrain(self, seed: int = 42) -> Dict[str, Any]:
        X, y, rule_scores = generate_simulated_training_history(self.config, n_samples=2400, seed=seed)
        X_train, X_test, y_train, y_test, _, rule_test = train_test_split(
            X, y, rule_scores, test_size=0.25, random_state=seed, stratify=y
        )

        clf = GradientBoostingClassifier(
            n_estimators=80,
            max_depth=3,
            learning_rate=0.08,
            random_state=seed,
        )
        clf.fit(X_train, y_train)

        ml_probs = clf.predict_proba(X_test)[:, 1]
        ml_preds = (ml_probs >= 0.5).astype(int)

        # Rule baseline thresholded at R >= 1.05
        rule_preds = (rule_test >= 1.05).astype(int)
        rule_probs = np.clip(rule_test / 2.0, 0.0, 1.0)

        ml_acc = round(float(accuracy_score(y_test, ml_preds)), 3)
        ml_f1 = round(float(f1_score(y_test, ml_preds, zero_division=0)), 3)
        ml_auc = round(float(roc_auc_score(y_test, ml_probs)), 3)
        ml_brier = round(float(brier_score_loss(y_test, ml_probs)), 3)

        rule_acc = round(float(accuracy_score(y_test, rule_preds)), 3)
        rule_f1 = round(float(f1_score(y_test, rule_preds, zero_division=0)), 3)
        rule_auc = round(float(roc_auc_score(y_test, rule_probs)), 3)
        rule_brier = round(float(brier_score_loss(y_test, rule_probs)), 3)

        beats = ml_f1 >= rule_f1
        if beats:
            comp_note = f"ML GradientBoosting F1 ({ml_f1}) >= Rule Baseline F1 ({rule_f1}) on held-out simulated test split."
        else:
            comp_note = f"Rule Baseline F1 ({rule_f1}) currently outperforms ML GradientBoosting F1 ({ml_f1}) on held-out simulated split."

        medians = np.median(X_train, axis=0)
        global_imp = {
            FEATURE_NAMES[i]: round(float(imp), 4)
            for i, imp in enumerate(clf.feature_importances_)
        }

        self.bundle = {
            "model": clf,
            "medians": medians,
            "trained_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC"),
            "training_source": "Simulated simulator history (2,400 synthetic 6–12h episodes; NOT empirical historical labels)",
            "seed": seed,
            "global_importances": global_imp,
            "evaluation": {
                "test_samples": int(len(y_test)),
                "positive_rate": round(float(np.mean(y_test)), 3),
                "ml_accuracy": ml_acc,
                "ml_f1": ml_f1,
                "ml_roc_auc": ml_auc,
                "ml_brier": ml_brier,
                "rule_accuracy": rule_acc,
                "rule_f1": rule_f1,
                "rule_roc_auc": rule_auc,
                "rule_brier": rule_brier,
                "ml_beats_rule_f1": beats,
                "comparison_summary": comp_note,
            },
        }
        self.model_path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(self.bundle, self.model_path)
        return self.get_metadata()

    def get_metadata(self) -> Dict[str, Any]:
        return {
            "trained_at": self.bundle["trained_at"],
            "training_source": self.bundle["training_source"],
            "seed": self.bundle["seed"],
            "global_importances": self.bundle["global_importances"],
            "evaluation": self.bundle["evaluation"],
        }

    def predict_segments(self, segments: Dict[str, SegmentState]) -> Dict[str, Any]:
        clf: GradientBoostingClassifier = self.bundle["model"]
        medians: np.ndarray = self.bundle["medians"]

        road_segs = [s for s in segments.values() if s.mode == "road"]
        X = np.array([_segment_feature_vector(s, self.config) for s in road_segs], dtype=float)
        probs = clf.predict_proba(X)[:, 1]

        # Derive confidence from late-stage boosting probability stability
        staged = list(clf.staged_predict_proba(X))
        tail_stages = np.array([p[:, 1] for p in staged[-12:]])  # shape (12, n_segs)
        stage_stds = np.std(tail_stages, axis=0)

        # Batch SHAP-style baseline perturbation across the 7 features
        pert_deltas = np.zeros_like(X)
        for j in range(X.shape[1]):
            X_pert = X.copy()
            X_pert[:, j] = medians[j]
            pert_probs = clf.predict_proba(X_pert)[:, 1]
            pert_deltas[:, j] = probs - pert_probs

        predictions: List[Dict[str, Any]] = []
        for idx, seg in enumerate(road_segs):
            p = float(probs[idx])
            conf = round(max(0.35, min(0.99, 1.0 - 4.0 * float(stage_stds[idx]))), 3)
            rule_prob_norm = round(min(1.0, seg.risk_score / 2.0), 3)

            contribs = []
            for j, fname in enumerate(FEATURE_NAMES):
                contribs.append({
                    "feature": fname,
                    "label": FEATURE_LABELS[fname],
                    "value": round(float(X[idx, j]), 3),
                    "contribution": round(float(pert_deltas[idx, j]), 4),
                })
            contribs.sort(key=lambda c: abs(c["contribution"]), reverse=True)

            predictions.append({
                "edge_id": seg.edge_id,
                "road_name": seg.road_name,
                "district_name": seg.district_name,
                "ml_disruption_prob": round(p, 3),
                "ml_confidence": conf,
                "rule_risk_score": seg.risk_score,
                "rule_normalized_prob": rule_prob_norm,
                "delta_vs_rule": round(p - rule_prob_norm, 3),
                "top_contributions": contribs[:4],
            })

        predictions.sort(key=lambda item: item["ml_disruption_prob"], reverse=True)
        return {
            "meta": self.get_metadata(),
            "top_predictions": predictions[:15],
            "by_edge": {item["edge_id"]: item for item in predictions},
        }
