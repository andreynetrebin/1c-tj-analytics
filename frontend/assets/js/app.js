const numberFormatter = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  timeZone: "Europe/Moscow",
});
const shortDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  timeZone: "Europe/Moscow",
});
const MOSCOW_OFFSET_MS = 3 * 60 * 60 * 1000;
let selectedPeriod = "24h";
let customRange = null;
let timelineChart = null;
let typesChart = null;

const METRIC_DEFINITIONS = [
  ["calls", "CALL — количество", "шт.", 0],
  ["cpu_sec", "CPU", "сек.", 1],
  ["memory_peak", "Пиковая память", "МБ", 1, 1048576],
  ["memory_avg", "Средняя память", "МБ", 1, 1048576],
  ["in_bytes", "Входящий трафик", "ГБ", 2, 1073741824],
  ["out_bytes", "Исходящий трафик", "ГБ", 2, 1073741824],
  ["lock_waits", "Ожидания блокировок", "событий", 0],
  ["lock_wait_sec", "Время ожидания", "сек.", 1],
];

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function setConnectionStatus(state, label) {
  const element = document.getElementById("connection-status");
  element.dataset.state = state;
  element.querySelector("span:last-child").textContent = label;
}

function formatDate(value) {
  if (!value) return "Нет данных";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date).replace(",", "");
}

function moscowDateTimeInput(date) {
  const shifted = new Date(date.getTime() + MOSCOW_OFFSET_MS);
  return shifted.toISOString().slice(0, 16);
}

function latestAllowedEnd() {
  const now = new Date();
  const shifted = new Date(now.getTime() + MOSCOW_OFFSET_MS);
  shifted.setUTCMinutes(0, 0, 0);
  shifted.setUTCHours(shifted.getUTCHours() - 1);
  return new Date(shifted.getTime() - MOSCOW_OFFSET_MS);
}

function initDateInputs() {
  const maxEnd = latestAllowedEnd();
  const end = maxEnd;
  const start = new Date(end.getTime() - 24 * 60 * 60 * 1000);
  const fromInput = document.getElementById("date-from");
  const toInput = document.getElementById("date-to");
  fromInput.value = moscowDateTimeInput(start);
  toInput.value = moscowDateTimeInput(end);
  toInput.max = moscowDateTimeInput(maxEnd);
  setText("period-limit", `Максимальное окончание: ${moscowDateTimeInput(maxEnd).replace("T", " ")} (UTC+3)`);
}

function renderMetrics(metrics) {
  const container = document.getElementById("metrics-grid");
  container.innerHTML = "";
  METRIC_DEFINITIONS.forEach(([key, label, unit, decimals, divisor = 1]) => {
    const item = metrics[key] || { value: 0, previous: 0, delta: 0, delta_pct: null };
    const value = item.value / divisor;
    const previous = item.previous / divisor;
    const delta = item.delta / divisor;
    const deltaText = item.delta_pct === null
      ? (item.value === 0 && item.previous === 0 ? "без изменений" : "нет базы для сравнения")
      : `${item.delta_pct > 0 ? "+" : ""}${numberFormatter.format(item.delta_pct)}%`;
    const absoluteText = `${delta > 0 ? "+" : ""}${numberFormatter.format(delta)} ${unit}`;
    const isNeutral = ["calls", "in_bytes", "out_bytes"].includes(key);
    const isGoodWhenDown = ["cpu_sec", "memory_peak", "memory_avg", "lock_waits", "lock_wait_sec"].includes(key);
    const trend = item.delta > 0 ? "up" : item.delta < 0 ? "down" : "flat";
    const tone = isNeutral || trend === "flat" ? "neutral" : ((trend === "down") === isGoodWhenDown ? "good" : "bad");
    const card = document.createElement("article");
    card.className = "metric-card";
    card.innerHTML = `
      <span class="metric-label"></span>
      <strong class="metric-value"></strong>
      <span class="metric-unit"></span>
      <span class="metric-comparison ${tone}"></span>
      <span class="metric-hint"></span>`;
    card.querySelector(".metric-label").textContent = label;
    card.querySelector(".metric-value").textContent = numberFormatter.format(Number(value.toFixed(decimals)));
    card.querySelector(".metric-unit").textContent = unit;
    card.querySelector(".metric-comparison").textContent = `${deltaText} · ${absoluteText}`;
    card.querySelector(".metric-hint").textContent = `Предыдущий период: ${numberFormatter.format(Number(previous.toFixed(decimals)))} ${unit}`;
    container.appendChild(card);
  });
}

function initCharts() {
  if (!window.echarts) return;
  timelineChart = echarts.init(document.getElementById("events-timeline"));
  typesChart = echarts.init(document.getElementById("events-by-type"));
  window.addEventListener("resize", () => { timelineChart?.resize(); typesChart?.resize(); });
}

