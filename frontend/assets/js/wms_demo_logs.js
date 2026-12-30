(() => {
  const isAxelot = document.body.dataset.demoSource === "axelot";
  const api = isAxelot ? "/api/wms/axelot" : "/api/wms/journal-demo";
  const columns = isAxelot ? [
    ["Время", "timestamp"], ["Уровень", "level"], ["Тип", "type"],
    ["Операция / IMEI", "operation"], ["Сообщение", "message"],
  ] : [
    ["Время", "event_time"], ["Уровень", "severity"], ["Событие", "event_name"],
    ["Пользователь", "user_name"], ["Комментарий / данные", "comment"],
  ];
  const pageSize = 50;
  const number = new Intl.NumberFormat("ru-RU");
  const timestamp = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    ...(isAxelot ? { fractionalSecondDigits: 3 } : {}),
  });
  const typeNames = {
    request: "Запрос", response: "Ответ", service_start: "Начало вызова",
    service_complete: "Завершение вызова", log: "Запись журнала",
  };
  const journalLevels = { I: "Информация", W: "Предупреждение", E: "Ошибка", N: "Примечание" };
  const byId = (id) => document.getElementById(id);
  const form = byId("demo-log-filters");
  const rows = byId("demo-log-rows");
  const page = byId("demo-log-page");
  const prev = byId("demo-log-prev");
  const next = byId("demo-log-next");
  const listStatus = byId("demo-log-list-status");
  const inspector = byId("demo-log-detail");
  const detailTitle = byId("demo-log-detail-title");
  const detail = byId("demo-log-detail-content");
  let filters = new URLSearchParams();
  let journalSelection;
  let offset = 0;
  let listRequest;
  let detailRequest;
  let selectedTrigger;
  const head = byId("demo-log-headings");
  for (const [label, key] of columns) {
    const heading = node("th", label);
    heading.scope = "col";
    heading.dataset.column = key;
    head.append(heading);
  }
  const sort = dashboardControls.sortHeaders(head, columns[0][1], "desc", () => {
    offset = 0;
    loadList();
  });

  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value !== undefined) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  async function get(url, signal) {
    const response = await fetch(url, { signal });
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "Ошибка запроса.");
    return data;
  }

  function formatTime(value) {
    return value ? timestamp.format(new Date(value)) : "—";
  }

  function clearSelection() {
    detailRequest?.abort();
    if (selectedTrigger) {
      selectedTrigger.closest("tr").classList.remove("selected");
      selectedTrigger.setAttribute("aria-expanded", "false");
      selectedTrigger = undefined;
    }
  }

  function axelotFields(event) {
    return [
      ["Тип", typeNames[event.type] || event.type],
      ["Операция", event.operation],
      ["Сервис", [event.service_name, event.service_method].filter(Boolean).join(" · ")],
      ["Логгер", event.logger],
      ["Контекст", event.context],
      ["Поток", event.thread_id],
      ["IMEI", event.imei],
      ["IP клиента", event.client_ip],
      ["ID сообщения", event.message_id],
      [event.correlation_inferred ? "ID корреляции (вычислен)" : "ID корреляции", event.correlation_id],
      ["Действия", event.actions.join(", ")],
      ["Обработка, мс", event.processing_ms],
      ["Длительность, мс", event.elapsed_ms],
      ["Ошибка декодирования", event.payload_error],
      ["Источник", event.source_file && `${event.source_file} · строка ${event.source_line}`],
    ];
  }

  function journalFields(event) {
    return [
      ["Событие", event.event_name || String(event.event_code)],
      ["Пользователь", event.user_name],
      ["Компьютер", event.computer],
      ["Приложение", event.application],
      ["Сеанс", event.session_id],
      ["Соединение", event.connection_id],
      ["Метаданные", event.metadata_name],
      ["Статус транзакции", event.transaction_status],
      ["Сервер", event.server],
      ["Основной порт", event.main_port],
      ["Порт синхронизации", event.sync_port],
      ["Неразрешённые ссылки", event.unresolved_refs.join(", ")],
      ["Источник", `${event.source_file} · строка ${event.source_line}`],
    ];
  }

  function levelLabel(value) {
    return (isAxelot ? value : journalLevels[value] || value) || "—";
  }

  function renderDetail(event) {
    const fields = node("dl", undefined, "wms-error-fields");
    const metadata = isAxelot ? axelotFields(event) : journalFields(event);
    for (const [label, value] of [
      ["Время", formatTime(event.timestamp)], ["Уровень", levelLabel(event.level)], ...metadata,
    ]) {
      if (value != null && value !== "") fields.append(node("dt", label), node("dd", value));
    }
    const content = [fields];
    if (event.message) content.push(node("h3", "Сообщение"), node("pre", event.message));
    if (event.comment) content.push(node("h3", "Комментарий"), node("pre", event.comment));
    if (event.data_presentation) content.push(node("h3", "Представление данных"), node("pre", event.data_presentation));
    const payloads = isAxelot ? [
      ["JSON запроса", event.request_json],
      ["Декодированные параметры", event.decoded_parameter_json],
      ["Исходные данные", event.raw_payload],
    ] : [
      ["Данные в исходном виде", event.data_raw],
      ["Транзакция в исходном виде", event.transaction_raw],
      ["Исходная запись ЖР", event.raw_record],
    ];
    for (const [label, value] of payloads) {
      if (!value) continue;
      const section = node("details");
      section.append(node("summary", label), node("pre", value));
      content.push(section);
    }
    detail.replaceChildren(...content);
  }

  async function select(event, trigger, keyboard) {
    clearSelection();
    selectedTrigger = trigger;
    trigger.closest("tr").classList.add("selected");
    trigger.setAttribute("aria-expanded", "true");
    inspector.hidden = false;
    detail.replaceChildren(node("p", "Загрузка…", "subtitle"));
    detail.scrollTop = 0;
    if (keyboard || window.matchMedia("(max-width: 1100px)").matches) detailTitle.focus();
    const request = new AbortController();
    detailRequest = request;
    const params = new URLSearchParams(isAxelot ? {
      event_id: event.id, log_date: event.log_date, source: event.source_id,
    } : {
      log_date: event.log_date, source_id: event.source_id, event_epoch: event.event_epoch,
      source_file: event.source_file, attempt_id: event.attempt_id, source_row: event.source_line,
    });
    try {
      const data = await get(`${api}/event?${params}`, request.signal);
      if (!request.signal.aborted) renderDetail(data);
    } catch (failure) {
      if (!request.signal.aborted) detail.replaceChildren(node("p", failure.message, "error-message"));
    }
  }

  function renderRow(event) {
    const row = node("tr");
    const recorded = formatTime(event.timestamp);
    const trigger = node("button", recorded, "wms-error-trigger");
    trigger.type = "button";
    trigger.setAttribute("aria-label", `Детали события · ${recorded}`);
    trigger.setAttribute("aria-controls", "demo-log-detail");
    trigger.setAttribute("aria-expanded", "false");
    const timeCell = node("td");
    timeCell.append(trigger);
    const levelCell = node("td");
    const style = { E: "danger", ERROR: "danger", W: "warning", WARN: "warning", WARNING: "warning" }[event.level] || "neutral";
    levelCell.append(node("span", levelLabel(event.level), `wms-status ${style}`));
    row.append(timeCell, levelCell);
    if (isAxelot) {
      const operationCell = node("td", event.operation || event.service_name || (event.imei ? "" : "—"));
      if (event.imei) operationCell.append(node("small", event.imei, "demo-log-secondary"));
      row.append(node("td", typeNames[event.type] || event.type || "—"), operationCell);
    } else {
      const eventCell = node("td", event.event_name || String(event.event_code));
      if (event.metadata_name) eventCell.append(node("small", event.metadata_name, "demo-log-secondary"));
      row.append(eventCell, node("td", event.user_name || "—"));
    }
    row.append(node("td", (event.preview || "").replace(/\s+/g, " ").trim() || "—"));
    row.addEventListener("click", (click) => select(event, trigger, click.detail === 0));
    return row;
  }

  function listMessage(message) {
    const row = node("tr");
    const cell = node("td", message, "wms-empty");
    cell.colSpan = columns.length;
    row.append(cell);
    rows.replaceChildren(row);
  }

  async function loadList() {
    listRequest?.abort();
    const request = new AbortController();
    listRequest = request;
    clearSelection();
    detail.replaceChildren(node("p", "Выберите строку таблицы.", "subtitle"));
    listStatus.hidden = true;
    prev.disabled = next.disabled = true;
    page.textContent = "";
    listMessage("Загрузка…");
    const params = new URLSearchParams(filters);
    params.set("offset", offset);
    params.set("limit", pageSize);
    params.set("order_by", sort.field);
    params.set("order_dir", sort.direction);
    try {
      const data = await get(`${api}?${params}`, request.signal);
      if (request.signal.aborted) return;
      if (!filters.has("date_from")) {
        for (const name of ["date_from", "date_to"]) {
          const value = data[name].slice(0, 19);
          filters.set(name, value);
          form.elements[name].value = value;
        }
      }
      if (data.events.length) {
        rows.replaceChildren(...data.events.map(renderRow));
        const pageRange = `${number.format(offset + 1)}–${number.format(offset + data.events.length)}`;
        page.textContent = isAxelot ? `${pageRange} из ${number.format(data.total)}` : `Строки ${pageRange}`;
      } else {
        listMessage("Событий по выбранным фильтрам нет.");
      }
      next.disabled = isAxelot ? offset + data.events.length >= data.total || !data.events.length : !data.has_more;
    } catch (failure) {
      if (request.signal.aborted) return;
      listStatus.textContent = failure.message;
      listStatus.hidden = false;
      listMessage("Данные недоступны.");
    }
    if (!request.signal.aborted) prev.disabled = offset === 0;
  }

  async function loadOptions() {
    try {
      const data = await get(`${api}/filters`);
      form.elements.level.append(...data.levels.map((value) => new Option(levelLabel(value), value)));
      if (!isAxelot && data.catalog_version && data.types.length) {
        journalSelection = window.journalEventTree.picker(data.types, data.catalog_version, applyFilters);
        form.elements.event_type.disabled = true;
        byId("demo-log-flat-event").hidden = true;
        byId("journal-event-field").hidden = false;
      } else {
        form.elements.event_type.append(...data.types.map((value) => new Option((isAxelot && typeNames[value]) || value, value)));
      }
    } catch (failure) {
      const status = byId("demo-log-filter-status");
      status.textContent = failure.message;
      status.hidden = false;
    }
  }

  function applyFilters() {
    filters = new URLSearchParams([...new FormData(form)].filter(([, value]) => value.trim()));
    const selection = journalSelection?.();
    if (selection) filters.set("event_selection", selection);
    offset = 0;
    loadList();
  }
  dashboardControls.periodPresets(form, applyFilters);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    applyFilters();
  });
  prev.addEventListener("click", () => { offset -= pageSize; loadList(); });
  next.addEventListener("click", () => { offset += pageSize; loadList(); });
  byId("demo-log-close").addEventListener("click", () => {
    const trigger = selectedTrigger;
    clearSelection();
    inspector.hidden = true;
    (trigger || rows.querySelector("button") || form.querySelector("button")).focus();
  });
  const currentTab = document.querySelector(`[data-log-tab="${document.body.dataset.demoSource}"]`);
  currentTab.classList.add("active");
  currentTab.setAttribute("aria-current", "page");
  byId("demo-log-event-filter").textContent = isAxelot ? "Тип события" : "Событие";
  form.elements.search.placeholder = isAxelot ? "Сообщение, операция, IMEI, ID…" : "Комментарий, пользователь, событие…";
  loadOptions();
  loadList();
})();
