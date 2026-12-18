import re
from datetime import datetime, timedelta, timezone

TABLES = {"wms": "tj_events_wms", "ut": "tj_events_ut"}
MOSCOW = timezone(timedelta(hours=3))
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)
KINDS = {"waits": "TLOCK", "timeouts": "TTIMEOUT", "deadlocks": "TDEADLOCK"}
WINDOW_BEFORE_SEC = 60
WINDOW_AFTER_SEC = 2
EVENT_COLUMNS = """
    toUnixTimestamp64Micro(timestamp) AS event_us, event_name, duration_sec,
    directory_name, source_file, line_number, p_processName, t_computerName,
    t_connectID, sessionID, usr, waitConnections, deadlockConnectionIntersections,
    extract(directory_name, '[^/]+$') AS worker
"""
DETAIL_COLUMNS = """
    locks, tableName, module, method, func, context, sql, sdbl, description,
    pid, dbpid, processID
"""
# Copies in the general, victim and culprit streams can have different session metadata.
EVENT_TIE_ORDER = "event_name DESC, sessionID != '' DESC, directory_name, source_file, line_number"
EVENT_ORDER = f"timestamp DESC, {EVENT_TIE_ORDER}"
WAIT_DURATION = "if(duration_sec > 0, duration_sec, NULL)"
CONNECTION_SORT = "toUInt32OrNull(extract(waitConnections, '[0-9]+'))"
DEADLOCK_SORT = (
    f"coalesce(t_connectID, {CONNECTION_SORT}, "
    "toUInt32OrNull(extract(deadlockConnectionIntersections, '[0-9]+')))"
)
EVENT_SORT_FIELDS = {
    "recorded_at": "timestamp",
    "started_at": f"event_us - toInt64(round({WAIT_DURATION} * 1000000))",
    "duration_sec": WAIT_DURATION,
    "waiter": "coalesce(toUInt64OrNull(extract(sessionID, '^[0-9]+')), toUInt64(t_connectID))",
    "connections": CONNECTION_SORT,
}
EVENT_KEY = """
    timestamp, event_name, p_processName, worker, t_connectID,
    duration_sec, waitConnections, deadlockConnectionIntersections
"""
DEDUP = f"LIMIT 1 BY {EVENT_KEY}"
WAIT_CONDITION = "trimBoth(waitConnections) != ''"
RELATED_TYPES = """
    'TLOCK', 'TTIMEOUT', 'TDEADLOCK', 'SDBL', 'DBMSSQL', 'DBPOSTGRS',
    'DBORACLE', 'DB2', 'DBSQLITE', 'EXCP'
"""


def epoch_us(value):
    elapsed = value - EPOCH
    return (elapsed.days * 86400 + elapsed.seconds) * 1_000_000 + elapsed.microseconds


def journal_time(value):
    return (EPOCH + timedelta(microseconds=value)).astimezone(MOSCOW)


def query_rows(client, table, sql, params=None):
    parameters = {"table": table, **(params or {})}
    return list(client.query(sql, parameters=parameters, settings={"max_execution_time": 30}).named_results())


def latest_event(client, table):
    rows = query_rows(client, table, """
        SELECT toUnixTimestamp64Micro(timestamp) AS event_us
        FROM log_1c.{table:Identifier} ORDER BY timestamp DESC LIMIT 1
    """)
    return journal_time(rows[0]["event_us"]) if rows else None


def blocker_ids(value):
    return list(dict.fromkeys(int(part) for part in re.findall(r"[0-9]+", value)))


def deadlock_edges(value):
    # Split on separators followed by a connection pair. Commas within quoted
    # lock values are part of the resource, even when followed by numbers.
    parts = re.split(r"""("[^"]*"|'[^']*')""", value)
    segments = [""]
    for index, part in enumerate(parts):
        if index % 2:
            segments[-1] += part
            continue
        chunks = re.split(r"[,;\r\n]+(?=\s*[0-9]+\s+[0-9]+)", part)
        segments[-1] += chunks[0]
        segments.extend(chunks[1:])
    edges = []
    for segment in segments:
        match = re.match(r"\s*([0-9]+)\s+([0-9]+)\s*(.*)", segment, re.DOTALL)
        if match:
            waiter, blocker, resource = match.groups()
            edges.append({"waiter": int(waiter), "blocker": int(blocker), "resource": resource.strip()})
    return edges