function renderTimeline(rows) {
  const empty = rows.length === 0;
  document.getElementById("timeline-empty").hidden = !empty;
  if (!timelineChart) return;
  if (empty) { timelineChart.clear(); return; }
  const labels = rows.map((row) => {
    const date = new Date(row.timestamp);
    return Number.isNaN(date.getTime()) ? row.timestamp : shortDateFormatter.format(date);
  });
  timelineChart.setOption({
    animationDuration: 350,
    grid: { left: 52, right: 20, top: 24, bottom: 42 },
    tooltip: { trigger: "axis", backgroundColor: "#172338", borderColor: "#334155", textStyle: { color: "#e5e7eb" } },
    xAxis: { type: "category", boundaryGap: false, data: labels, axisLabel: { color: "#8493aa", hideOverlap: true }, axisLine: { lineStyle: { color: "#334155" } } },
    yAxis: { type: "value", minInterval: 1, axisLabel: { color: "#8493aa" }, splitLine: { lineStyle: { color: "#263449" } } },
    series: [{ name: "События", type: "line", smooth: true, showSymbol: false, data: rows.map((row) => row.events), lineStyle: { color: "#60a5fa", width: 2 }, itemStyle: { color: "#60a5fa" }, areaStyle: { color: "rgba(59, 130, 246, 0.16)" } }],
  }, true);
}

function renderTypes(rows) {
  document.getElementById("types-empty").hidden = rows.length > 0;
  if (!typesChart) return;
  if (rows.length === 0) { typesChart.clear(); return; }
  typesChart.setOption({
    animationDuration: 350,
    tooltip: { trigger: "item", backgroundColor: "#172338", borderColor: "#334155", textStyle: { color: "#e5e7eb" }, formatter: (item) => `${item.name}: ${numberFormatter.format(item.value)} (${item.percent}%)` },
    legend: { type: "scroll", orient: "vertical", right: 4, top: "middle", textStyle: { color: "#aab6c8", fontSize: 11 } },
    series: [{ name: "Типы событий", type: "pie", radius: ["43%", "72%"], center: ["36%", "50%"], avoidLabelOverlap: true, itemStyle: { borderColor: "#111b2d", borderWidth: 3 }, label: { show: false }, emphasis: { label: { show: true, color: "#f8fafc", fontSize: 13, fontWeight: "bold" } }, data: rows.map((row) => ({ name: row.event_name, value: row.events })) }],
  }, true);
}

function buildOverviewUrl() {
  if (customRange) {
    const params = new URLSearchParams({ date_from: customRange.from, date_to: customRange.to });
    return `/api/overview?${params}`;
  }
  return `/api/overview?period=${selectedPeriod}`;
}

async function loadDashboard() {
  const refreshButton = document.getElementById("refresh-button");
  const errorMessage = document.getElementById("error-message");
  refreshButton.disabled = true;
  errorMessage.textContent = "";
  setText("period-error", "");
  setConnectionStatus("checking", "Проверка подключения…");
  try {
    const healthResponse = await fetch("/api/health", { cache: "no-store" });
    if (!healthResponse.ok) throw new Error("Backend API недоступен");
    const health = await healthResponse.json();
    setText("api-state", "Доступен");
    setText("clickhouse-state", health.clickhouse === "connected" ? "Подключён" : "Нет соединения");
    if (health.clickhouse !== "connected") throw new Error("Не удалось подключиться к ClickHouse. Проверьте backend/.env.");

    const response = await fetch(buildOverviewUrl(), { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || "Не удалось получить обзорные показатели");
    renderMetrics(data.metrics || {});
    renderTimeline(data.events_timeline || []);
    renderTypes(data.events_by_type || []);
    setText("timeline-caption", "Количество событий по времени (UTC+3)");
    setText("period-caption", `Выбранный период: ${formatDate(data.date_from)} — ${formatDate(data.date_to)}\\nСравниваемый период: ${formatDate(data.previous_date_from)} — ${formatDate(data.previous_date_to)}`);
    document.getElementById("date-from").value = moscowDateTimeInput(new Date(data.date_from));
    document.getElementById("date-to").value = moscowDateTimeInput(new Date(data.date_to));
    document.getElementById("date-to").max = moscowDateTimeInput(new Date(data.max_date_to));
    setText("period-limit", `Максимальное окончание: ${moscowDateTimeInput(new Date(data.max_date_to)).replace("T", " ")} (UTC+3)`);
    setConnectionStatus("ok", "ClickHouse подключён");
  } catch (error) {
    setConnectionStatus("error", "Ошибка загрузки");
    setText("api-state", "Проверить настройки");
    errorMessage.textContent = error.message;
    setText("period-error", error.message);
  } finally {
    refreshButton.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initCharts();
  initDateInputs();
  document.getElementById("refresh-button").addEventListener("click", loadDashboard);
  document.querySelectorAll(".period-button").forEach((button) => {
    button.addEventListener("click", () => {
      selectedPeriod = button.dataset.period;
      customRange = null;
      document.querySelectorAll(".period-button").forEach((item) => item.classList.toggle("active", item === button));
      loadDashboard();
    });
  });
  document.getElementById("apply-period").addEventListener("click", () => {
    const from = document.getElementById("date-from").value;
    const to = document.getElementById("date-to").value;
    const max = moscowDateTimeInput(latestAllowedEnd());
    if (!from || !to) { setText("period-error", "Укажите начало и окончание периода."); return; }
    if (from >= to) { setText("period-error", "Начало периода должно быть раньше окончания."); return; }
    if (to > max) { setText("period-error", `Окончание не может быть позже ${max.replace("T", " ")} (UTC+3).`); return; }
    customRange = { from, to };
    document.querySelectorAll(".period-button").forEach((item) => item.classList.remove("active"));
    loadDashboard();
  });
  loadDashboard();
});
