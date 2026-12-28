# step2_train_model.py
import os
import joblib
import numpy as np
import pandas as pd
from sklearn.model_selection import train_test_split
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, mean_absolute_error
from xgboost import XGBClassifier, XGBRegressor

os.makedirs("data", exist_ok=True)

def generate_training_data(n_samples=5000):
    np.random.seed(42)
    rain_24h_mm = np.random.gamma(shape=2.0, scale=35.0, size=n_samples)
    rain_3h_mm = rain_24h_mm * np.random.uniform(0.1, 0.5, size=n_samples)
    slope_deg = np.random.uniform(2.0, 38.0, size=n_samples)
    hist_incidents = np.random.poisson(lam=1.8, size=n_samples)
    is_primary = np.random.choice([0, 1], size=n_samples, p=[0.6, 0.4])
    length_m = np.random.uniform(150.0, 2500.0, size=n_samples)

    noise = np.random.normal(0, 6.5, size=n_samples)
    hazard_score = (
        0.35 * rain_24h_mm +
        0.65 * rain_3h_mm +
        1.40 * slope_deg +
        4.50 * hist_incidents -
        5.00 * is_primary +
        noise
    )

    risk_class = np.where(hazard_score < 55, 0, np.where(hazard_score < 90, 1, 2))
    base_delay = (length_m / 1000.0) * (risk_class * 8.5) + (np.maximum(0, hazard_score - 45) * 0.35)
    delay_mins = np.maximum(0.0, base_delay + np.random.normal(0, 2.0, size=n_samples))

    return pd.DataFrame({
        "rain_24h_mm": rain_24h_mm.round(1),
        "rain_3h_mm": rain_3h_mm.round(1),
        "slope_deg": slope_deg.round(2),
        "hist_incidents": hist_incidents,
        "is_primary": is_primary,
        "length_m": length_m.round(1),
        "risk_class": risk_class,
        "delay_mins": delay_mins.round(2)
    })

def train_and_evaluate():
    df = generate_training_data(5000)
    feature_cols = ["rain_24h_mm", "rain_3h_mm", "slope_deg", "hist_incidents", "is_primary", "length_m"]
    X = df[feature_cols]
    y_class = df["risk_class"]
    y_delay = df["delay_mins"]

    X_train, X_test, yc_train, yc_test, yd_train, yd_test = train_test_split(
        X, y_class, y_delay, test_size=0.2, random_state=42, stratify=y_class
    )

    clf = XGBClassifier(
        n_estimators=120, max_depth=5, learning_rate=0.08,
        objective="multi:softprob", num_class=3, random_state=42, eval_metric="mlogloss"
    )
    clf.fit(X_train, yc_train)
    yc_pred = clf.predict(X_test)

    reg = XGBRegressor(n_estimators=120, max_depth=5, learning_rate=0.08, random_state=42)
    reg.fit(X_train, yd_train)
    yd_pred = reg.predict(X_test)

    print("=== XGBOOST RISK CLASSIFIER EVALUATION ===")
    print(f"Overall Test Accuracy: {accuracy_score(yc_test, yc_pred)*100:.2f}%\n")
    print("Confusion Matrix:")
    print(confusion_matrix(yc_test, yc_pred))
    print("\nClassification Report:")
    print(classification_report(yc_test, yc_pred, target_names=["Low (0)", "Medium (1)", "High (2)"]))
    print(f"Delay Estimation MAE: {mean_absolute_error(yd_test, yd_pred):.2f} minutes\n")

    joblib.dump(clf, "data/risk_classifier.joblib")
    joblib.dump(reg, "data/delay_regressor.joblib")
    print("SUCCESS: Saved trained models to data/ folder.")

if __name__ == "__main__":
    train_and_evaluate()