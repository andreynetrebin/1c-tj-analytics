(() => {
  if (document.body.dataset.diagnosticsView !== "performance") return;

  const get = (id) => document.getElementById(id);
  const form = get("insights-filters");
  const controls = form.elements;
  const [from, to] = [controls.date_from, controls.date_to];
  const formatNumber = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
  const formatDate = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short",
  });
  const compareText = new Intl.Collator("ru", { numeric: true });
  const views = ["operations", "locks", "errors", "database"];
  let activeRequest;
  let system;
  let dates;
  let signals;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function number(value, suffix = "") {
    if (value == null) return "—";
    if (value > 0 && value < 0.001) return "< 0,001" + suffix;
    return formatNumber.format(value) + suffix;
  }

  function localInput(value) {
    return new Date(Date.parse(value) + 3 * 3600000).toISOString().slice(0, 16);
  }

  function explorerLink(label, filters, range = dates) {
    const params = new URLSearchParams({ system, date_from: range.date_from, date_to: range.date_to });
    for (const [key, value] of Object.entries(filters)) {
      if (value !== "" && value != null) params.set(key, value);
    }
    const link = el("a", label);
    link.href = `/events?${params}`;
    return link;
  }

  function renderCards(id, items) {
    get(id).replaceChildren(...items.map(([label, value, suffix]) => {
      const card = el("article", undefined, "metric-card");
      card.append(el("span", label, "metric-label"), el("strong", number(value, suffix), "metric-value"));
      return card;
    }));
  }

  function renderTable(id, rows, columns, defaultKey, direction = "desc") {
    const target = get(id);
    if (!rows.length) {
      target.replaceChildren(el("p", "За этот период данных нет.", "subtitle"));
      return;
    }
    const scroll = el("div", undefined, "table-scroll");
    const table = el("table", undefined, "wms-table insights-table");
    const heading = el("thead");
    const header = el("tr");
    for (const [key, label] of columns) {
      const th = el("th", label);
      th.scope = "col";
      th.dataset.column = key;
      header.append(th);
    }
    heading.append(header);
    const tbody = el("tbody");
    table.append(heading, tbody);
    scroll.append(table);
    target.replaceChildren(scroll);
    const sort = window.dashboardControls.sortHeaders(heading, defaultKey, direction, draw);
    draw();

    function draw() {
      const ordered = [...rows].sort((a, b) => {
        const [left, right] = [a[sort.field], b[sort.field]];
        if (left == null || right == null) return Number(left == null) - Number(right == null);
        const delta = typeof left === "number" && typeof right === "number"
          ? left - right : compareText.compare(left, right);
        return sort.direction === "asc" ? delta : -delta;
      });
      tbody.replaceChildren(...ordered.map((row) => {
        const tr = el("tr");
        for (const [key, , render] of columns) {
          const td = el("td");
          td.append(render ? render(row) : String(row[key] ?? "—"));
          tr.append(td);
        }
        return tr;
      }));
    }
  }

  function renderChart(id, points, minutes, series, suffix = "") {
    const target = get(id);
    target.replaceChildren();
    if (!points.length) return;
    const label = el("label", series.length > 1 ? "На графике " : series[0][1], "subtitle insights-chart-label");
    const select = el("select");
    for (const [key, name] of series) {
      const option = el("option", name);
      option.value = key;
      select.append(option);
    }
    if (series.length > 1) label.append(select);
    const bars = el("div", undefined, "diagnostics-bars");
    const axis = el("div", undefined, "diagnostics-axis");
    const caption = el("p", undefined, "subtitle");
    target.append(label, bars, axis, caption);
    select.addEventListener("change", draw);
    draw();

    function draw() {
      const max = Math.max(...points.map((point) => point[select.value]));
      const step = minutes * 60000;
      const first = Math.floor(Date.parse(dates.date_from) / step) * step;
      const last = Math.floor((Date.parse(dates.date_to) - 1) / step) * step;
      const slots = Math.round((last - first) / step) + 1;
      bars.style.gridTemplateColumns = `repeat(${slots}, minmax(0, 1fr))`;
      bars.replaceChildren(...points.filter((point) => point[select.value] > 0).map((point) => {
        const bar = el("span");
        const time = Date.parse(point.timestamp);
        bar.style.gridColumn = String(Math.round((time - first) / step) + 1);
        bar.style.gridRow = "1";
        bar.style.height = `${100 * point[select.value] / max}%`;
        bar.title = `${formatDate.format(time)} · ${number(point[select.value], suffix)}`;
        return bar;
      }));
      axis.replaceChildren(el("span", formatDate.format(first)), el("span", formatDate.format(last)));
      caption.textContent = `Шаг ${minutes} мин · пик ${number(max, suffix)}`;
    }
  }

  function renderAlerts() {
    const target = get("insights-alerts");
    const note = get("insights-alert-note");
    note.textContent = dates
      ? `Оценка на ${formatDate.format(Date.parse(dates.date_to))} по Москве. Рост исключений — от 3 записей и более чем вдвое за 30 минут.`
      : "Сигналы рассчитываются на конец выбранного периода.";
    const items = [];
    function add(label, text, kind) {
      const item = el("li", undefined, "insights-alert " + kind);
      item.append(el("strong", label), el("span", text));
      items.push(item);
    }
    const { locks, errors } = signals;
    if (locks?.deadlocks) add("Взаимоблокировки", `${number(locks.deadlocks)} за выбранный период`, "danger");
    if (locks?.timeouts) add("Тайм-ауты блокировок", `${number(locks.timeouts)} за выбранный период`, "warning");
    if (errors && errors.last_30min >= 3 && errors.last_30min > 2 * errors.prior_30min) {
      add("Рост исключений", `${errors.prior_30min} → ${errors.last_30min} за 30 минут`, "warning");
    }
    if (locks && errors && !items.length) add("Сигналов за выбранный период нет", "", "neutral");
    else if (!locks || !errors) {
      add(signals.failed ? "Сигналы рассчитаны частично" : "Расчёт сигналов…", "", "neutral");
    }
    target.replaceChildren(...items);
  }

  function renderOperations(data) {
    const { summary, operations, timeline, target_sec: target } = data;
    const [p50, p95, p99] = summary.percentiles ?? [];
    renderCards("insights-operation-cards", [
      ["Вызовы CALL", summary.calls ?? 0], ["P50", p50, " с"], ["P95", p95, " с"],
      ["P99", p99, " с"], [`Apdex · T ${number(target, " с")}`, summary.apdex],
    ]);
    renderChart("insights-call-chart", timeline, data.bucket_minutes, [["p95_sec", "Динамика P95 вызовов"]], " с");
    const rows = operations.map((row) => ({
      ...row, p50: row.percentiles[0], p95: row.percentiles[1], p99: row.percentiles[2],
      status: row.percentiles[1] > 4 * target ? 2 : row.percentiles[1] > target ? 1 : 0,
    }));
    renderTable("insights-operation-table", rows, [
      ["operation", "Операция", (row) => explorerLink(row.operation, {
        family: "calls", event_name: "CALL", operation: row.operation,
      })],
      ["calls", "Вызовы", (row) => number(row.calls)],
      ["p50", "P50, с", (row) => number(row.p50)], ["p95", "P95, с", (row) => number(row.p95)],
      ["p99", "P99, с", (row) => number(row.p99)], ["apdex", "Apdex", (row) => number(row.apdex)],
      ["total_sec", "Сумма длительностей, с", (row) => number(row.total_sec)],
      ["status", "По P95", (row) => el("span", ["Норма", "Задержка", "Выше 4T"][row.status],
        "wms-status " + ["ok", "warning", "danger"][row.status])],
    ], "total_sec");
    const resource = get("insights-resources");
    resource.hidden = summary.memory_peak == null && !summary.cpu_samples;
    resource.textContent = [
      summary.cpu_samples ? `CPUTime по вызовам с замером: ${number(summary.cpu_sec, " с")} (${number(summary.cpu_samples)} записей)` : "",
      summary.memory_peak != null ? `Максимум MemoryPeak: ${number(summary.memory_peak / 1048576, " МиБ")}` : "",
    ].filter(Boolean).join(" · ");
  }

  function renderLocks(data) {
    signals.locks = data.summary;
    const { lock_count, waits, lock_wait_sec, timeouts, deadlocks } = data.summary;
    renderCards("insights-lock-cards", [
      ["Записи TLOCK", lock_count], ["Ожидания", waits], ["Суммарное ожидание", lock_wait_sec, " с"],
      ["Тайм-ауты", timeouts], ["Взаимоблокировки", deadlocks],
    ]);
    renderChart("insights-lock-chart", data.timeline, 60, [
      ["waits", "Ожидания"], ["timeouts", "Тайм-ауты"], ["deadlocks", "Взаимоблокировки"],
      ["lock_count", "Все записи TLOCK"],
    ]);
    renderAlerts();
  }

  function renderErrors(data) {
    signals.errors = data.summary;
    const { errors, last_30min, last_day } = data.summary;
    renderCards("insights-error-cards", [
      ["За выбранный период", errors], ["За 30 минут до конца периода", last_30min],
      ["За 24 часа до конца периода", last_day],
    ]);
    renderChart("insights-error-chart", data.timeline, 60, [["errors", "Исключения по часам"]]);
    const count = ["errors", "Исключения", (row) => number(row.errors)];
    renderTable("insights-error-categories", data.categories, [
      ["category", "Категория", (row) => explorerLink(row.category, { family: "errors", error_category: row.category })], count,
    ], "errors");
    renderTable("insights-error-users", data.users, [
      ["user", "Пользователь", (row) => explorerLink(row.user, { family: "errors", user: row.user })], count,
    ], "errors");
    renderTable("insights-error-sessions", data.sessions.map((row) => ({
      ...row, id: row.session || `Соед. ${row.connection}`,
    })), [
      ["id", "Сеанс / соединение", (row) => explorerLink(row.id, {
        family: "signals", session: row.session, connection: row.session ? null : row.connection, worker: row.worker,
      })],
      ["worker", "Процесс"], count,
    ], "errors");
    renderAlerts();
  }

  function renderDatabase({ events }) {
    const end = Date.parse(dates.date_to);
    const range = { date_from: new Date(end - 86400000).toISOString(), date_to: dates.date_to };
    renderTable("insights-db-table", events, [
      ["timestamp", "Время", (row) => explorerLink(formatDate.format(Date.parse(row.timestamp)), {
        family: "database", event_us: row.event_us, event_name: row.event_name, directory: row.directory_name,
        source: row.source_file, line: row.line_number,
      }, range)],
      ["event_name", "Событие"], ["duration_sec", "Длительность, с", (row) => number(row.duration_sec)],
      ["usr", "Пользователь", (row) => row.usr || "—"], ["sessionID", "Сеанс", (row) => row.sessionID || "—"],
      ["dbpid", "DBPID"], ["query_preview", "Запрос", (row) => row.query_preview || "Текст отсутствует"],
    ], "duration_sec");
  }

  const renderers = { operations: renderOperations, locks: renderLocks, errors: renderErrors, database: renderDatabase };

  async function load(view, params, request) {
    const status = get(`insights-${view}-status`);
    try {
      const args = new URLSearchParams(params);
      args.set("view", view);
      const response = await fetch(`/api/diagnostics/${system}/performance?${args}`, { signal: request.signal });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) {
        throw new Error(typeof data?.detail === "string" ? data.detail : `Ошибка загрузки (HTTP ${response.status}).`);
      }
      if (request.signal.aborted) return null;
      if (!dates) {
        dates = { date_from: data.date_from, date_to: data.date_to };
        if (controls.auto.checked || (!from.value && !to.value)) {
          from.value = localInput(data.date_from);
          to.value = localInput(data.date_to);
        }
      }
      status.textContent = "";
      renderers[view](data);
      return data;
    } catch (error) {
      if (request.signal.aborted) return null;
      status.textContent = error.message;
      if (view === "locks" || view === "errors") {
        signals.failed = true;
        renderAlerts();
      }
      return null;
    }
  }

  async function apply() {
    if (!form.reportValidity()) return;
    const focus = [...new Set(controls.focus.value.split(";").map((value) => value.trim()).filter(Boolean))];
    if (focus.length > 7 || focus.some((value) => value.length > 512)) {
      controls.focus.setCustomValidity("Укажите до 7 операций длиной до 512 символов каждая.");
      controls.focus.reportValidity();
      return;
    }
    activeRequest?.abort();
    const request = new AbortController();
    activeRequest = request;
    system = controls.system.value;
    dates = undefined;
    signals = {};
    get("insights-resources").hidden = true;
    for (const node of document.querySelectorAll(".insights-panel .insights-chart, .insights-panel .insights-metrics, .insights-panel [id$=-table], .insights-rankings [id]")) {
      node.replaceChildren();
    }
    for (const view of views) get(`insights-${view}-status`).textContent = "Загрузка…";
    renderAlerts();
    const params = new URLSearchParams();
    if (!controls.auto.checked) {
      if (from.value) params.set("date_from", from.value);
      if (to.value) params.set("date_to", to.value);
    }
    const operationParams = new URLSearchParams(params);
    operationParams.set("target_sec", controls.target.value);
    for (const value of focus) operationParams.append("focus", value);

    if (params.has("date_from") && params.has("date_to")) {
      load("operations", operationParams, request);
      for (const view of views.slice(1)) load(view, params, request);
      return;
    }
    // A single response fixes the default period for all panels.
    const reference = await load("operations", operationParams, request);
    if (request.signal.aborted) return;
    if (!reference && !params.has("date_from") && !params.has("date_to")) {
      const fallback = await load("errors", params, request);
      if (request.signal.aborted) return;
      if (fallback) {
        for (const view of ["locks", "database"]) load(view, new URLSearchParams(dates), request);
        return;
      }
    }
    if (!reference) {
      for (const view of views.slice(1)) get(`insights-${view}-status`).textContent = "Проверьте период и доступность данных.";
      signals.failed = true;
      renderAlerts();
      return;
    }
    for (const view of views.slice(1)) load(view, new URLSearchParams(dates), request);
  }

  controls.focus.addEventListener("input", () => controls.focus.setCustomValidity(""));
  window.dashboardControls.periodPresets(form, () => { controls.auto.checked = false; apply(); });
  for (const input of [from, to]) input.addEventListener("input", () => { controls.auto.checked = false; });
  form.addEventListener("submit", (event) => { event.preventDefault(); apply(); });
  controls.system.addEventListener("change", apply);
  controls.auto.addEventListener("change", apply);
  setInterval(() => {
    if (controls.auto.checked && !document.hidden) apply();
  }, 60000);
  get("insights").hidden = false;
  apply();
})();