def serialize(row):
    completed = journal_time(row["event_us"])
    duration = row["duration_sec"]
    started = completed - timedelta(seconds=duration) if duration > 0 else None
    edges = deadlock_edges(row["deadlockConnectionIntersections"])
    return {
        **row,
        "event_us": str(row["event_us"]),
        "line_number": str(row["line_number"]),
        "recorded_at": completed.isoformat(timespec="microseconds"),
        "started_at": started.isoformat(timespec="microseconds") if started else None,
        "duration_sec": duration if started else None,
        "blocker_ids": blocker_ids(row["waitConnections"]),
        "deadlock_edges": edges,
    }


def read_events(client, table, kind, start, end, offset, limit, order_by="recorded_at", order_dir="desc"):
    wait_filter = f"AND {WAIT_CONDITION}" if kind == "waits" else ""
    base = f"""
        SELECT {EVENT_COLUMNS}
        FROM log_1c.{{table:Identifier}}
        PREWHERE timestamp >= fromUnixTimestamp64Micro({{start:Int64}})
             AND timestamp < fromUnixTimestamp64Micro({{end:Int64}})
             AND event_name = {{event_name:String}}
        WHERE 1 {wait_filter}
    """
    field = EVENT_SORT_FIELDS[order_by]
    direction = {"asc": "ASC", "desc": "DESC"}[order_dir]
    if order_by == "waiter":
        # Sorted copies must use the same preferred session as the default list.
        query = f"""
            SELECT * FROM ({base} ORDER BY {EVENT_ORDER} {DEDUP})
            ORDER BY {field} {direction} NULLS LAST, worker {direction}, event_us DESC, {EVENT_TIE_ORDER}
        """
    else:
        if order_by == "connections" and kind == "deadlocks":
            field = DEADLOCK_SORT
        tie_order = EVENT_TIE_ORDER if order_by == "recorded_at" else EVENT_ORDER
        order = f"{field} {direction} NULLS LAST, {tie_order}"
        query = f"{base} ORDER BY {order} {DEDUP}"
    rows = query_rows(client, table, f"""
        {query}
        LIMIT {{limit:UInt32}} OFFSET {{offset:UInt64}}
    """, {
        "start": epoch_us(start), "end": epoch_us(end), "event_name": KINDS[kind],
        "limit": limit + 1, "offset": offset,
    })
    return {"events": [serialize(row) for row in rows[:limit]], "has_more": len(rows) > limit}


def read_summary_window(client, table, window_start, window_end, start):
    return query_rows(client, table, f"""
        SELECT
            timestamp >= fromUnixTimestamp64Micro({{start:Int64}}) AS is_current,
            countIf(event_name = 'TLOCK') AS waits,
            countIf(event_name = 'TTIMEOUT') AS timeouts,
            countIf(event_name = 'TDEADLOCK') AS deadlocks,
            sumIf(duration_sec, event_name = 'TLOCK' AND duration_sec > 0) AS wait_sec
        FROM (
            SELECT event_name, timestamp, duration_sec, extract(directory_name, '[^/]+$') AS worker
            FROM log_1c.{{table:Identifier}}
            PREWHERE timestamp >= fromUnixTimestamp64Micro({{window_start:Int64}})
                 AND timestamp < fromUnixTimestamp64Micro({{window_end:Int64}})
                 AND event_name IN ('TLOCK', 'TTIMEOUT', 'TDEADLOCK')
            WHERE event_name != 'TLOCK' OR {WAIT_CONDITION}
            GROUP BY {EVENT_KEY}
        )
        GROUP BY is_current
    """, {"window_start": epoch_us(window_start), "window_end": epoch_us(window_end), "start": epoch_us(start)})


