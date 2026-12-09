(() => {
  const $ = (id) => document.getElementById(id);
  let page = 0, totalRows = 0, pageSize = 50, filtersLoaded = false;
  let selectedRequestId = null, actionRequest = 0, dashboardTimer = null;
  let sortBy = "request_ts", sortDir = "desc";

  function localInputValue(date) {
    const shifted = new Date(date.getTime() + 3 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 16);
  }
  function setPeriod(period, reload = true) {
    const now = new Date();
    let from;
    if (period === "today") {
      const moscowNow = new Date(now.getTime() + 3 * 60 * 60 * 1000);
      from = new Date(Date.UTC(moscowNow.getUTCFullYear(), moscowNow.getUTCMonth(), moscowNow.getUTCDate()) - 3 * 60 * 60 * 1000);
    } else {
      const hours = period === "3h" ? 3 : period === "7d" ? 168 : period === "14d" ? 336 : 24;
      from = new Date(now.getTime() - hours * 60 * 60 * 1000);
    }
    $("wms-date-from").value = localInputValue(from);
    $("wms-date-to").value = localInputValue(now);
    document.querySelectorAll(".wms-period-presets [data-period]").forEach((button) => {
      const active = button.dataset.period === period;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    if (reload) scheduleDashboard(0);
  }
  function markCustomPeriod() {
    document.querySelectorAll(".wms-period-presets [data-period]").forEach((button) => {
      button.classList.remove("active");
      button.setAttribute("aria-pressed", "false");
    });
  }
  function selectedValues(id) {
    return Array.from($(id).selectedOptions).map((option) => option.value).filter(Boolean);
  }
  function addMulti(params, key, values) { values.forEach((value) => params.append(key, value)); }
  function buildParams(includePaging = false) {
    const params = new URLSearchParams();
    const from = $("wms-date-from").value, to = $("wms-date-to").value;
    if (from) params.set("date_from", from);
    if (to) params.set("date_to", to);
    addMulti(params, "method", selectedValues("wms-method"));
    addMulti(params, "device", selectedValues("wms-device"));
    addMulti(params, "action", selectedValues("wms-action"));
    if ($("wms-status").value) params.set("pair_status", $("wms-status").value);
    if ($("wms-min-ms").value) params.set("min_ms", $("wms-min-ms").value);
    if ($("wms-request-id").value) params.set("request_id", $("wms-request-id").value);
    if ($("wms-search").value.trim()) params.set("search", $("wms-search").value.trim());
    if ($("wms-body-search").value.trim()) params.set("body_search", $("wms-body-search").value.trim());
    params.set("order_by", sortBy); params.set("order_dir", sortDir);
    if (includePaging) { params.set("start", String(page * pageSize)); params.set("length", String(pageSize)); }
    return params;
  }
  function setStatus(state, label) {
    const el = $("wms-connection-status");
    el.dataset.state = state;
    el.querySelector("span:last-child").textContent = label;
  }
  function updateFreshness(latestTimestamp) {
    const format = (value) => {
      if (!value) return "—";
      const raw = String(value).replace(" ", "T");
      const hasTimezone = /(?:Z|[+-]\\d{2}:\\d{2})$/.test(raw);
      const date = new Date(raw + (hasTimezone ? "" : "+03:00"));
      return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("ru-RU", {
        day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit"
      }).format(date);
    };
    $("wms-data-updated").textContent = "Последнее событие: " + format(latestTimestamp);
    $("wms-data-checked").textContent = "Проверка: " + format(new Date().toISOString());
  }
  function addOptions(id, values, placeholder) {
    const select = $(id); select.innerHTML = "";
    if (!select.multiple) {
      const empty = document.createElement("option"); empty.value = ""; empty.textContent = placeholder || "Все";
      select.appendChild(empty);
    }
    values.forEach((value) => {
      const option = document.createElement("option"); option.value = value; option.textContent = value; select.appendChild(option);
    });
  }
  async function fetchFilters(methods = []) {
    const params = new URLSearchParams();
    addMulti(params, "method", methods);
    const response = await fetch("/api/wms/filters?" + params.toString(), {cache:"no-store"});
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Не удалось загрузить фильтры WMS");
    return data;
  }
  async function loadFilters() {
    const data = await fetchFilters();
    addOptions("wms-method", data.methods || []);
    addOptions("wms-device", data.devices || []);
    addOptions("wms-action", data.actions || []);
    setPeriod("24h", false);
    filtersLoaded = true;
  }
  async function refreshActions() {
    const request = ++actionRequest;
    const methods = selectedValues("wms-method");
    const previous = new Set(selectedValues("wms-action"));
    const data = await fetchFilters(methods);
    if (request !== actionRequest) return;
    const available = new Set(data.actions || []);
    addOptions("wms-action", data.actions || []);
    Array.from($("wms-action").options).forEach((option) => {
      option.selected = previous.has(option.value) && available.has(option.value);
    });
    $("wms-action").disabled = !available.size;
    $("wms-action-hint").textContent = methods.length
      ? "Действия только для выбранных методов"
      : "Действия для всех методов";
  }
  function scheduleDashboard(delay = 250) {
    window.clearTimeout(dashboardTimer);
    dashboardTimer = window.setTimeout(() => {
      page = 0;
      loadDashboard();
    }, delay);
  }
  function renderSummary(data) {
    const defs = [["total_pairs","Всего строк","шт."],["ok_pairs","Успешные пары","шт."],["no_response","Без ответа","шт."],["no_request","Без запроса","шт."],["avg_ms","Среднее время","мс"],["p95_ms","P95","мс"],["max_ms","Максимум","мс"]];
    const formatter = new Intl.NumberFormat("ru-RU", {maximumFractionDigits:1});
    const grid = $("wms-summary"); grid.innerHTML = "";
    defs.forEach(([key,label,unit]) => {
      const card = document.createElement("article"); card.className = "metric-card";
      const title = document.createElement("span"); title.className = "metric-label"; title.textContent = label;
      const value = document.createElement("strong"); value.className = "metric-value"; value.textContent = formatter.format(Number(data[key] || 0));
      const suffix = document.createElement("span"); suffix.className = "metric-unit"; suffix.textContent = unit;
      card.append(title,value,suffix); grid.appendChild(card);
    });
  }
  function formatTimestamp(value) { return value ? String(value).replace("T"," ").slice(0,19) : "—"; }
  function appendCell(row,value) {
    const cell = document.createElement("td");
    cell.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
    row.appendChild(cell); return cell;
  }
  function renderRows(data) {
    const body = $("wms-pairs-body"); body.innerHTML = "";
    const rows = data.data || []; totalRows = Number(data.recordsFiltered || 0);
    if (!rows.length) {
      const tr = document.createElement("tr"), td = document.createElement("td");
      td.colSpan = 7; td.className = "wms-empty"; td.textContent = "По заданным условиям записи не найдены";
      tr.appendChild(td); body.appendChild(tr);
    } else rows.forEach((item) => {
      const tr = document.createElement("tr");
      tr.tabIndex = 0;
      tr.classList.toggle("selected", String(item.request_id) === String(selectedRequestId));
      tr.addEventListener("click", () => loadDetail(item.request_id, tr));
      tr.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); loadDetail(item.request_id, tr); }
      });
      appendCell(tr,formatTimestamp(item.request_ts));
      appendCell(tr,formatTimestamp(item.response_ts));
      appendCell(tr,item.method);
      appendCell(tr,item.action);
      appendCell(tr,item.device);
      appendCell(tr,item.processing_ms);
      appendCell(tr,item.request_id);
      body.appendChild(tr);
    });
    const first = totalRows ? page * pageSize + 1 : 0, last = Math.min((page + 1) * pageSize,totalRows);
    $("wms-page-info").textContent = first + "–" + last + " из " + totalRows.toLocaleString("ru-RU");
    $("wms-prev").disabled = page <= 0; $("wms-next").disabled = (page + 1) * pageSize >= totalRows;
    $("wms-table-caption").textContent = "Найдено записей: " + totalRows.toLocaleString("ru-RU");
    document.querySelectorAll(".wms-table th[data-sort]").forEach((th) => {
      const active = th.dataset.sort === sortBy;
      th.dataset.direction = active ? sortDir : "";
      th.setAttribute("aria-sort", active ? (sortDir === "asc" ? "ascending" : "descending") : "none");
      const indicator = th.querySelector(".sort-indicator");
      if (indicator) indicator.textContent = active ? (sortDir === "asc" ? "▲" : "▼") : "↕";
    });
  }
  async function loadSummary(params) {
    const response = await fetch("/api/wms/summary?" + params.toString(),{cache:"no-store"});
    const data = await response.json(); if (!response.ok) throw new Error(data.detail || "Ошибка загрузки сводки WMS");
    renderSummary(data);
    updateFreshness(data.latest_data_ts);
  }
  async function loadPairs(params) {
    const response = await fetch("/api/wms/pairs?" + params.toString(),{cache:"no-store"});
    const data = await response.json(); if (!response.ok) throw new Error(data.detail || "Ошибка загрузки списка пар");
    renderRows(data);
  }
  async function loadDashboard() {
    if (!$("wms-pairs-body")) return;
    setStatus("checking","Загрузка данных…"); $("wms-error").textContent = "";
    try {
      if (!filtersLoaded) await loadFilters();
      const params = buildParams(false);
      const tableParams = buildParams(true);
      await Promise.all([loadSummary(params),loadPairs(tableParams)]);
      setStatus("ok","ClickHouse подключён");
    } catch (error) { setStatus("error","Ошибка загрузки"); $("wms-error").textContent = error.message; }
  }
  async function loadDetail(requestId, row) {
    selectedRequestId = requestId;
    $("wms-pairs-body").querySelectorAll("tr").forEach((tr) => tr.classList.remove("selected"));
    if (row) row.classList.add("selected");
    const panel = $("wms-detail"); panel.hidden = false;
    $("wms-detail-title").textContent = "Запрос №" + requestId;
    $("wms-request-json").textContent = "Загрузка…"; $("wms-response-json").textContent = "Загрузка…";
    try {
      const response = await fetch("/api/wms/pairs/" + encodeURIComponent(requestId),{cache:"no-store"});
      const data = await response.json(); if (!response.ok) throw new Error(data.detail || "Не удалось загрузить JSON");
      if (String(selectedRequestId) !== String(requestId)) return;
      $("wms-request-json").textContent = prettyJson(data.request_body_json);
      $("wms-response-json").textContent = prettyJson(data.response_body_json);
    } catch(error) { $("wms-request-json").textContent = error.message; $("wms-response-json").textContent = "—"; }
  }
  function prettyJson(value) {
    if (value === null || value === undefined || value === "") return "Нет данных";
    if (typeof value !== "string") return JSON.stringify(value,null,2);
    try { return JSON.stringify(JSON.parse(value),null,2); } catch { return value; }
  }
  async function copyJson(elementId, buttonId) {
    const button = $(buttonId);
    const content = $(elementId).textContent || "";
    if (!content || content === "Загрузка…" || content === "Выберите строку таблицы" || content === "Нет данных") {
      button.textContent = "Нет данных";
      window.setTimeout(() => { button.textContent = "▤ Копировать"; }, 1400);
      return;
    }
    try {
      await navigator.clipboard.writeText(content);
      button.textContent = "✓ Скопировано";
    } catch (error) {
      button.textContent = "Ошибка копирования";
    }
    window.setTimeout(() => { button.textContent = "▤ Копировать"; }, 1600);
  }
  function initWmsPage() {
    $("wms-method").addEventListener("change", async () => {
      try {
        await refreshActions();
        scheduleDashboard();
      } catch(error) {
        $("wms-error").textContent = error.message;
      }
    });
    document.querySelectorAll(".wms-period-presets [data-period]").forEach((button) => {
      button.addEventListener("click", () => setPeriod(button.dataset.period));
    });
    ["wms-date-from","wms-date-to"].forEach((id) => $(id).addEventListener("change", () => {
      markCustomPeriod();
      scheduleDashboard();
    }));
    ["wms-action","wms-device","wms-status","wms-min-ms","wms-request-id"]
      .forEach((id) => $(id).addEventListener("change", () => scheduleDashboard()));
    ["wms-search","wms-body-search"].forEach((id) => {
      $(id).addEventListener("input", () => scheduleDashboard(450));
    });
    $("wms-apply").addEventListener("click",() => {page=0;loadDashboard();});
    $("wms-reset").addEventListener("click",async () => {
      ["wms-method","wms-device","wms-action"].forEach((id) => Array.from($(id).options).forEach((option) => {option.selected=false;}));
      ["wms-status","wms-min-ms","wms-request-id","wms-search","wms-body-search"].forEach((id) => {$(id).value="";});
      setPeriod("24h", false);
      page=0;
      try { await refreshActions(); } catch(error) { $("wms-error").textContent = error.message; }
      loadDashboard();
    });
    document.querySelectorAll(".wms-table th[data-sort]").forEach((th) => {
      th.tabIndex = 0;
      th.setAttribute("role", "button");
      th.addEventListener("click", () => {
        if (sortBy === th.dataset.sort) sortDir = sortDir === "asc" ? "desc" : "asc";
        else { sortBy = th.dataset.sort; sortDir = "asc"; }
        page = 0;
        loadDashboard();
      });
      th.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); th.click(); }
      });
    });
    $("wms-page-size").addEventListener("change",(event) => {pageSize=Number(event.target.value);page=0;loadDashboard();});
    $("wms-prev").addEventListener("click",() => {if(page>0){page-=1;loadDashboard();}});
    $("wms-next").addEventListener("click",() => {if((page+1)*pageSize<totalRows){page+=1;loadDashboard();}});
    $("wms-detail-close").addEventListener("click",() => {$("wms-detail").hidden=true;});
    $("wms-copy-request").addEventListener("click",() => copyJson("wms-request-json","wms-copy-request"));
    $("wms-copy-response").addEventListener("click",() => copyJson("wms-response-json","wms-copy-response"));

    // Первичная загрузка обязательна: не ждём нажатия кнопки «Применить фильтры».
    // loadDashboard сначала загружает фильтры, выставляет период 24 часа,
    // затем запрашивает сводку и таблицу.
    loadDashboard();
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initWmsPage, { once: true });
  } else {
    initWmsPage();
  }
})();