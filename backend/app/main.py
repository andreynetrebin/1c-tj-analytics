from __future__ import annotations

import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import clickhouse_connect
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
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



# WMS / ТСД data is published by the separate parsing_journal_events_wms pipeline.
WMS_PAIRS_TABLE = "log_1c.jr_events_wms_pairs"
WMS_ERRORS_TABLE = "log_1c.jr_events_wms_errors"


def _wms_datetime(value: str | None, field_name: str):
    if not value:
        return None
    parsed = parse_local_datetime(value)
    return parsed.astimezone(timezone.utc)


def _wms_filters(params: dict, method=None, device=None, action=None):
    clauses = []
    for field, values in (("method", method), ("device", device), ("action", action)):
        if values:
            keys = []
            for index, value in enumerate(values):
                key = f"{field}_{index}"
                params[key] = value
                keys.append("{" + key + ":String}")
            clauses.append(f"{field} IN ({', '.join(keys)})")
    return clauses


@app.get("/api/wms/filters")
def wms_filters(method: list[str] | None = Query(default=None)):
    client = app.state.ch_client
    if client is None:
        raise HTTPException(status_code=503, detail="ClickHouse is not connected")
    try:
        methods = client.query(
            f"SELECT DISTINCT method FROM {WMS_PAIRS_TABLE} "
            "WHERE ifNull(method, '') != '' ORDER BY method"
        ).result_rows
        devices = client.query(
            f"SELECT DISTINCT device FROM {WMS_PAIRS_TABLE} "
            "WHERE ifNull(device, '') != '' ORDER BY device"
        ).result_rows
        method_params = {}
        method_clauses = _wms_filters(method_params, method=method)
        action_where = ("WHERE " + " AND ".join(method_clauses) + " AND ifNull(action, '') != ''"
                        if method_clauses else "WHERE ifNull(action, '') != ''")
        actions = client.query(
            f"SELECT DISTINCT action FROM {WMS_PAIRS_TABLE} {action_where} ORDER BY action",
            parameters=method_params,
        ).result_rows
        bounds = client.query(
            f"SELECT min(request_ts), max(request_ts) FROM {WMS_PAIRS_TABLE}"
        ).result_rows[0]
        return {
            "methods": [row[0] for row in methods if row[0]],
            "devices": [row[0] for row in devices if row[0]],
            "actions": [row[0] for row in actions if row[0]],
            "min_request_ts": bounds[0].isoformat(sep=" ") if bounds[0] else None,
            "max_request_ts": bounds[1].isoformat(sep=" ") if bounds[1] else None,
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"WMS ClickHouse query failed: {exc}") from exc


@app.get("/api/wms/summary")
def wms_summary(
    date_from: str | None = None,
    date_to: str | None = None,
    method: list[str] | None = Query(default=None),
    device: list[str] | None = Query(default=None),
    action: list[str] | None = Query(default=None),
):
    client = app.state.ch_client
    if client is None:
        raise HTTPException(status_code=503, detail="ClickHouse is not connected")
    params = {}
    clauses = _wms_filters(params, method, device, action)
    start_dt = _wms_datetime(date_from, "date_from")
    end_dt = _wms_datetime(date_to, "date_to")
    if start_dt:
        clauses.append("request_ts >= {date_from:DateTime64(6)}")
        params["date_from"] = start_dt
    if end_dt:
        clauses.append("request_ts < {date_to:DateTime64(6)}")
        params["date_to"] = end_dt
    where_sql = "WHERE " + " AND ".join(clauses) if clauses else ""
    try:
        row = client.query(
            f"""
            SELECT
                count() AS total_pairs,
                countIf(pair_status = 'ok') AS ok_pairs,
                countIf(pair_status = 'no_response') AS no_response,
                countIf(pair_status = 'no_request') AS no_request,
                round(avgIf(processing_ms, pair_status = 'ok'), 1) AS avg_ms,
                quantileIf(0.95)(processing_ms, pair_status = 'ok') AS p95_ms,
                maxIf(processing_ms, pair_status = 'ok') AS max_ms
            FROM {WMS_PAIRS_TABLE}
            {where_sql}
            """,
            parameters=params,
        ).result_rows[0]
        return {
            "total_pairs": row[0] or 0,
            "ok_pairs": row[1] or 0,
            "no_response": row[2] or 0,
            "no_request": row[3] or 0,
            "avg_ms": row[4] or 0,
            "p95_ms": row[5] or 0,
            "max_ms": row[6] or 0,
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"WMS summary query failed: {exc}") from exc


