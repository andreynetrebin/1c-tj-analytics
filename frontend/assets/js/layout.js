(() => {
  const links = [
    { href: "/overview", label: "Обзор" },
    { href: "/wms_tsd", label: "События ТСД WMS" },
    { href: "/locks", label: "Блокировки", soon: true },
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
    brand.href = "/overview";
    brand.innerHTML = '<span class="brand-mark">TJ</span><span><strong>1C TJ Analytics</strong><small>Анализ техжурнала</small></span>';

    const nav = document.createElement("nav");
    nav.className = "navigation";
    nav.setAttribute("aria-label", "Основная навигация");

    links.forEach((item) => {
      const link = document.createElement("a");
      link.className = "nav-link" + (currentPath === item.href ? " active" : "");
      link.href = item.href;
      link.textContent = item.label;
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
    sidebar.replaceChildren(brand, nav, footer);
  });
})();
