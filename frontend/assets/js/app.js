const numberFormatter = new Intl.NumberFormat("ru-RU");
const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const shortDateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
let selectedPeriod = "24h";
let timelineChart = null;
let typesChart = null;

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
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

function initCharts() {
  if (!window.echarts) return;
  timelineChart = echarts.init(document.getElementById("events-timeline"));
  typesChart = echarts.init(document.getElementById("events-by-type"));
  window.addEventListener("resize", () => {
    timelineChart?.resize();
    typesChart?.resize();
  });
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
    tooltip: {
      trigger: "axis",
      backgroundColor: "#172338",
      borderColor: "#334155",
      textStyle: { color: "#e5e7eb" },
    },
    xAxis: {
      type: "category",
      boundaryGap: false,
      data: labels,
      axisLabel: { color: "#8493aa", hideOverlap: true },
      axisLine: { lineStyle: { color: "#334155" } },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      axisLabel: { color: "#8493aa" },
      splitLine: { lineStyle: { color: "#263449" } },
    },
    series: [{
      name: "События",
      type: "line",
      smooth: true,
      showSymbol: false,
      data: rows.map((row) => row.events),
      lineStyle: { color: "#60a5fa", width: 2 },
      itemStyle: { color: "#60a5fa" },
      areaStyle: { color: "rgba(59, 130, 246, 0.16)" },
    }],
  }, true);
}

function renderTypes(rows) {
  document.getElementById("types-empty").hidden = rows.length > 0;
  if (!typesChart) return;
  if (rows.length === 0) { typesChart.clear(); return; }

  typesChart.setOption({
    animationDuration: 350,
    tooltip: {
      trigger: "item",
      backgroundColor: "#172338",
      borderColor: "#334155",
      textStyle: { color: "#e5e7eb" },
      formatter: (item) => `${item.name}: ${numberFormatter.format(item.value)} (${item.percent}%)`,
    },
    legend: {
      type: "scroll",
      orient: "vertical",
      right: 4,
      top: "middle",
      textStyle: { color: "#aab6c8", fontSize: 11 },
    },
    series: [{
      name: "Типы событий",
      type: "pie",
      radius: ["43%", "72%"],
      center: ["36%", "50%"],
      avoidLabelOverlap: true,
      itemStyle: { borderColor: "#111b2d", borderWidth: 3 },
      label: { show: false },
      emphasis: { label: { show: true, color: "#f8fafc", fontSize: 13, fontWeight: "bold" } },
      data: rows.map((row) => ({ name: row.event_name, value: row.events })),
    }],
  }, true);
}

async function loadDashboard() {
  const refreshButton = document.getElementById("refresh-button");
  const errorMessage = document.getElementById("error-message");
  refreshButton.disabled = true;
  errorMessage.textContent = "";
  setConnectionStatus("checking", "Проверка подключения…");

  try {
    const healthResponse = await fetch("/api/health", { cache: "no-store" });
    if (!healthResponse.ok) throw new Error("Backend API недоступен");
    const health = await healthResponse.json();

    setText("api-state", "Доступен");
    setText(
      "clickhouse-state",
      health.clickhouse === "connected" ? "Подключён" : "Нет соединения"
    );

    if (health.clickhouse !== "connected") {
      throw new Error("Не удалось подключиться к ClickHouse. Проверьте настройки backend/.env.");
    }

    const overviewResponse = await fetch(`/api/overview?period=${selectedPeriod}`, {
      cache: "no-store",
    });
    if (!overviewResponse.ok) {
      const detail = await overviewResponse.json().catch(() => ({}));
      throw new Error(detail.detail || "Не удалось получить обзорные показатели");
    }

    const overview = await overviewResponse.json();
    setText("events-total", numberFormatter.format(overview.events_total));
    setText("connections-total", numberFormatter.format(overview.connections_total));
    setText("last-event-at", formatDate(overview.last_event_at));

    renderTimeline(overview.events_timeline || []);
    renderTypes(overview.events_by_type || []);
    setText(
      "timeline-caption",
      selectedPeriod === "30d" ? "Количество событий по дням" : "Количество событий по часам"
    );
    setConnectionStatus("ok", "ClickHouse подключён");
  } catch (error) {
    setConnectionStatus("error", "Ошибка подключения");
    setText("api-state", "Проверить настройки");
    errorMessage.textContent = error.message;
  } finally {
    refreshButton.disabled = false;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initCharts();
  document.getElementById("refresh-button").addEventListener("click", loadDashboard);

  document.querySelectorAll(".period-button").forEach((button) => {
    button.addEventListener("click", () => {
      selectedPeriod = button.dataset.period;
      document.querySelectorAll(".period-button").forEach((item) => {
        item.classList.toggle("active", item === button);
      });
      loadDashboard();
    });
  });

  loadDashboard();
});
