from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import pandas as pd
import numpy as np
import joblib
import json
import os

app = FastAPI(title="StockWise Inventory API", version="1.0.0")

# Allow frontend (GitHub Pages / Vercel / localhost) to call this API
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ARTIFACTS_DIR = os.path.join(os.path.dirname(__file__), "..", "artifacts")

model = joblib.load(os.path.join(ARTIFACTS_DIR, "stockwise_lgbm.joblib"))
sku_features = pd.read_csv(os.path.join(ARTIFACTS_DIR, "latest_sku_features.csv"))
sku_metadata = pd.read_csv(os.path.join(ARTIFACTS_DIR, "sku_metadata.csv"))

with open(os.path.join(ARTIFACTS_DIR, "metadata.json"), "r") as f:
    meta = json.load(f)

FEATURES = meta["features"]

def compute_reorder(pred_weekly_qty: float, current_stock: float, lead_time_weeks: float, safety_buffer_pct: float):
    demand_during_lead = pred_weekly_qty * lead_time_weeks
    safety_stock = demand_during_lead * (safety_buffer_pct / 100.0)
    target_stock = demand_during_lead + safety_stock
    reorder_qty = max(0.0, target_stock - current_stock)

    if current_stock < demand_during_lead:
        status = "REORDER NOW"
    elif current_stock < target_stock:
        status = "LOW BUFFER"
    elif current_stock > target_stock * 2.5:
        status = "OVERSTOCKED"
    else:
        status = "HEALTHY"

    return {
        "predicted_weekly_demand": round(float(pred_weekly_qty), 2),
        "demand_during_lead_time": round(float(demand_during_lead), 2),
        "safety_stock": round(float(safety_stock), 2),
        "recommended_reorder_qty": round(float(reorder_qty), 0),
        "status": status,
    }

@app.get("/health")
def health_check():
    return {"status": "ok", "model": "LightGBM (Weekly)", "skus_loaded": len(sku_features)}

@app.get("/metrics")
def get_metrics():
    return meta

@app.get("/skus")
def list_skus():
    return sku_metadata.to_dict(orient="records")

@app.get("/forecast/{stock_code}")
def forecast_sku(stock_code: str, current_stock: float = 100.0, lead_time_weeks: float = 2.0, safety_buffer_pct: float = 20.0):
    row = sku_features[sku_features["StockCode"].astype(str) == stock_code]
    if row.empty:
        raise HTTPException(status_code=404, detail=f"SKU '{stock_code}' not found.")

    X = row[FEATURES]
    pred_qty = max(0.0, float(model.predict(X)[0]))

    info_row = sku_metadata[sku_metadata["StockCode"].astype(str) == stock_code].iloc[0].to_dict()
    reorder = compute_reorder(pred_qty, current_stock, lead_time_weeks, safety_buffer_pct)

    return {
        "sku": info_row,
        "parameters": {
            "current_stock": current_stock,
            "lead_time_weeks": lead_time_weeks,
            "safety_buffer_pct": safety_buffer_pct,
        },
        "forecast": reorder,
    }

class SimulationRequest(BaseModel):
    stock_code: str
    current_stock: float
    lead_time_weeks: float = 2.0
    safety_buffer_pct: float = 20.0
    price_change_pct: float = 0.0  # e.g., -10 for a 10% discount

@app.post("/simulate")
def simulate_reorder(req: SimulationRequest):
    row = sku_features[sku_features["StockCode"].astype(str) == req.stock_code].copy()
    if row.empty:
        raise HTTPException(status_code=404, detail=f"SKU '{req.stock_code}' not found.")

    row["avg_price"] = row["avg_price"] * (1.0 + req.price_change_pct / 100.0)
    pred_qty = max(0.0, float(model.predict(row[FEATURES])[0]))

    reorder = compute_reorder(pred_qty, req.current_stock, req.lead_time_weeks, req.safety_buffer_pct)
    return {
        "stock_code": req.stock_code,
        "price_change_pct": req.price_change_pct,
        "forecast": reorder,
    }