@app.get("/api/wms/pairs")
def wms_pairs(
    start: int = Query(0, ge=0),
    length: int = Query(50, ge=1, le=500),
    search: str = Query(""),
    date_from: str | None = None,
    date_to: str | None = None,
    method: list[str] | None = Query(default=None),
    device: list[str] | None = Query(default=None),
    action: list[str] | None = Query(default=None),
    pair_status: str | None = None,
    min_ms: int | None = Query(None, ge=0),
    request_id: int | None = None,
    body_search: str | None = Query(None, max_length=300),
    order_by: str = Query("request_ts", pattern="^(request_ts|processing_ms|request_id|method|device|pair_status)$"),
    order_dir: str = Query("desc", pattern="^(asc|desc)$"),
):
    client = app.state.ch_client
    if client is None:
        raise HTTPException(status_code=503, detail="ClickHouse is not connected")
    params = {"limit": length, "offset": start}
    clauses = _wms_filters(params, method, device, action)
    start_dt = _wms_datetime(date_from, "date_from")
    end_dt = _wms_datetime(date_to, "date_to")
    if start_dt:
        clauses.append("request_ts >= {date_from:DateTime64(6)}")
        params["date_from"] = start_dt
    if end_dt:
        clauses.append("request_ts < {date_to:DateTime64(6)}")
        params["date_to"] = end_dt
    if pair_status:
        clauses.append("pair_status = {pair_status:String}")
        params["pair_status"] = pair_status
    if min_ms is not None:
        clauses.append("processing_ms >= {min_ms:Int32}")
        params["min_ms"] = min_ms
    if request_id is not None:
        clauses.append("request_id = {request_id:Int64}")
        params["request_id"] = request_id
    if body_search:
        clauses.append(
            "(positionCaseInsensitiveUTF8(ifNull(request_body_json, ''), {body_search:String}) > 0 "
            "OR positionCaseInsensitiveUTF8(ifNull(response_body_json, ''), {body_search:String}) > 0)"
        )
        params["body_search"] = body_search
    if search:
        clauses.append(
            "(positionCaseInsensitiveUTF8(toString(ifNull(request_id, 0)), {search:String}) > 0 "
            "OR positionCaseInsensitiveUTF8(ifNull(method, ''), {search:String}) > 0 "
            "OR positionCaseInsensitiveUTF8(ifNull(device, ''), {search:String}) > 0 "
            "OR positionCaseInsensitiveUTF8(ifNull(terminal, ''), {search:String}) > 0 "
            "OR positionCaseInsensitiveUTF8(ifNull(user_name, ''), {search:String}) > 0 "
            "OR positionCaseInsensitiveUTF8(ifNull(action, ''), {search:String}) > 0)"
        )
        params["search"] = search
    where_sql = "WHERE " + " AND ".join(clauses) if clauses else ""
    order_sql = f"{order_by} {order_dir.upper()}"
    try:
        total = client.query(
            f"SELECT count() FROM {WMS_PAIRS_TABLE} {where_sql}",
            parameters={k: v for k, v in params.items() if k not in ("limit", "offset")},
        ).result_rows[0][0]
        rows = client.query(
            f"""
            SELECT
                request_id, method, device, terminal, action,
                request_ts, response_ts, processing_ms, elapsed_ms,
                pair_status, user_name, session_id, connection_id
            FROM {WMS_PAIRS_TABLE}
            {where_sql}
            ORDER BY {order_sql}
            LIMIT {{limit:UInt32}} OFFSET {{offset:UInt64}}
            """,
            parameters=params,
        ).result_rows
        columns = [
            "request_id", "method", "device", "terminal", "action",
            "request_ts", "response_ts", "processing_ms", "elapsed_ms",
            "pair_status", "user_name", "session_id", "connection_id",
        ]
        data = []
        for values in rows:
            item = dict(zip(columns, values))
            for key in ("request_ts", "response_ts"):
                if item[key] is not None:
                    item[key] = item[key].isoformat(sep=" ")
            data.append(item)
        return {"recordsTotal": total, "recordsFiltered": total, "data": data}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"WMS pairs query failed: {exc}") from exc


@app.get("/api/wms/pairs/{request_id}")
def wms_pair_detail(request_id: int):
    client = app.state.ch_client
    if client is None:
        raise HTTPException(status_code=503, detail="ClickHouse is not connected")
    try:
        rows = client.query(
            f"""
            SELECT request_id, request_body_json, response_body_json,
                   request_file, response_file, pair_status
            FROM {WMS_PAIRS_TABLE}
            WHERE request_id = {{request_id:Int64}}
            LIMIT 1
            """,
            parameters={"request_id": request_id},
        ).result_rows
        if not rows:
            raise HTTPException(status_code=404, detail="Пара запрос–ответ не найдена")
        row = rows[0]
        return {
            "request_id": row[0],
            "request_body_json": row[1],
            "response_body_json": row[2],
            "request_file": row[3],
            "response_file": row[4],
            "pair_status": row[5],
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"WMS pair detail query failed: {exc}") from exc


@app.get("/", include_in_schema=False)
def root():
    return RedirectResponse(url="/overview", status_code=307)


@app.get("/overview", include_in_schema=False)
def overview_page():
    return FileResponse(FRONTEND_DIR / "overview.html")


@app.get("/wms", include_in_schema=False)
def wms_page():
    return FileResponse(FRONTEND_DIR / "wms.html")


PAGE_TITLES = {
    "locks": "Блокировки",
    "performance": "Производительность",
    "events": "Исследователь событий",
}


@app.get("/{section}", include_in_schema=False)
def section_page(section: str):
    if section not in PAGE_TITLES:
        raise HTTPException(status_code=404, detail="Страница не найдена")
    template = (FRONTEND_DIR / "placeholder.html").read_text(encoding="utf-8")
    page = template.replace("{{TITLE}}", PAGE_TITLES[section])
    page = page.replace("{{LOCKS_ACTIVE}}", "active" if section == "locks" else "")
    page = page.replace("{{PERFORMANCE_ACTIVE}}", "active" if section == "performance" else "")
    page = page.replace("{{EVENTS_ACTIVE}}", "active" if section == "events" else "")
    return HTMLResponse(page)


app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets", check_dir=False), name="assets")
