(() => {
  const api = document.body.dataset.locksApi;
  const { eventWindow, link, moscowInput, pageActions } = window.analysisControls;
  const incoming = new URLSearchParams(location.search);
  const pageSize = 50;
  const kinds = {
    waits: ["Ожидания блокировок", "TLOCK с указанным блокирующим соединением."],
    timeouts: ["Тайм-ауты блокировок", "TTIMEOUT. Если длительность записана в связанном TLOCK, она показана в деталях."],
    deadlocks: ["Взаимоблокировки", "TDEADLOCK. Откройте событие, чтобы увидеть участников и хронологию."],
  };
  const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
  const secondsFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 6 });
  const signed = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
  const percent = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1, signDisplay: "exceptZero", style: "percent" });
  const kpis = {
    waits: ["Ожидания", ""],
    timeouts: ["Тайм-ауты", ""],
    deadlocks: ["Взаимоблокировки", ""],
    wait_sec: ["Суммарное время ожидания", " с"],
  };
  const byId = (id) => document.getElementById(id);
  const form = byId("locks-period");
  const rows = byId("locks-rows");
  const prev = byId("locks-prev");
  const next = byId("locks-next");
  const error = byId("locks-error");
  const page = byId("locks-page");
  const inspector = byId("locks-detail");
  const detailTitle = byId("locks-detail-title");
  const detail = byId("locks-detail-content");
  const kpiCards = byId("locks-kpi-cards");
  const kpiPeriod = byId("locks-kpi-period");
  const kpiError = byId("locks-kpi-error");
  const rankingBodies = { victims: byId("locks-victims"), blockers: byId("locks-blockers") };
  const rankingRows = { victims: [], blockers: [] };
  const rankingSorts = Object.fromEntries(Object.entries(rankingBodies).map(([role, body]) => [
    role, dashboardControls.sortHeaders(body.closest("table").tHead, "waits", "desc", () => renderRanking(role)),
  ]));
  const rankingCollator = new Intl.Collator("ru", { numeric: true });
  const types = [...document.querySelectorAll("[data-kind]")];
  const sortButtons = [...document.querySelectorAll("[data-lock-sort]")];
  let kind = "waits";
  let orderBy = "recorded_at";
  let orderDir = "desc";
  let offset = 0;
  let period = {};
  let filters = {};
  let appliedList;
  let listRequest;
  let detailRequest;
  let selectedTrigger;
  let summaryRequest;
  let summaryKey;

  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  function time(value) {
    if (!value) return "—";
    const [year, month, day] = value.slice(0, 10).split("-");
    return `${day}.${month}.${year} ${value.slice(11, 26).replace(".", ",")}`;
  }

  function duration(seconds, unit = " с") {
    return seconds == null ? "—" : `${secondsFormat.format(seconds)}${unit}`;
  }

  function actor(event) {
    return [
      event.sessionID && `Сеанс ${event.sessionID}`,
      event.t_connectID != null && `соед. ${event.t_connectID}`,
      event.worker || event.processID || event.p_processName,
    ].filter(Boolean).join(" · ") || "—";
  }

  function involved(event) {
    return [...new Set([
      event.t_connectID, ...event.blocker_ids,
      ...event.deadlock_edges.flatMap(({ waiter, blocker }) => [waiter, blocker]),
    ].filter((value) => value != null))];
  }

  async function get(path, params, signal) {
    const response = await fetch(`${path}?${new URLSearchParams(params)}`, { signal });
    const body = await response.json();
    if (!response.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Ошибка запроса.");
    return body;
  }

  function listMessage(message) {
    const row = node("tr");
    const cell = node("td", message, "wms-empty");
    cell.colSpan = 5;
    row.append(cell);
    rows.replaceChildren(row);
  }

  function renderRow(event) {
    const row = node("tr", undefined, "locks-event-row");
    const connections = kind === "deadlocks" ? involved(event) : event.blocker_ids;
    const recordedAt = time(event.recorded_at);
    const trigger = node("button", recordedAt, "locks-event-trigger");
    trigger.type = "button";
    trigger.setAttribute("aria-label", `Детали ${event.event_name}, ${recordedAt}`);
    trigger.setAttribute("aria-controls", "locks-detail");
    trigger.setAttribute("aria-expanded", "false");
    const timeCell = node("td");
    timeCell.append(trigger);
    row.append(timeCell);
    for (const value of [
      time(event.started_at), duration(event.duration_sec, ""),
      actor(event),
    ]) row.append(node("td", value));
    const connectionsCell = node("td");
    if (kind === "waits" && connections.length) {
      const buttons = node("span", undefined, "locks-connection-links");
      for (const id of connections) {
        if (id < 1 || id > 0xffffffff) {
          buttons.append(node("span", id));
          continue;
        }
        const button = node("button", id, "locks-event-trigger");
        button.type = "button";
        button.setAttribute("aria-label", `Сведения о захватчике ${id}`);
        button.setAttribute("aria-controls", "locks-detail");
        button.setAttribute("aria-expanded", "false");
        button.addEventListener("click", (click) => {
          click.stopPropagation();
          openEvent(event, button, click.detail === 0, id);
        });
        buttons.append(button);
      }
      connectionsCell.append(buttons);
    } else {
      connectionsCell.textContent = connections.join(", ") || "—";
    }
    row.append(connectionsCell);
    row.addEventListener("click", (click) => openEvent(event, trigger, click.detail === 0));
    return row;
  }

  function renderSummary(data) {
    const previousFrom = time(data.previous_date_from.slice(0, 16));
    const previousTo = time(data.previous_date_to.slice(0, 16));
    kpiPeriod.textContent = `Сравнение с периодом ${previousFrom} — ${previousTo} (МСК)`;
    kpiCards.replaceChildren(...Object.entries(kpis).map(([key, [label, unit]]) => {
      const { value, previous, delta, delta_pct: change } = data.metrics[key];
      const tone = delta > 0 ? "bad" : delta < 0 ? "good" : "neutral";
      const comparison = delta === 0 ? "Без изменений" : `${signed.format(delta)}${unit}`;
      const relative = change != null && delta !== 0 ? ` (${percent.format(change / 100)})` : "";
      const card = node("article", undefined, "metric-card");
      card.append(
        node("span", label, "metric-label"),
        node("strong", `${number.format(value)}${unit}`, "metric-value"),
        node("span", `${comparison}${relative}`, `metric-comparison ${tone}`),
        node("span", `Было ${number.format(previous)}${unit}`, "metric-hint"),
      );
      return card;
    }));
    for (const role of Object.keys(rankingBodies)) {
      rankingRows[role] = data.rankings[role];
      renderRanking(role);
    }
  }

  function renderRanking(role) {
    const body = rankingBodies[role];
    const { field, direction } = rankingSorts[role];
    const value = (item) => field === "resource" ? item.resource?.text : item[field];
    const entries = [...rankingRows[role]].sort((a, b) => {
      const left = value(a), right = value(b);
      if (left == null || right == null) return Number(left == null) - Number(right == null);
      const comparison = typeof left === "number" ? left - right : rankingCollator.compare(left, right);
      return direction === "asc" ? comparison : -comparison;
    });
    if (!entries.length) return;
    body.replaceChildren(...entries.map((item) => {
      const row = node("tr");
      const connection = node("td", String(item.connection_id));
      if (item.scope) connection.append(node("small", item.scope));
      row.append(
        connection, node("td", number.format(item.waits)), node("td", duration(item.wait_sec, "")),
        node("td", duration(item.avg_wait_sec, "")), node("td", duration(item.max_wait_sec, "")),
        rankingResource(item.resource, role),
      );
      return row;
    }));
  }

  function rankingResource(resource, role) {
    const cell = node("td", undefined, "locks-ranking-resource");
    if (!resource) {
      cell.textContent = "Нет в ТЖ";
      return cell;
    }
    const text = resource.text;
    const preview = text.replace(/\s+/g, " ").trim();
    if (preview.length > 84 || text.includes("\n")) {
      const label = preview.length > 84 ? preview.slice(0, 84) + "…" : preview;
      cell.append(detailsBlock(label, node("pre", text)));
    } else {
      cell.textContent = text;
    }
    if (role === "blockers") {
      cell.append(node("small", resource.source === "blocker" ? "Запись TLOCK захватчика" : "По записи ожидания"));
    }
    return cell;
  }

  function rankingMessage(body, message) {
    const row = node("tr");
    const cell = node("td", message, "subtitle");
    cell.colSpan = 6;
    row.append(cell);
    body.replaceChildren(row);
  }

  async function loadSummary() {
    if (!period.date_from || !period.date_to) return;
    const key = new URLSearchParams(period).toString();
    if (key === summaryKey) return;
    summaryKey = key;
    summaryRequest?.abort();
    const request = new AbortController();
    summaryRequest = request;
    kpiPeriod.textContent = "Загрузка показателей…";
    kpiCards.replaceChildren();
    kpiError.hidden = true;
    for (const [role, body] of Object.entries(rankingBodies)) {
      rankingRows[role] = [];
      rankingMessage(body, "Загрузка…");
    }
    try {
      const summary = await get(`${api}/summary`, period, request.signal);
      if (!request.signal.aborted) {
        renderSummary(summary);
        for (const [role, body] of Object.entries(rankingBodies)) {
          if (!rankingRows[role].length) rankingMessage(body, "За выбранный период нет данных.");
        }
      }
    } catch (failure) {
      if (request.signal.aborted) return;
      summaryKey = undefined;
      kpiPeriod.textContent = "";
      kpiError.textContent = failure.message;
      kpiError.hidden = false;
      for (const body of Object.values(rankingBodies)) rankingMessage(body, "Данные недоступны.");
    }
  }

  async function load(initialRecord) {
    listRequest?.abort();
    resetDetail();
    const request = new AbortController();
    listRequest = request;
    prev.disabled = next.disabled = true;
    page.textContent = "";
    error.hidden = true;
    listMessage("Загрузка…");
    const [title, caption] = kinds[kind];
    byId("locks-heading").textContent = title;
    byId("locks-caption").textContent = caption;
    byId("locks-connections-heading").textContent = kind === "deadlocks" ? "Участники · соединения" : "Блокирует · соединение";
    try {
      const result = await get(api, {
        ...period, ...filters, kind, offset, limit: pageSize, order_by: orderBy, order_dir: orderDir,
      }, request.signal);
      if (request.signal.aborted) return;
      if (!period.date_from) {
        period = { date_from: moscowInput(result.date_from), date_to: moscowInput(result.date_to) };
        form.elements.date_from.value = period.date_from;
        form.elements.date_to.value = period.date_to;
      }
      appliedList = { ...period, ...filters, kind, order_by: orderBy, order_dir: orderDir };
      byId("locks-filter-note").hidden = !Object.keys(filters).length;
      loadSummary();
      if (result.events.length) {
        rows.replaceChildren(...result.events.map(renderRow));
        page.textContent = `Строки ${offset + 1}–${offset + result.events.length}`;
      } else {
        listMessage("За выбранный период события не найдены.");
      }
      next.disabled = !result.has_more;
      if (initialRecord) openEvent(initialRecord, null, false);
    } catch (failure) {
      if (request.signal.aborted) return;
      error.hidden = false;
      error.textContent = failure.message;
      listMessage("Данные недоступны.");
    }
    if (!request.signal.aborted) prev.disabled = offset === 0;
  }

  function labeledValues(values) {
    const info = node("dl", undefined, "locks-values");
    for (const [label, value] of values) {
      if (value == null || value === "") continue;
      info.append(node("dt", label), node("dd", value));
    }
    return info;
  }

  function resourcePreview(value) {
    if (!value) return value;
    const maxLength = 280;
    const maxLines = 4;
    const lines = value.slice(0, maxLength).split(/\r?\n/);
    if (value.length <= maxLength && lines.length <= maxLines) return value;
    return lines.slice(0, maxLines).join("\n").trimEnd() + "…";
  }

  function eventFields(event) {
    return labeledValues([
      ["Инфобаза", event.p_processName],
      ["Процесс", [event.worker, event.processID, event.pid && `PID ${event.pid}`].filter(Boolean).join(" · ")],
      ["Компьютер", event.t_computerName],
      ["Пользователь", event.usr],
      ["Ресурс", resourcePreview(event.locks || event.tableName)],
      ["Операция", [event.module, event.method, event.func].filter(Boolean).join(" · ")],
      ["Контекст 1С", event.context],
      ["SQL", event.sql],
      ["SDBL", event.sdbl],
      ["Описание", event.description],
      ["WaitConnections", event.waitConnections],
      ["DeadlockConnectionIntersections", resourcePreview(event.deadlockConnectionIntersections)],
      ["Источник", `${event.directory_name}/${event.source_file}, строка ${event.line_number}`],
    ]);
  }

  function timing(event, timingEvent = event) {
    return labeledValues([
      ["Время записи", time(event.recorded_at)],
      ["Начало ожидания", time(timingEvent.started_at)],
      ["Длительность ожидания", duration(timingEvent.duration_sec)],
      ["Ожидает", actor(event)],
    ]);
  }

  function participantList(data) {
    const heading = node("h3", data.event.event_name === "TDEADLOCK" ? "Участники" : "Блокирующие соединения");
    const list = node("ul", undefined, "locks-participants");
    const isDeadlock = data.event.event_name === "TDEADLOCK";
    const ids = isDeadlock ? data.participant_ids : data.event.blocker_ids;
    for (const id of ids) {
      const matches = [data.event, ...data.timeline].filter((row) => row.t_connectID === id);
      const sessions = new Set(matches.map((row) => row.sessionID).filter(Boolean));
      const workers = new Set(matches.map((row) => row.worker).filter(Boolean));
      const name = [
        `Соединение ${id}`,
        sessions.size === 1 && `сеанс ${[...sessions][0]}`,
        workers.size && [...workers].join(", "),
      ].filter(Boolean).join(" · ");
      list.append(node("li", name));
    }
    return [heading, ids.length ? list : node("p", "Соединения не указаны в журнале.")];
  }

  function detailsBlock(summary, content) {
    const block = node("details");
    block.append(node("summary", summary), content);
    return block;
  }

  function timelineList(events, selectedEvent) {
    const timeline = node("ol", undefined, "locks-timeline");
    for (const item of [...events].sort((a, b) => Number(a.event_us) - Number(b.event_us))) {
      const selected = item === selectedEvent;
      const entry = node("li", undefined, selected ? "locks-current-event" : "");
      const summary = `${time(item.recorded_at)} · ${item.event_name} · ${actor(item)}${selected ? " · выбранное событие" : ""}`;
      const fields = node("div");
      fields.append(labeledValues([
        ["Начало события", item.started_at && time(item.started_at)],
        ["Длительность события", item.duration_sec != null ? duration(item.duration_sec) : ""],
      ]), eventFields(item));
      entry.append(detailsBlock(summary, fields));
      timeline.append(entry);
    }
    return timeline;
  }

  function timelineCaption(data) {
    const suffix = data.timeline_limited ? " Показаны ближайшие записи." : "";
    return node("p", `За ${data.before_sec} с до выбранной записи и ${data.after_sec} с после неё.${suffix}`, "subtitle");
  }

  function tsdLinks(event, kind, session = event.sessionID, connection = event.t_connectID) {
    if (api !== "/api/wms/locks") return [];
    const range = eventWindow(event.started_at, event.recorded_at);
    if (!range) return [];
    const params = {
      ...range, lock_kind: kind, lock_event_us: event.event_us, lock_directory: event.directory_name,
      lock_source: event.source_file, lock_line: event.line_number,
    };
    if (session) params.session_id = session;
    else if (connection > 0) params.connection_id = connection;
    const label = session ? "по сеансу" : connection > 0 ? "по соединению" : "по времени · предполагаемая связь";
    const links = node("div", undefined, "wms-detail-links");
    links.append(link("/wms_tsd", params, "Запросы ТСД " + label));
    return [links];
  }

  function renderDetail(data) {
    const event = data.event;
    const linked = data.related_wait;
    const content = [...tsdLinks(event, kind), timing(event, linked || event), eventFields(event), ...participantList(data)];
    if (event.deadlock_edges.length) {
      const edges = node("ul", undefined, "locks-participants");
      for (const edge of event.deadlock_edges) {
        const resource = resourcePreview(edge.resource);
        edges.append(node("li", `${edge.waiter} ожидает ${edge.blocker}${resource ? ` · ${resource}` : ""}`));
      }
      content.push(node("h3", "Связи ожидания из журнала"), edges);
    }
    if (linked) {
      const wait = node("div");
      wait.append(timing(linked), eventFields(linked));
      content.push(detailsBlock("Источник длительности ожидания · связанный TLOCK", wait));
    }

    content.push(node("h3", "Хронология по соединениям"));
    content.push(timelineCaption(data));
    if (!data.timeline.length) content.push(node("p", "Связанных записей в этом интервале нет."));
    detail.replaceChildren(...content, timelineList([...data.timeline, event], event));
  }

  function renderBlocker(data) {
    const observed = (field) => [...new Set(data.events.map((event) => event[field]).filter(Boolean))].join(", ");
    const wait = node("div");
    wait.append(timing(data.wait), eventFields(data.wait));
    const sessions = [...new Set(data.events.map((event) => event.sessionID).filter(Boolean))];
    const content = [
      ...tsdLinks(data.wait, kind, sessions.length === 1 ? sessions[0] : "", data.blocker_id),
      labeledValues([
        ["Соединение", data.blocker_id],
        ["Инфобаза", data.wait.p_processName],
        ["Сеансы в журнале", observed("sessionID")],
        ["Пользователи", observed("usr")],
        ["Компьютеры", observed("t_computerName")],
        ["Рабочие процессы", observed("worker")],
      ]),
      detailsBlock("Ожидание, в котором указан захватчик", wait),
      node("h3", "События захватчика"),
      timelineCaption(data),
    ];
    content.push(data.events.length ? timelineList(data.events) : node("p", "События этого соединения за интервал не найдены."));
    detail.replaceChildren(...content);
  }

  function clearSelection() {
    if (selectedTrigger) {
      selectedTrigger.closest("tr").classList.remove("selected");
      selectedTrigger.setAttribute("aria-expanded", "false");
      selectedTrigger = undefined;
    }
  }

  function resetDetail() {
    detailRequest?.abort();
    clearSelection();
    detailTitle.textContent = "Детали события";
    detail.replaceChildren(node("p", "Выберите строку таблицы.", "subtitle"));
  }

  async function openEvent(event, trigger, keyboard, blockerId = null) {
    detailRequest?.abort();
    const request = new AbortController();
    detailRequest = request;
    clearSelection();
    selectedTrigger = trigger;
    trigger?.closest("tr").classList.add("selected");
    trigger?.setAttribute("aria-expanded", "true");
    inspector.hidden = false;
    detailTitle.textContent = blockerId === null ? `Детали ${event.event_name}` : `Захватчик · соединение ${blockerId}`;
    detail.replaceChildren(node("p", "Загрузка…"));
    detail.scrollTop = 0;
    if (keyboard || window.matchMedia("(max-width: 1100px)").matches) detailTitle.focus();
    try {
      const params = {
        event_us: event.event_us, directory: event.directory_name,
        source: event.source_file, line: event.line_number,
      };
      if (blockerId !== null) params.blocker_id = blockerId;
      const data = await get(`${api}/event`, params, request.signal);
      if (!request.signal.aborted) {
        if (blockerId === null) renderDetail(data);
        else renderBlocker(data);
      }
    } catch (failure) {
      if (!request.signal.aborted) detail.replaceChildren(node("p", failure.message, "error-message"));
    }
  }

  function readForm() {
    const { date_from, date_to, ...fields } = Object.fromEntries(new FormData(form));
    period = { date_from, date_to };
    filters = Object.fromEntries(Object.entries(fields).filter(([, value]) => value.trim()));
  }

  function applyPeriod() {
    if (!form.reportValidity()) return;
    readForm();
    offset = 0;
    summaryKey = undefined;
    loadSummary();
    load();
  }
  dashboardControls.periodPresets(form, applyPeriod);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    applyPeriod();
  });
  for (const button of types) {
    button.addEventListener("click", () => {
      kind = button.dataset.kind;
      offset = 0;
      for (const option of types) {
        const active = option === button;
        option.classList.toggle("active", active);
        option.setAttribute("aria-pressed", active);
      }
      load();
    });
  }
  for (const button of sortButtons) {
    button.addEventListener("click", () => {
      const field = button.dataset.lockSort;
      if (field === orderBy) {
        orderDir = orderDir === "asc" ? "desc" : "asc";
      } else {
        orderBy = field;
        orderDir = field === "duration_sec" ? "desc" : "asc";
      }
      for (const option of sortButtons) {
        const heading = option.closest("th");
        const indicator = option.querySelector(".sort-indicator");
        if (option === button) {
          heading.setAttribute("aria-sort", orderDir === "asc" ? "ascending" : "descending");
          indicator.textContent = orderDir === "asc" ? "▲" : "▼";
        } else {
          heading.removeAttribute("aria-sort");
          indicator.textContent = "↕";
        }
      }
      offset = 0;
      load();
    });
  }
  prev.addEventListener("click", () => { offset -= pageSize; load(); });
  next.addEventListener("click", () => { offset += pageSize; load(); });
  byId("locks-detail-close").addEventListener("click", () => {
    const trigger = selectedTrigger;
    resetDetail();
    inspector.hidden = true;
    (trigger || rows.querySelector(".locks-event-trigger") || types.find((button) => button.classList.contains("active"))).focus();
  });
  byId("locks-refresh").addEventListener("click", applyPeriod);
  pageActions("locks-export", "locks-export-status", "tech-locks.csv", [
    ["Событие", "event_name"], ["Время записи", "recorded_at"], ["Начало ожидания", "started_at"],
    ["Длительность, с", "duration_sec"], ["Сеанс", "sessionID"], ["Соединение", "t_connectID"],
    ["Блокируют", (event) => involved(event).join(", ")], ["Рабочий процесс", "worker"],
    ["Файл", "source_file"], ["Строка", "line_number"],
  ], () => {
    if (!appliedList) throw new Error("Сначала загрузите результаты.");
    const params = { ...appliedList };
    return async (offset, signal) => {
      const data = await get(api, { ...params, limit: 100, offset }, signal);
      return { rows: data.events, more: data.has_more };
    };
  });

  for (const key of ["date_from", "date_to", "session", "connection", "min_sec"]) {
    if (!incoming.has(key)) continue;
    const value = incoming.get(key);
    form.elements[key].value = key.startsWith("date_") ? moscowInput(value) : value;
  }
  if (Object.hasOwn(kinds, incoming.get("lock_kind"))) {
    kind = incoming.get("lock_kind");
    for (const button of types) {
      const active = button.dataset.kind === kind;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active);
    }
  }
  if (incoming.has("source_row_id")) {
    const origin = byId("locks-origin");
    origin.append(document.createTextNode(incoming.has("session") || incoming.has("connection")
      ? "Поиск блокировок от запроса ТСД по идентификатору и времени. "
      : "Предполагаемая связь с запросом ТСД по времени. "), link("/wms_tsd", {
      date_from: incoming.get("date_from"), date_to: incoming.get("date_to"),
      request_id: incoming.get("source_request_id"), pair_row: incoming.get("source_row_id"),
    }, "Вернуться к исходному запросу ТСД"));
    origin.hidden = false;
  }
  if (form.elements.date_from.value && form.elements.date_to.value) readForm();
  const keys = ["lock_event_us", "lock_directory", "lock_source", "lock_line"];
  const initial = keys.every((key) => incoming.has(key)) ? {
    event_us: incoming.get(keys[0]), directory_name: incoming.get(keys[1]),
    source_file: incoming.get(keys[2]), line_number: incoming.get(keys[3]),
    event_name: { waits: "TLOCK", timeouts: "TTIMEOUT", deadlocks: "TDEADLOCK" }[kind],
  } : undefined;
  load(initial);
})();
