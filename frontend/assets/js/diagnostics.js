(() => {
  const performanceView = document.body.dataset.diagnosticsView === "performance";
  const get = (id) => document.getElementById(id);
  const form = get("diagnostics-filters");
  const tbody = get("diagnostics-rows");
  const detail = get("diagnostics-detail");
  const error = get("diagnostics-error");
  const pagination = get("diagnostics-pagination");
  const prev = get("diagnostics-prev");
  const next = get("diagnostics-next");
  const pageSize = 50;
  const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 6 });
  const date = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "medium",
  });
  const fields = ["date_from", "date_to", "event_name", "min_sec"];
  if (!performanceView) fields.push("session", "connection", "user", "search");
  let system;
  let applied;
  let offset = 0;
  let listRequest;
  let summaryRequest;
  let detailRequest;
  let selected;

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function show(value) {
    return value === null || value === undefined || value === "" ? "—" : value;
  }

  function numeric(value) {
    return value == null ? "—" : number.format(value);
  }

  function eventTime(value) {
    const fraction = /\.(\d+)/.exec(value)?.[1];
    return date.format(new Date(value)) + (fraction ? "," + fraction : "");
  }

  async function fetchData(path, params, signal) {
    const response = await fetch(`/api/diagnostics/${system}/${path}?${params}`, { signal });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new Error(typeof data?.detail === "string" ? data.detail : `Ошибка загрузки (HTTP ${response.status}).`);
    }
    return data;
  }

  function closeDetail(restoreFocus = false) {
    detailRequest?.abort();
    detail.hidden = true;
    selected?.classList.remove("selected");
    if (restoreFocus) selected?.focus();
    selected = null;
  }

  async function openEvent(row, tr) {
    closeDetail();
    selected = tr;
    tr.classList.add("selected");
    detail.hidden = false;
    const target = get("diagnostics-detail-content");
    target.replaceChildren(element("p", "Загрузка…", "subtitle"));
    const request = new AbortController();
    detailRequest = request;
    const params = new URLSearchParams({
      event_us: row.event_us, event_name: row.event_name, directory: row.directory_name,
      source: row.source_file, line: row.line_number,
    });
    try {
      const record = await fetchData("event", params, request.signal);
      if (request.signal.aborted) return;
      const metadata = element("dl");
      for (const [label, value] of [
        ["Время записи", eventTime(record.timestamp)], ["Событие", record.event_name],
        ["Длительность, с", numeric(record.duration_sec)], ["Сеанс", record.sessionID],
        ["Соединение", record.t_connectID], ["Пользователь", record.usr], ["Процесс", record.p_processName],
        ["Компьютер", record.t_computerName], ["Модуль", record.module], ["Метод", record.method],
        ["Функция", record.func], ["Таблица", record.tableName], ["Каталог", record.directory_name],
        ["Файл", record.source_file], ["Строка", record.line_number],
      ]) {
        metadata.append(element("dt", label), element("dd", show(value)));
      }
      const blocks = element("div", undefined, "wms-json-grid");
      for (const [key, label] of [
        ["context", "Контекст 1С"], ["sql", "SQL"], ["sdbl", "SDBL"],
        ["exception", "Исключение"], ["description", "Описание"],
      ]) {
        if (!record[key + "_preview"]) continue;
        const section = element("section");
        section.append(element("h3", label), element("pre", record[key + "_preview"]));
        blocks.append(section);
      }
      target.replaceChildren(metadata, blocks);
      if (performanceView && (record.sessionID || record.t_connectID != null)) {
        const query = new URLSearchParams({
          system, date_from: applied.get("date_from"), date_to: applied.get("date_to"),
        });
        if (record.sessionID) query.set("session", record.sessionID);
        else query.set("connection", record.t_connectID);
        const link = element("a", record.sessionID ? "Все события сеанса" : "Все события соединения");
        link.href = `/events?${query}`;
        target.prepend(link);
      }
    } catch (failure) {
      if (!request.signal.aborted) target.replaceChildren(element("p", failure.message, "error-message"));
    }
  }

  function tableMessage(message) {
    const row = element("tr");
    const cell = element("td", message, "wms-empty");
    cell.colSpan = 7;
    row.append(cell);
    tbody.replaceChildren(row);
  }

  async function loadRows(refreshSummary = false) {
    listRequest?.abort();
    if (refreshSummary) {
      summaryRequest?.abort();
      get("performance-metrics").replaceChildren();
      get("performance-chart").hidden = true;
      if (performanceView) get("performance-status").textContent = "Загрузка показателей…";
    }
    closeDetail();
    const request = new AbortController();
    listRequest = request;
    error.hidden = true;
    prev.disabled = next.disabled = true;
    pagination.textContent = "Загрузка…";
    tableMessage("Загрузка событий…");
    const params = new URLSearchParams(applied);
    params.set("offset", offset);
    params.set("limit", pageSize);
    params.set("order_by", sort.field);
    params.set("order_dir", sort.direction);
    if (performanceView) params.set("measured", "true");
    const hasPeriod = applied.has("date_from") && applied.has("date_to");
    if (performanceView && refreshSummary && hasPeriod) loadSummary();
    try {
      const data = await fetchData("events", params, request.signal);
      if (request.signal.aborted) return;
      if (!hasPeriod) {
        for (const key of ["date_from", "date_to"]) {
          const value = data[key].slice(0, 16);
          applied.set(key, value);
          if (!form.elements[key].value) form.elements[key].value = value;
        }
      }
      if (performanceView && refreshSummary && !hasPeriod) loadSummary();
      if (!data.events.length) {
        tableMessage("За выбранный период события не найдены.");
      } else {
        const rows = document.createDocumentFragment();
        for (const row of data.events) {
          const tr = element("tr");
          tr.tabIndex = 0;
          for (const value of [
            eventTime(row.timestamp), row.event_name, numeric(row.duration_sec), row.sessionID,
            row.t_connectID, row.usr, row.operation_name,
          ]) tr.append(element("td", show(value)));
          tr.addEventListener("click", () => openEvent(row, tr));
          tr.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            openEvent(row, tr);
          });
          rows.append(tr);
        }
        tbody.replaceChildren(rows);
      }
      pagination.textContent = data.events.length ? `Строки ${offset + 1}–${offset + data.events.length}` : "Нет строк";
      prev.disabled = offset === 0;
      next.disabled = !data.has_more;
    } catch (failure) {
      if (request.signal.aborted) return;
      error.hidden = false;
      error.textContent = failure.message;
      pagination.textContent = "";
      tableMessage("События не загружены.");
      if (performanceView && refreshSummary && !hasPeriod) get("performance-status").textContent = failure.message;
    }
  }

  function renderChart(points, minutes) {
    if (!points.length) return;
    const max = Math.max(...points.map((point) => point.p95_sec));
    const first = new Date(points[0].timestamp).getTime();
    const step = minutes * 60000;
    const slots = Math.round((new Date(points.at(-1).timestamp).getTime() - first) / step) + 1;
    const bars = get("performance-bars");
    bars.style.gridTemplateColumns = `repeat(${slots}, minmax(0, 1fr))`;
    bars.replaceChildren(...points.map((point) => {
      const bar = element("span");
      bar.style.gridColumn = String(Math.round((new Date(point.timestamp).getTime() - first) / step) + 1);
      bar.style.gridRow = "1";
      bar.style.height = `${100 * point.p95_sec / max}%`;
      bar.title = `${date.format(new Date(point.timestamp))} · P95 ${numeric(point.p95_sec)} с · ${numeric(point.events)} событий`;
      return bar;
    }));
    get("performance-chart-caption").textContent =
      `Шаг ${minutes} мин · пиковый P95 ${numeric(max)} с. Наведите на столбец, чтобы увидеть значение.`;
    get("performance-axis").replaceChildren(
      element("span", date.format(new Date(first))),
      element("span", date.format(new Date(points.at(-1).timestamp))),
    );
    get("performance-chart").hidden = false;
  }

  async function loadSummary() {
    const request = new AbortController();
    summaryRequest = request;
    const status = get("performance-status");
    try {
      const { summary, timeline, bucket_minutes } = await fetchData("performance", applied, request.signal);
      if (request.signal.aborted) return;
      const cards = [
        ["Событий с длительностью", summary.events, ""], ["Средняя", summary.avg_sec, " с"],
        ["P95", summary.p95_sec, " с"], ["Максимум", summary.max_sec, " с"],
      ].map(([label, value, unit]) => {
        const card = element("article", undefined, "metric-card");
        card.append(element("div", label, "metric-label"),
                    element("strong", numeric(value) + (value == null ? "" : unit), "metric-value"));
        return card;
      });
      get("performance-metrics").replaceChildren(...cards);
      status.textContent = summary.events ? "" : "За этот период нет событий с положительной длительностью.";
      renderChart(timeline, bucket_minutes);
    } catch (failure) {
      if (!request.signal.aborted) status.textContent = failure.message;
    }
  }

  function apply() {
    if (!form.reportValidity()) return;
    system = form.elements.system.value;
    applied = new URLSearchParams();
    for (const key of fields) {
      const value = form.elements[key].value.trim();
      if (value) applied.set(key, value);
    }
    offset = 0;
    loadRows(true);
  }

  const sort = window.dashboardControls.sortHeaders(
    get("diagnostics-head"), performanceView ? "duration_sec" : "timestamp", "desc",
    () => { offset = 0; loadRows(performanceView && !applied.has("date_from")); },
  );
  for (const field of form.querySelectorAll("[data-explorer]")) field.hidden = performanceView;
  if (performanceView) {
    get("performance-summary").hidden = false;
    get("diagnostics-table-title").textContent = "События с длительностью";
  }
  const linkParams = new URLSearchParams(location.search);
  if (linkParams.get("system") === "ut") form.elements.system.value = "ut";
  for (const key of fields) {
    if (linkParams.has(key)) form.elements[key].value = linkParams.get(key);
  }
  window.dashboardControls.periodPresets(form, apply);
  form.addEventListener("submit", (event) => { event.preventDefault(); apply(); });
  form.elements.system.addEventListener("change", apply);
  get("diagnostics-close").addEventListener("click", () => closeDetail(true));
  prev.addEventListener("click", () => { offset -= pageSize; loadRows(); });
  next.addEventListener("click", () => { offset += pageSize; loadRows(); });
  apply();
})();
