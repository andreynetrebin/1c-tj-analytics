(() => {
  const $ = (id) => document.getElementById(id);
  let page = 0, totalRows = 0, pageSize = 50, filtersLoaded = false;
  function localInputValue(date) {
    const shifted = new Date(date.getTime() + 3 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 16);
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
    if (includePaging) { params.set("start", String(page * pageSize)); params.set("length", String(pageSize)); }
    return params;
  }
  function setStatus(state, label) {
    const el = $("wms-connection-status");
    el.dataset.state = state;
    el.querySelector("span:last-child").textContent = label;
  }
  function addOptions(id, values) {
    const select = $(id); select.innerHTML = "";
    values.forEach((value) => {
      const option = document.createElement("option"); option.value = value; option.textContent = value; select.appendChild(option);
    });
  }
  async function loadFilters() {
    const response = await fetch("/api/wms/filters", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Не удалось загрузить фильтры WMS");
    addOptions("wms-method", data.methods || []);
    addOptions("wms-device", data.devices || []);
    addOptions("wms-action", data.actions || []);
    const now = new Date();
    $("wms-date-to").value = localInputValue(now);
    $("wms-date-from").value = localInputValue(new Date(now.getTime() - 86400000));
    filtersLoaded = true;
  }
  function renderSummary(data) {
    const defs = [["total_pairs","Всего строк","шт."],["ok_pairs","Успешные пары","шт."],["no_response","Без ответа","шт."],["no_request","Без запроса","шт."],["avg_ms","Среднее время","мс"],["p95_ms","P95","мс"],["max_ms","Максимум","мс"]];
    const formatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });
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
      td.colSpan = 9; td.className = "wms-empty"; td.textContent = "По заданным условиям записи не найдены";
      tr.appendChild(td); body.appendChild(tr);
    } else rows.forEach((item) => {
      const tr = document.createElement("tr");
      appendCell(tr,item.request_id); appendCell(tr,item.method); appendCell(tr,item.device); appendCell(tr,item.action);
      appendCell(tr,formatTimestamp(item.request_ts)); appendCell(tr,item.processing_ms);
      const statusCell = document.createElement("td"), badge = document.createElement("span");
      const statusMap = {ok:["Успешно","ok"],no_response:["Без ответа","warning"],no_request:["Без запроса","danger"]};
      const pair = statusMap[item.pair_status] || [item.pair_status || "—","neutral"];
      badge.className = "wms-status " + pair[1]; badge.textContent = pair[0]; statusCell.appendChild(badge); tr.appendChild(statusCell);
      appendCell(tr,item.user_name);
      const actionCell = document.createElement("td"), button = document.createElement("button");
      button.type = "button"; button.className = "wms-detail-button"; button.textContent = "JSON";
      button.addEventListener("click",() => loadDetail(item.request_id)); actionCell.appendChild(button); tr.appendChild(actionCell);
      body.appendChild(tr);
    });
    const first = totalRows ? page * pageSize + 1 : 0, last = Math.min((page + 1) * pageSize,totalRows);
    $("wms-page-info").textContent = first + "–" + last + " из " + totalRows.toLocaleString("ru-RU");
    $("wms-prev").disabled = page <= 0; $("wms-next").disabled = (page + 1) * pageSize >= totalRows;
    $("wms-table-caption").textContent = "Найдено записей: " + totalRows.toLocaleString("ru-RU");
  }
  async function loadSummary(params) {
    const response = await fetch("/api/wms/summary?" + params.toString(),{cache:"no-store"});
    const data = await response.json(); if (!response.ok) throw new Error(data.detail || "Ошибка загрузки сводки WMS");
    renderSummary(data);
  }
  async function loadPairs(params) {
    const response = await fetch("/api/wms/pairs?" + params.toString(),{cache:"no-store"});
    const data = await response.json(); if (!response.ok) throw new Error(data.detail || "Ошибка загрузки списка пар");
    renderRows(data);
  }
  async function loadDashboard() {
    if (!$("wms-view") || $("wms-view").hidden) return;
    setStatus("checking","Загрузка данных…"); $("wms-error").textContent = "";
    try {
      if (!filtersLoaded) await loadFilters();
      await Promise.all([loadSummary(buildParams(false)),loadPairs(buildParams(true))]);
      setStatus("ok","ClickHouse подключён");
    } catch (error) { setStatus("error","Ошибка загрузки"); $("wms-error").textContent = error.message; }
  }
  async function loadDetail(requestId) {
    const panel = $("wms-detail"); panel.hidden = false;
    $("wms-detail-title").textContent = "Запрос №" + requestId;
    $("wms-request-json").textContent = "Загрузка…"; $("wms-response-json").textContent = "Загрузка…";
    try {
      const response = await fetch("/api/wms/pairs/" + encodeURIComponent(requestId),{cache:"no-store"});
      const data = await response.json(); if (!response.ok) throw new Error(data.detail || "Не удалось загрузить JSON");
      $("wms-request-json").textContent = prettyJson(data.request_body_json);
      $("wms-response-json").textContent = prettyJson(data.response_body_json);
      panel.scrollIntoView({behavior:"smooth",block:"start"});
    } catch(error) { $("wms-request-json").textContent = error.message; $("wms-response-json").textContent = "—"; }
  }
  function prettyJson(value) {
    if (value === null || value === undefined || value === "") return "Нет данных";
    if (typeof value !== "string") return JSON.stringify(value,null,2);
    try { return JSON.stringify(JSON.parse(value),null,2); } catch { return value; }
  }
  function activateView(view) {
    $("overview-view").hidden = view !== "overview"; $("wms-view").hidden = view !== "wms";
    document.querySelectorAll(".navigation .nav-link[data-view]").forEach((link) => link.classList.toggle("active",link.dataset.view === view));
    if (view === "wms") loadDashboard();
  }
  document.addEventListener("DOMContentLoaded",() => {
    document.querySelectorAll(".navigation .nav-link[data-view]").forEach((link) => link.addEventListener("click",(event) => {
      event.preventDefault(); activateView(link.dataset.view);
    }));
    $("wms-apply").addEventListener("click",() => {page=0;loadDashboard();});
    $("wms-reset").addEventListener("click",() => {
      ["wms-method","wms-device","wms-action"].forEach((id) => Array.from($(id).options).forEach((option) => {option.selected=false;}));
      ["wms-status","wms-min-ms","wms-request-id","wms-search","wms-body-search"].forEach((id) => {$(id).value="";});
      page=0;loadDashboard();
    });
    $("wms-page-size").addEventListener("change",(event) => {pageSize=Number(event.target.value);page=0;loadDashboard();});
    $("wms-prev").addEventListener("click",() => {if(page>0){page-=1;loadDashboard();}});
    $("wms-next").addEventListener("click",() => {if((page+1)*pageSize<totalRows){page+=1;loadDashboard();}});
    $("wms-detail-close").addEventListener("click",() => {$("wms-detail").hidden=true;});
  });
})();