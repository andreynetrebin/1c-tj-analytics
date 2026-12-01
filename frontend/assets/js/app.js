const numberFormatter = new Intl.NumberFormat("ru-RU");

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function setConnectionStatus(state, label) {
  const element = document.getElementById("connection-status");
  element.dataset.state = state;
  element.querySelector("span:last-child").textContent = label;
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
      setConnectionStatus("error", "ClickHouse недоступен");
      throw new Error("Не удалось подключиться к ClickHouse. Проверьте настройки backend/.env.");
    }

    const overviewResponse = await fetch("/api/overview", { cache: "no-store" });
    if (!overviewResponse.ok) {
      const detail = await overviewResponse.json().catch(() => ({}));
      throw new Error(detail.detail || "Не удалось получить обзорные показатели");
    }

    const overview = await overviewResponse.json();
    setText("events-total", numberFormatter.format(overview.events_total));
    setText("connections-total", numberFormatter.format(overview.connections_total));
    setText("last-event-at", overview.last_event_at || "Нет данных");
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
  document.getElementById("refresh-button").addEventListener("click", loadDashboard);
  loadDashboard();
});