def read_summary(client, table, previous_start, start, end):
    keys = (*KINDS, "wait_sec")
    periods = ({key: 0 for key in keys}, {key: 0 for key in keys})
    window_start = previous_start
    # Each deduplication key includes the timestamp, so adjacent windows can be summed.
    while window_start < end:
        window_end = min(window_start + timedelta(days=4), end)
        for row in read_summary_window(client, table, window_start, window_end, start):
            totals = periods[row["is_current"]]
            for key in keys:
                totals[key] += row[key]
        window_start = window_end
    return periods[1], periods[0]


def read_related(client, table, event, ids, before):
    event_us = int(event["event_us"])
    if before:
        start, end = event_us - WINDOW_BEFORE_SEC * 1_000_000, event_us
        order, limit = EVENT_ORDER, 80
    else:
        start, end = event_us, event_us + WINDOW_AFTER_SEC * 1_000_000
        order, limit = EVENT_ORDER.replace("timestamp DESC", "timestamp ASC"), 40

    return query_rows(client, table, f"""
        SELECT {EVENT_COLUMNS}, {DETAIL_COLUMNS}
        FROM log_1c.{{table:Identifier}}
        PREWHERE timestamp >= fromUnixTimestamp64Micro({{start:Int64}})
             AND timestamp < fromUnixTimestamp64Micro({{end:Int64}})
             AND t_connectID IN {{ids:Array(UInt32)}}
             AND event_name IN ({RELATED_TYPES})
        WHERE p_processName = {{process:String}}
          AND (p_processName != '' OR worker = {{worker:String}})
        ORDER BY {order}
        {DEDUP}
        LIMIT {limit + 1}
    """, {"start": start, "end": end, "ids": ids, "process": event["p_processName"], "worker": event["worker"]})


def related_wait(event, timeline):
    if event["event_name"] not in ("TTIMEOUT", "TDEADLOCK") or not event["t_connectID"]:
        return None
    blockers = set(event["blocker_ids"])
    if not blockers:
        blockers = {edge["blocker"] for edge in event["deadlock_edges"] if edge["waiter"] == event["t_connectID"]}
    if not blockers:
        return None
    candidates = [
        row for row in timeline
        if row["event_name"] == "TLOCK"
        and row["t_connectID"] == event["t_connectID"]
        and row["worker"] == event["worker"]
        and row["duration_sec"] is not None
        and set(row["blocker_ids"]) == blockers
        and 0 <= int(row["event_us"]) - int(event["event_us"]) <= 100_000
        and (not row["context"] or not event["context"] or row["context"] == event["context"])
    ]
    return candidates[0] if len(candidates) == 1 else None


def read_event(client, table, event_us, directory, source, line):
    rows = query_rows(client, table, f"""
        SELECT {EVENT_COLUMNS}, {DETAIL_COLUMNS}
        FROM log_1c.{{table:Identifier}}
        PREWHERE timestamp = fromUnixTimestamp64Micro({{event_us:Int64}})
             AND event_name IN ('TLOCK', 'TTIMEOUT', 'TDEADLOCK')
        WHERE directory_name = {{directory:String}} AND source_file = {{source:String}}
          AND line_number = {{line:UInt64}}
        LIMIT 1
    """, {"event_us": event_us, "directory": directory, "source": source, "line": line})
    if not rows:
        return None

    event = serialize(rows[0])
    ids = set(event["blocker_ids"])
    if event["t_connectID"] is not None:
        ids.add(event["t_connectID"])
    for edge in event["deadlock_edges"]:
        ids.update((edge["waiter"], edge["blocker"]))
    ids = sorted(value for value in ids if 0 < value <= 2**32 - 1)

    before = read_related(client, table, event, ids, before=True) if ids else []
    after = read_related(client, table, event, ids, before=False) if ids else []
    timeline = [
        serialize(row) for row in [*reversed(before[:80]), *after[:40]]
        if (row["event_us"], row["event_name"], row["t_connectID"], row["worker"], row["waitConnections"])
        != (event_us, event["event_name"], event["t_connectID"], event["worker"], event["waitConnections"])
    ]
    return {
        "event": event,
        "participant_ids": ids,
        "related_wait": related_wait(event, timeline),
        "timeline": timeline,
        "timeline_limited": len(before) > 80 or len(after) > 40,
        "before_sec": WINDOW_BEFORE_SEC,
        "after_sec": WINDOW_AFTER_SEC,
    }
