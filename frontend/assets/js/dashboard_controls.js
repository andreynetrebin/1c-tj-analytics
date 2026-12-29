(() => {
  const presets = [
    ["24h", "24 часа", 24], ["today", "Сегодня", null], ["3h", "3 часа", 3],
    ["7d", "7 дней", 7 * 24], ["14d", "14 дней", 14 * 24],
  ];
  const moscowOffset = 3 * 60 * 60 * 1000;

  function periodPresets(form, apply) {
    const container = form.querySelector("[data-period-presets]");
    const from = form.elements.date_from;
    const to = form.elements.date_to;
    function select(active) {
      for (const button of container.querySelectorAll("button")) {
        button.classList.toggle("active", button === active);
        button.setAttribute("aria-pressed", String(button === active));
      }
    }
    for (const [id, label, hours] of presets) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.period = id;
      button.textContent = label;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        const now = new Date(Date.now() + moscowOffset);
        const length = from.step === "1" ? 19 : 16;
        const midnight = length === 19 ? "T00:00:00" : "T00:00";
        const end = now.toISOString().slice(0, length);
        const start = hours === null
          ? end.slice(0, 10) + midnight
          : new Date(now.getTime() - hours * 3600000).toISOString().slice(0, length);
        from.value = start;
        to.value = start === end ? end.slice(0, 10) + "T00:01" : end;
        select(button);
        apply();
      });
      container.append(button);
    }
    for (const input of [from, to]) input.addEventListener("input", () => select(null));
  }

  function sortHeaders(head, field, direction, onChange) {
    const state = { field, direction };
    const headings = [...head.querySelectorAll("th[data-column]")];
    function update() {
      for (const heading of headings) {
        const active = heading.dataset.column === state.field;
        if (active) heading.setAttribute("aria-sort", state.direction === "asc" ? "ascending" : "descending");
        else heading.removeAttribute("aria-sort");
        heading.querySelector(".sort-indicator").textContent = active ? (state.direction === "asc" ? "▲" : "▼") : "↕";
      }
    }
    for (const heading of headings) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "locks-sort";
      const label = document.createElement("span");
      label.textContent = heading.textContent;
      const indicator = document.createElement("span");
      indicator.className = "sort-indicator";
      indicator.setAttribute("aria-hidden", "true");
      button.append(label, indicator);
      heading.replaceChildren(button);
      button.addEventListener("click", () => {
        const next = heading.dataset.column;
        state.direction = next === state.field && state.direction === "asc" ? "desc" : "asc";
        state.field = next;
        update();
        onChange();
      });
    }
    update();
    return state;
  }

  window.dashboardControls = { periodPresets, sortHeaders };
})();
