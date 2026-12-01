from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path

import clickhouse_connect
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent
FRONTEND_DIR = PROJECT_DIR / "frontend"
load_dotenv(BACKEND_DIR / ".env")

TABLE = "NetrebinAA.tj_events_ut_v2"


def create_clickhouse_client():
    return clickhouse_connect.get_client(
        host=os.getenv("CH_HOST", "127.0.0.1"),
        port=int(os.getenv("CH_PORT", "8123")),
        username=os.getenv("CH_USERNAME", "default"),
        password=os.getenv("CH_PASSWORD", ""),
        database=os.getenv("CH_DATABASE", "NetrebinAA"),
        secure=os.getenv("CH_SECURE", "false").lower() == "true",
        connect_timeout=5,
        send_receive_timeout=15,
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.ch_client = None
    try:
        app.state.ch_client = create_clickhouse_client()
    except Exception:
        # Keep the web interface available even if ClickHouse is temporarily offline.
        app.state.ch_client = None
    yield
    if app.state.ch_client is not None:
        app.state.ch_client.close()


app = FastAPI(
    title="1C TJ Analytics API",
    version="0.1.0",
    lifespan=lifespan,
)


@app.get("/api/health")
def health():
    client = app.state.ch_client
    if client is None:
        return {"status": "degraded", "clickhouse": "disconnected"}

    try:
        client.ping()
        return {"status": "ok", "clickhouse": "connected"}
    except Exception:
        return {"status": "degraded", "clickhouse": "disconnected"}


@app.get("/api/overview")
def overview():
    client = app.state.ch_client
    if client is None:
        raise HTTPException(status_code=503, detail="ClickHouse is not connected")

    try:
        result = client.query(
            f"""
            SELECT
                count() AS events_total,
                max(timestamp) AS last_event_at,
                uniqExact(t_connectID) AS connections_total
            FROM {TABLE}
            """
        )
        row = result.result_rows[0]
        return {
            "events_total": row[0],
            "last_event_at": row[1].isoformat(sep=" ") if row[1] else None,
            "connections_total": row[2],
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"ClickHouse query failed: {exc}") from exc


@app.get("/")
def index():
    return FileResponse(FRONTEND_DIR / "index.html")


app.mount(
    "/assets",
    StaticFiles(directory=FRONTEND_DIR / "assets", check_dir=False),
    name="assets",
)
