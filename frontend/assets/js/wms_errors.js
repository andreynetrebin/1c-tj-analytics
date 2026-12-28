(() => {
  const api = "/api/wms/errors";
  const pageSize = 50;
  const number = new Intl.NumberFormat("ru-RU");
  const time = new Intl.DateTimeFormat("ru-RU", {
    timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "medium",
  });
  const byId = (id) => document.getElementById(id);
  const form = byId("tsd-error-filters");
  const rows = byId("tsd-error-rows");
  const page = byId("tsd-error-page");
  const prev = byId("tsd-error-prev");
  const next = byId("tsd-error-next");
  const listStatus = byId("tsd-error-list-status");
  const inspector = byId("tsd-error-detail");
  const detailTitle = byId("tsd-error-detail-title");
  const detail = byId("tsd-error-detail-content");
  let filters = new URLSearchParams();
  let offset = 0;
  let listRequest;
  let selectedTrigger;
  const sort = dashboardControls.sortHeaders(byId("tsd-error-headings"), "event_ts", "desc", () => {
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
    return value ? time.format(new Date(value)) : "—";
  }

  function clearSelection() {
    if (!selectedTrigger) return;
    selectedTrigger.closest("tr").classList.remove("selected");
    selectedTrigger.setAttribute("aria-expanded", "false");
    selectedTrigger = undefined;
  }

  function showDetail(item, trigger, keyboard) {
    clearSelection();
    selectedTrigger = trigger;
    trigger.closest("tr").classList.add("selected");
    trigger.setAttribute("aria-expanded", "true");
    inspector.hidden = false;
    const fields = node("dl", undefined, "wms-error-fields");
    for (const [label, value] of [
      ["Время", formatTime(item.event_ts)],
      ["Метод", item.method],
      ["Устройство", item.device],
      ["Терминал", item.terminal],
      ["Пользователь", item.user_name],
      ["Сеанс", item.session_id],
      ["Соединение", item.connection_id],
      ["Файл журнала", item.source_file],
    ]) fields.append(node("dt", label), node("dd", value || "—"));
    detail.replaceChildren(
      fields, node("h3", "Текст ошибки"), node("pre", item.comment_raw || "Текст отсутствует в журнале."),
    );
    detail.scrollTop = 0;
    if (keyboard || window.matchMedia("(max-width: 1100px)").matches) detailTitle.focus();
  }

  function renderRow(item) {
    const row = node("tr");
    const recorded = formatTime(item.event_ts);
    const trigger = node("button", recorded, "wms-error-trigger");
    trigger.type = "button";
    trigger.setAttribute("aria-label", `Детали ошибки · ${recorded}`);
    trigger.setAttribute("aria-controls", "tsd-error-detail");
    trigger.setAttribute("aria-expanded", "false");
    const timestamp = node("td");
    timestamp.append(trigger);
    const message = (item.comment_raw || "").replace(/\s+/g, " ").trim();
    const preview = message.length > 150 ? message.slice(0, 150) + "…" : message;
    const device = [...new Set([item.device, item.terminal].filter(Boolean))].join(" · ");
    row.append(timestamp, node("td", item.method || "—"), node("td", device || "—"), node("td", preview || "—"));
    row.addEventListener("click", (event) => showDetail(item, trigger, event.detail === 0));
    return row;
  }

  function listMessage(message) {
    const row = node("tr");
    const cell = node("td", message, "wms-empty");
    cell.colSpan = 4;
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
    params.set("start", offset);
    params.set("length", pageSize);
    params.set("order_by", sort.field);
    params.set("order_dir", sort.direction);
    try {
      const { data, total } = await get(`${api}?${params}`, request.signal);
      if (request.signal.aborted) return;
      if (data.length) {
        rows.replaceChildren(...data.map(renderRow));
        page.textContent = `${number.format(offset + 1)}–${number.format(offset + data.length)} из ${number.format(total)}`;
      } else {
        listMessage("Ошибок по выбранным фильтрам нет.");
      }
      next.disabled = offset + data.length >= total || !data.length;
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
      for (const [name, values] of [["method", data.methods], ["device", data.devices]]) {
        const select = form.elements[name];
        select.append(...values.map((value) => new Option(value, value)));
      }
    } catch (failure) {
      const status = byId("tsd-error-filter-status");
      status.textContent = failure.message;
      status.hidden = false;
    }
  }

  function applyFilters() {
    filters = new URLSearchParams([...new FormData(form)].filter(([, value]) => value.trim()));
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
  byId("tsd-error-close").addEventListener("click", () => {
    const trigger = selectedTrigger;
    clearSelection();
    inspector.hidden = true;
    (trigger || rows.querySelector("button") || form.querySelector("button")).focus();
  });
  loadOptions();
  loadList();
})();
