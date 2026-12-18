(() => {
  const links = [
    { href: "/wms_tsd", label: "События ТСД WMS", section: true },
    { href: "/locks", label: "Блокировки WMS", short: "WMS" },
    { href: "/locks/ut", label: "Блокировки УТ", short: "УТ" },
    { href: "/performance", label: "Производительность", soon: true },
    { href: "/events", label: "Исследователь событий", soon: true },
  ];

  document.addEventListener("DOMContentLoaded", () => {
    const sidebar = document.getElementById("app-sidebar");
    if (!sidebar) return;
    const rawPath = window.location.pathname;
    const currentPath = rawPath.length > 1 && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;

    const brand = document.createElement("a");
    brand.className = "brand";
    brand.href = "/wms_tsd";
    brand.innerHTML = '<span class="brand-mark">TJ</span><span><strong>1C TJ Analytics</strong><small>Анализ техжурнала</small></span>';

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "sidebar-toggle";
    toggle.textContent = "‹";
    toggle.setAttribute("aria-label", "Свернуть боковую панель");
    toggle.title = "Свернуть боковую панель";
    const collapsed = localStorage.getItem("tj-sidebar-collapsed") === "1";
    sidebar.classList.toggle("collapsed", collapsed);
    toggle.textContent = collapsed ? "›" : "‹";
    toggle.addEventListener("click", () => {
      const isCollapsed = sidebar.classList.toggle("collapsed");
      document.body.classList.toggle("sidebar-collapsed", isCollapsed);
      toggle.textContent = isCollapsed ? "›" : "‹";
      toggle.title = isCollapsed ? "Развернуть боковую панель" : "Свернуть боковую панель";
      toggle.setAttribute("aria-label", toggle.title);
      localStorage.setItem("tj-sidebar-collapsed", isCollapsed ? "1" : "0");
    });
    document.body.classList.toggle("sidebar-collapsed", collapsed);

    const nav = document.createElement("nav");
    nav.className = "navigation";
    nav.setAttribute("aria-label", "Основная навигация");

    links.forEach((item) => {
      const link = document.createElement("a");
      const active = currentPath === item.href || (item.section && currentPath.startsWith(item.href + "/"));
      link.className = "nav-link" + (active ? " active" : "");
      link.href = item.href;
      link.textContent = item.label;
      link.dataset.short = item.short || (item.label === "События ТСД WMS" ? "ТСД" : item.label.slice(0, 1));
      link.title = item.label;
      if (item.soon) {
        const badge = document.createElement("span");
        badge.textContent = "скоро";
        link.appendChild(document.createTextNode(" "));
        link.appendChild(badge);
      }
      nav.appendChild(link);
    });

    const footer = document.createElement("div");
    footer.className = "sidebar-footer";
    footer.textContent = "ClickHouse · технологический журнал 1С";
    sidebar.replaceChildren(brand, toggle, nav, footer);
  });
})();
