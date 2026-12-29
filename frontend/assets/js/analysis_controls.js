(() => {
  const offsetMs = 3 * 3600000;

  function parseTime(value) {
    if (!value) return NaN;
    const iso = String(value).trim().replace(" ", "T");
    return Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(iso) ? iso : iso + "+03:00");
  }

  function moscowInput(value) {
    const time = typeof value === "number" ? value : parseTime(value);
    return Number.isFinite(time) ? new Date(time + offsetMs).toISOString().slice(0, 19) : "";
  }

  function eventWindow(first, last) {
    const times = [parseTime(first), parseTime(last)].filter(Number.isFinite);
    if (!times.length) return null;
    return {
      date_from: moscowInput(Math.min(...times) - 60000),
      date_to: moscowInput(Math.ceil(Math.max(...times) / 1000) * 1000 + 61000),
    };
  }

  function link(path, params, label) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value != null && value !== "") query.set(key, value);
    }
    const a = document.createElement("a");
    a.href = `${path}?${query}`;
    a.textContent = label;
    return a;
  }

  function field(value) {
    if (value == null) return '""';
    let valueText = String(value);
    if (typeof value === "string" && (/^[\s\uFEFF]*[=+\-@\t\r\n]/.test(valueText) || /^\d{16,}$/.test(valueText))) {
      valueText = "'" + valueText;
    }
    return '"' + valueText.replaceAll('"', '""') + '"';
  }

  function csv(button, status, filename, columns, prepare) {
    let running;
    button.addEventListener("click", async () => {
      if (running) {
        running.abort();
        return;
      }
      const request = new AbortController();
      running = request;
      const previousLabel = button.textContent;
      button.textContent = "Отменить экспорт";
      const header = columns.map(([label]) => field(label)).join(";");
      const chunks = ["\uFEFF", header + "\r\n"];
      let offset = 0;
      try {
        const getPage = prepare();
        do {
          status.textContent = `Экспортировано строк: ${offset.toLocaleString("ru-RU")}`;
          const { rows, more } = await getPage(offset, request.signal);
          if (request.signal.aborted) return;
          if (!rows.length) break;
          chunks.push(rows.map((row) => columns.map(([, key]) => field(
            typeof key === "function" ? key(row) : row[key],
          )).join(";")).join("\r\n") + "\r\n");
          offset += rows.length;
          if (!more) break;
        } while (true);
        const url = URL.createObjectURL(new Blob(chunks, { type: "text/csv;charset=utf-8" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        status.textContent = `CSV · ${offset.toLocaleString("ru-RU")} строк`;
      } catch (failure) {
        if (!request.signal.aborted) status.textContent = failure.message || "Не удалось выгрузить CSV.";
      } finally {
        if (request.signal.aborted) status.textContent = "Экспорт отменён.";
        button.textContent = previousLabel;
        running = null;
      }
    });
  }

  function pageActions(exportId, statusId, ...args) {
    csv(document.getElementById(exportId), document.getElementById(statusId), ...args);
  }

  window.analysisControls = { moscowInput, eventWindow, link, pageActions };
})();
