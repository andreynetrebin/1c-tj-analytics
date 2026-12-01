from __future__ import annotations

import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import clickhouse_connect
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent
FRONTEND_DIR = PROJECT_DIR / "frontend"
load_dotenv(BACKEND_DIR / ".env")

TABLE = "NetrebinAA.tj_events_ut_v2"
MOSCOW_TZ = timezone(timedelta(hours=3))
PERIODS = {
    "1h": timedelta(hours=1),
    "24h": timedelta(hours=24),
    "7d": timedelta(days=7),
    "30d": timedelta(days=30),
}


def create_clickhouse_client():
    return clickhouse_connect.get_client(
        host=os.getenv("CH_HOST", "127.0.0.1"),
        port=int(os.getenv("CH_PORT", "8123")),
        username=os.getenv("CH_USERNAME", "default"),
        password=os.getenv("CH_PASSWORD", ""),
        database=os.getenv("CH_DATABASE", "NetrebinAA"),
        secure=os.getenv("CH_SECURE", "false").lower() == "true",
        connect_timeout=5,
        send_receive_timeout=60,
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.ch_client = None
    try:
        app.state.ch_client = create_clickhouse_client()
    except Exception:
        app.state.ch_client = None
    yield
    if app.state.ch_client is not None:
        app.state.ch_client.close()


app = FastAPI(title="1C TJ Analytics API", version="0.3.0", lifespan=lifespan)


def latest_complete_hour() -> datetime:
    now = datetime.now(MOSCOW_TZ)
    return now.replace(minute=0, second=0, microsecond=0) - timedelta(hours=1)


def parse_local_datetime(value: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Некорректный формат даты. Используйте дату и время.") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=MOSCOW_TZ)
    else:
        parsed = parsed.astimezone(MOSCOW_TZ)
    return parsed


def as_utc_sql(value: datetime) -> str:
    return value.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def metric(value, previous):
    value = float(value or 0)
    previous = float(previous or 0)
    delta = value - previous
    return {
        "value": value,
        "previous": previous,
        "delta": delta,
        "delta_pct": (delta / abs(previous) * 100) if previous else (None if value == 0 else None),
    }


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
def overview(
    period: str = Query(default="24h", pattern="^(1h|24h|7d|30d)$"),
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
):
    client = app.state.ch_client
    if client is None:
        raise HTTPException(status_code=503, detail="ClickHouse is not connected")

    if bool(date_from) != bool(date_to):
        raise HTTPException(status_code=422, detail="Для произвольного периода укажите начало и окончание.")

    max_end = latest_complete_hour()
    if date_from and date_to:
        start_local = parse_local_datetime(date_from)
        end_local = parse_local_datetime(date_to)
        if start_local >= end_local:
            raise HTTPException(status_code=422, detail="Начало периода должно быть раньше окончания.")
        if end_local > max_end:
            raise HTTPException(
                status_code=422,
                detail=f"Окончание периода не может быть позже {max_end.strftime('%d.%m.%Y %H:%M')} (UTC+3).",
            )
        duration = end_local - start_local
        if duration > timedelta(days=31):
            raise HTTPException(status_code=422, detail="Максимальная продолжительность произвольного периода — 31 день.")
    else:
        duration = PERIODS[period]
        end_local = max_end
        start_local = end_local - duration

    previous_start_local = start_local - duration
    start_utc = as_utc_sql(start_local)
    end_utc = as_utc_sql(end_local)
    previous_start_utc = as_utc_sql(previous_start_local)
    start_literal = f"toDateTime('{start_utc}', 'UTC')"
    end_literal = f"toDateTime('{end_utc}', 'UTC')"
    previous_start_literal = f"toDateTime('{previous_start_utc}', 'UTC')"

    try:
        metrics_result = client.query(
            f"""
            SELECT
                countIf(timestamp >= {start_literal} AND event_name = 'CALL') AS calls,
                sumIf(cpuTime_sec, timestamp >= {start_literal} AND event_name = 'CALL') AS cpu_sec,
                maxIf(memoryPeak, timestamp >= {start_literal} AND event_name = 'CALL') AS memory_peak,
                avgIf(memory, timestamp >= {start_literal} AND event_name = 'CALL') AS memory_avg,
                sumIf(inBytes, timestamp >= {start_literal} AND event_name = 'CALL') AS in_bytes,
                sumIf(outBytes, timestamp >= {start_literal} AND event_name = 'CALL') AS out_bytes,
                countIf(timestamp >= {start_literal} AND event_name = 'TLOCK' AND waitConnections != '') AS lock_waits,
                sumIf(duration_sec, timestamp >= {start_literal} AND event_name = 'TLOCK' AND waitConnections != '') AS lock_wait_sec,
                maxIf(timestamp, timestamp >= {start_literal}) AS last_event_at,

                countIf(timestamp < {start_literal} AND event_name = 'CALL') AS prev_calls,
                sumIf(cpuTime_sec, timestamp < {start_literal} AND event_name = 'CALL') AS prev_cpu_sec,
                maxIf(memoryPeak, timestamp < {start_literal} AND event_name = 'CALL') AS prev_memory_peak,
                avgIf(memory, timestamp < {start_literal} AND event_name = 'CALL') AS prev_memory_avg,
                sumIf(inBytes, timestamp < {start_literal} AND event_name = 'CALL') AS prev_in_bytes,
                sumIf(outBytes, timestamp < {start_literal} AND event_name = 'CALL') AS prev_out_bytes,
                countIf(timestamp < {start_literal} AND event_name = 'TLOCK' AND waitConnections != '') AS prev_lock_waits,
                sumIf(duration_sec, timestamp < {start_literal} AND event_name = 'TLOCK' AND waitConnections != '') AS prev_lock_wait_sec
            FROM {TABLE}
            WHERE timestamp >= {previous_start_literal}
              AND timestamp < {end_literal}
            """
        )
        row = metrics_result.result_rows[0]

        types_result = client.query(
            f"""
            SELECT event_name, count() AS events
            FROM {TABLE}
            WHERE timestamp >= {start_literal} AND timestamp < {end_literal}
            GROUP BY event_name
            ORDER BY events DESC
            LIMIT 10
            """
        )
        bucket = "toStartOfDay(timestamp)" if duration > timedelta(days=2) else "toStartOfHour(timestamp)"
        timeline_result = client.query(
            f"""
            SELECT {bucket} AS bucket, count() AS events
            FROM {TABLE}
            WHERE timestamp >= {start_literal} AND timestamp < {end_literal}
            GROUP BY bucket
            ORDER BY bucket
            """
        )

        metric_values = {
            "calls": metric(row[0], row[9]),
            "cpu_sec": metric(row[1], row[10]),
            "memory_peak": metric(row[2], row[11]),
            "memory_avg": metric(row[3], row[12]),
            "in_bytes": metric(row[4], row[13]),
            "out_bytes": metric(row[5], row[14]),
            "lock_waits": metric(row[6], row[15]),
            "lock_wait_sec": metric(row[7], row[16]),
        }
        last_event = row[8]
        return {
            "period": period if not (date_from and date_to) else "custom",
            "date_from": start_local.isoformat(),
            "date_to": end_local.isoformat(),
            "previous_date_from": previous_start_local.isoformat(),
            "previous_date_to": start_local.isoformat(),
            "max_date_to": max_end.isoformat(),
            "metrics": metric_values,
            "last_event_at": last_event.isoformat(sep=" ") + "Z" if last_event else None,
            "events_by_type": [
                {"event_name": item[0] or "Не указан", "events": item[1]}
                for item in types_result.result_rows
            ],
            "events_timeline": [
                {"timestamp": item[0].isoformat(sep=" ") + "Z", "events": item[1]}
                for item in timeline_result.result_rows
            ],
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"ClickHouse query failed: {exc}") from exc


@app.get("/")
def index():
    return FileResponse(FRONTEND_DIR / "index.html")


app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets", check_dir=False), name="assets")
