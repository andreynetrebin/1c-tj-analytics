(() => {
  if (document.body.dataset.diagnosticsView !== "events") return;

  const get = (id) => document.getElementById(id);
  const { moscowInput, pageActions } = window.analysisControls;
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
  const fields = ["date_from", "date_to", "family", "event_name", "min_sec", "session", "connection",
    "user", "operation", "worker", "error_category", "search"];
  const linkParams = new URLSearchParams(location.search);
  const detailKeys = ["event_us", "event_name", "directory", "source", "line"];
  let system;
  let applied;
  let offset = 0;
  let listRequest;
  let detailRequest;
  let selected;

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function show(value) {
    return value == null || value === "" ? "—" : value;
  }

  function numeric(value) {
    return value == null ? "—" : number.format(value);
  }

  function eventTime(value) {
    const fraction = /\.(\d+)/.exec(value)?.[1];
    return date.format(new Date(value)) + (fraction ? "," + fraction : "");
  }

  async function fetchData(path, params, signal, sourceSystem = system) {
    const response = await fetch(`/api/diagnostics/${sourceSystem}/${path}?${params}`, { signal, cache: "no-store" });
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

  function recordParams(row) {
    return new URLSearchParams({
      event_us: row.event_us, event_name: row.event_name, directory: row.directory_name,
      source: row.source_file, line: row.line_number,
    });
  }

  function renderTrace(record) {
    const trace = record.related;
    const section = element("section", undefined, "diagnostics-trace");
    section.append(element("h3", "Соседние события"));
    if (!trace?.available) {
      section.append(element("p", trace?.error
        ? "Не удалось загрузить связанные записи."
        : "В записи нет идентификатора для поиска связанных событий.", "subtitle"));
      return section;
    }
    const bounds = `${eventTime(trace.date_from)} — ${eventTime(trace.date_to)}`;
    section.append(element("p", `${bounds} · совпадения по сеансу, соединению или потоку`, "subtitle"));
    if (trace.has_more) section.append(element("p", "Показано до 10 ближайших записей каждого типа диагностики.", "subtitle"));
    if (!trace.events.length) {
      section.append(element("p", "В этом окне совпадений нет.", "subtitle"));
      return section;
    }
    const match = { session: "сеанс", connection: "соединение", thread: "поток" };
    const list = element("ol");
    const anchorIndex = trace.events.findIndex((row) => BigInt(row.event_us) >= BigInt(record.event_us));
    const sequence = [...trace.events];
    sequence.splice(anchorIndex < 0 ? sequence.length : anchorIndex, 0, record);
    for (const row of sequence) {
      const current = row === record;
      const item = element("li", undefined, current ? "trace-anchor" : undefined);
      const label = `${row.event_name} · ${eventTime(row.timestamp)}`;
      if (current) item.append(element("strong", label + " · выбранное событие"));
      else {
        const button = element("button", label, "diagnostics-trace-link");
        button.type = "button";
        button.addEventListener("click", () => openEvent(recordParams(row), selected));
        item.append(button);
      }
      const info = [current ? "" : `совпадение: ${match[row.match]}`, row.operation_name,
        row.duration_sec > 0 ? `длительность ${numeric(row.duration_sec)} с` : "",
        row.wait_sec ? `ожидание ${numeric(row.wait_sec)} с` : ""].filter(Boolean).join(" · ");
      if (info) item.append(element("small", info));
      list.append(item);
    }
    section.append(list);
    return section;
  }

  async function openEvent(params, tr) {
    closeDetail();
    selected = tr;
    tr?.classList.add("selected");
    detail.hidden = false;
    const target = get("diagnostics-detail-content");
    target.replaceChildren(element("p", "Загрузка…", "subtitle"));
    const request = new AbortController();
    detailRequest = request;
    params.set("related", "true");
    try {
      const record = await fetchData("event", params, request.signal);
      if (request.signal.aborted) return;
      const metadata = element("dl");
      for (const [label, value] of [
        ["Время записи", eventTime(record.timestamp)], ["Событие", record.event_name],
        ["Длительность, с", numeric(record.duration_sec)], ["Ожидание, с", numeric(record.wait_sec)],
        ["Сеанс", record.sessionID], ["Соединение", record.t_connectID], ["Пользователь", record.usr],
        ["Блокирующие соединения", record.waitConnections], ["Процесс", record.p_processName],
        ["Поток", record.osThread], ["Компьютер", record.t_computerName], ["Модуль", record.module],
        ["Метод", record.method], ["Функция", record.func], ["Таблица", record.tableName],
        ["DBPID", record.dbpid], ["CPUTime, с", record.cpuTime_sec], ["MemoryPeak, байт", record.memoryPeak],
        ["Каталог", record.directory_name], ["Файл", record.source_file], ["Строка", record.line_number],
      ]) {
        if (value == null || value === "") continue;
        metadata.append(element("dt", label), element("dd", show(value)));
      }
      const blocks = element("div", undefined, "wms-json-grid");
      for (const [key, label] of [
        ["context", "Контекст 1С"], ["sql", "SQL"], ["sdbl", "SDBL"], ["locks", "Ресурс блокировки"],
        ["exception", "Исключение"], ["description", "Описание"],
      ]) {
        if (!record[key + "_preview"]) continue;
        const section = element("section");
        section.append(element("h3", label), element("pre", record[key + "_preview"]));
        blocks.append(section);
      }
      target.replaceChildren(metadata, blocks, renderTrace(record));
      if (record.sessionID || record.t_connectID > 0) {
        const query = new URLSearchParams({
          system, family: "signals", date_from: applied.get("date_from") || form.elements.date_from.value,
          date_to: applied.get("date_to") || form.elements.date_to.value,
        });
        if (record.sessionID) query.set("session", record.sessionID);
        else {
          query.set("connection", record.t_connectID);
          if (record.worker) query.set("worker", record.worker);
        }
        const link = element("a", record.sessionID ? "Лента сеанса за период" : "Лента соединения за период");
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
    cell.colSpan = get("diagnostics-head").querySelectorAll("th").length;
    row.append(cell);
    tbody.replaceChildren(row);
  }

  async function loadRows(initialRecord) {
    listRequest?.abort();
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
    try {
      const data = await fetchData("events", params, request.signal);
      if (request.signal.aborted) return;
      if (!applied.has("date_from") && !applied.has("date_to")) {
        for (const key of ["date_from", "date_to"]) {
          const value = moscowInput(data[key]);
          applied.set(key, value);
          if (!form.elements[key].value) form.elements[key].value = value;
        }
      }
      let anchor;
      if (!data.events.length) {
        tableMessage("За выбранный период события не найдены.");
      } else {
        const rows = document.createDocumentFragment();
        for (const row of data.events) {
          const tr = element("tr");
          tr.tabIndex = 0;
          for (const value of [
            eventTime(row.timestamp), row.event_name, numeric(row.duration_sec), numeric(row.wait_sec),
            row.sessionID, row.t_connectID, row.usr, row.operation_name,
          ]) tr.append(element("td", show(value)));
          tr.addEventListener("click", () => openEvent(recordParams(row), tr));
          tr.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            openEvent(recordParams(row), tr);
          });
          if (initialRecord && recordParams(row).toString() === initialRecord.toString()) anchor = tr;
          rows.append(tr);
        }
        tbody.replaceChildren(rows);
      }
      pagination.textContent = data.events.length ? `Строки ${offset + 1}–${offset + data.events.length}` : "Нет строк";
      prev.disabled = offset === 0;
      next.disabled = !data.has_more;
      if (initialRecord) openEvent(initialRecord, anchor);
    } catch (failure) {
      if (request.signal.aborted) return;
      error.hidden = false;
      error.textContent = failure.message;
      pagination.textContent = "";
      tableMessage("События не загружены.");
      if (initialRecord) openEvent(initialRecord);
    }
  }

  function apply(initialRecord) {
    if (!form.reportValidity()) return;
    system = form.elements.system.value;
    applied = new URLSearchParams();
    for (const key of fields) {
      const value = form.elements[key].value.trim();
      if (value) applied.set(key, value);
    }
    offset = 0;
    loadRows(initialRecord);
  }

  const sort = window.dashboardControls.sortHeaders(
    get("diagnostics-head"), "timestamp", linkParams.get("order") === "asc" || linkParams.has("session") ? "asc" : "desc",
    () => { offset = 0; loadRows(); },
  );
  if (linkParams.get("system") === "ut") form.elements.system.value = "ut";
  for (const key of fields) {
    if (!linkParams.has(key)) continue;
    const value = linkParams.get(key);
    form.elements[key].value = key.startsWith("date_") ? moscowInput(value) : value;
  }

  window.dashboardControls.periodPresets(form, () => apply());
  form.addEventListener("submit", (event) => { event.preventDefault(); apply(); });
  form.elements.system.addEventListener("change", () => apply());
  get("diagnostics-close").addEventListener("click", () => closeDetail(true));
  prev.addEventListener("click", () => { offset -= pageSize; loadRows(); });
  next.addEventListener("click", () => { offset += pageSize; loadRows(); });
  get("diagnostics-chronology").addEventListener("click", () => {
    if (sort.field !== "timestamp" || sort.direction !== "asc") {
      get("diagnostics-head").querySelector('[data-column="timestamp"] button').click();
    }
  });
  get("diagnostics-refresh").addEventListener("click", () => apply());
  pageActions("diagnostics-export", "diagnostics-export-status", "tech-events.csv", [
    ["Время записи", "timestamp"], ["Событие", "event_name"], ["Длительность, с", "duration_sec"],
    ["Ожидание, с", "wait_sec"], ["Сеанс", "sessionID"], ["Соединение", "t_connectID"],
    ["Пользователь", "usr"], ["Операция", "operation_name"], ["Каталог", "directory_name"],
    ["Файл", "source_file"], ["Строка", "line_number"],
  ], () => {
    if (!applied.has("date_from") || !applied.has("date_to")) throw new Error("Сначала загрузите результаты.");
    const params = new URLSearchParams(applied);
    params.set("limit", "100");
    params.set("order_by", sort.field);
    params.set("order_dir", sort.direction);
    const exportSystem = system;
    return async (offset, signal) => {
      params.set("offset", offset);
      const data = await fetchData("events", params, signal, exportSystem);
      return { rows: data.events, more: data.has_more };
    };
  });

  get("explorer-filters").hidden = false;
  get("explorer-workspace").hidden = false;
  apply(detailKeys.every((key) => linkParams.has(key))
    ? new URLSearchParams(detailKeys.map((key) => [key, linkParams.get(key)])) : undefined);
})();
