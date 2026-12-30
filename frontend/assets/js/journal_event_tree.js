(() => {
  const builtIn = {
    Data: "Данные", InfoBase: "Информационная база", Job: "Фоновое задание",
    Session: "Сеанс", Transaction: "Транзакция", User: "Пользователь", PerformError: "Ошибка выполнения",
    "Data.New": "Добавление", "Data.Update": "Изменение", "Data.Post": "Проведение",
    "Data.Unpost": "Отмена проведения",
    "InfoBase.ConfigExtensionUpdate": "Обновление расширения конфигурации",
    "InfoBase.DBConfigExtensionUpdate": "Обновление расширения конфигурации базы данных",
    "Job.Cancel": "Отмена", "Job.Fail": "Ошибка", "Job.Start": "Начало", "Job.Succeed": "Завершение",
    "Session.Authentication": "Аутентификация", "Session.AuthenticationError": "Ошибка аутентификации",
    "Session.Start": "Начало", "Session.Finish": "Завершение",
    "Transaction.Begin": "Начало", "Transaction.Commit": "Фиксация", "Transaction.Rollback": "Отмена",
    "User.Update": "Изменение",
  };
  const collator = new Intl.Collator("ru", { numeric: true });

  function path(name) {
    const standard = /^_\$([^$]+)\$_(?:\.(.*))?$/.exec(name);
    if (!standard) return name.split(".").map((part) => part.trim()).filter(Boolean);
    const [, root, tail] = standard;
    return [
      { key: "_$" + root + "$_", label: builtIn[root] || root },
      ...(tail ? tail.split(".").map((part, i, parts) => ({
        key: part, label: builtIn[root + "." + parts.slice(0, i + 1).join(".")] || part,
      })) : []),
    ];
  }

  function build(names) {
    const root = { children: new Map(), leaves: [] };
    names.forEach((name, index) => {
      const parts = path(name);
      let branch = root;
      for (const part of parts.length ? parts : [name]) {
        const { key, label } = typeof part === "string" ? { key: part, label: part } : part;
        if (!branch.children.has(key)) branch.children.set(key, { label, children: new Map(), leaves: [] });
        branch = branch.children.get(key);
      }
      branch.leaves.push({ name, index });
    });
    function flatten(branch, labels = []) {
      const trail = branch.label ? [...labels, branch.label] : labels;
      for (const leaf of branch.leaves) leaf.search = normalize(trail.join(" ") + " " + leaf.name);
      branch.groups = [...branch.children.values()].sort((a, b) => collator.compare(a.label, b.label));
      branch.indexes = [...branch.leaves.map(({ index }) => index), ...branch.groups.flatMap((child) => flatten(child, trail))];
      return branch.indexes;
    }
    flatten(root);
    return root;
  }

  function normalize(value) {
    return value.toLocaleLowerCase("ru").replaceAll("ё", "е");
  }

  function create(tag, label, className) {
    const node = document.createElement(tag);
    if (label !== undefined) node.textContent = label;
    if (className) node.className = className;
    return node;
  }

  function encode(version, size, selected) {
    if (!selected.size || selected.size === size) return "";
    const mask = new Uint8Array(Math.ceil(size / 8));
    for (const index of selected) mask[index >> 3] |= 1 << (index % 8);
    const data = btoa(Array.from(mask, (value) => String.fromCharCode(value)).join(""));
    return version + "." + data.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  }

  function picker(names, version, onApply) {
    const root = build(names);
    const dialog = document.getElementById("journal-event-picker");
    const trigger = document.getElementById("journal-event-trigger");
    const search = document.getElementById("journal-event-search");
    const container = document.getElementById("journal-event-options");
    const count = document.getElementById("journal-event-count");
    const expanded = new Set();
    let applied = new Set();
    let draft = new Set();
    let toggles = [];

    function caption() {
      count.textContent = draft.size ? `Выбрано: ${draft.size} из ${names.length}` : "Без отбора по событию";
      for (const { input, ids } of toggles) {
        const checked = ids.reduce((n, id) => n + Number(draft.has(id)), 0);
        input.checked = checked === ids.length;
        input.indeterminate = checked > 0 && checked < ids.length;
      }
    }

    function checkbox(label, ids, title) {
      const name = create("label", undefined, "journal-tree-check");
      const input = create("input");
      input.type = "checkbox";
      input.addEventListener("change", () => {
        for (const index of ids) {
          if (input.checked) draft.add(index);
          else draft.delete(index);
        }
        caption();
      });
      if (title) name.title = title;
      name.append(input, create("span", label));
      toggles.push({ input, ids });
      return name;
    }

    function render() {
      const terms = normalize(search.value).trim().split(/\s+/).filter(Boolean);
      toggles = [];
      const matches = (leaf) => terms.every((term) => leaf.search.includes(term));
      function tree(branch, isRoot = false) {
        const groups = branch.groups.map((child) => tree(child)).filter(Boolean);
        const leaves = branch.leaves.filter(matches);
        if (!groups.length && !leaves.length && !isRoot) return null;
        if (!isRoot && !branch.groups.length && leaves.length === 1) {
          const item = create("li", undefined, "journal-tree-leaf");
          item.append(checkbox(branch.label, [leaves[0].index], leaves[0].name));
          return item;
        }
        const list = create("ul");
        for (const leaf of leaves) {
          const item = create("li", undefined, "journal-tree-leaf");
          item.append(checkbox(branch.label || leaf.name, [leaf.index], leaf.name));
          list.append(item);
        }
        list.append(...groups);
        if (isRoot) return list;
        const item = create("li");
        const row = create("div", undefined, "journal-tree-branch");
        const toggle = create("button", undefined, "journal-tree-toggle");
        toggle.type = "button";
        toggle.setAttribute("aria-label", branch.label);
        const show = (open) => {
          list.hidden = !open;
          toggle.textContent = open ? "▾" : "▸";
          toggle.setAttribute("aria-expanded", String(open));
        };
        show(Boolean(terms.length) || expanded.has(branch));
        toggle.addEventListener("click", () => {
          const open = list.hidden;
          if (!terms.length) {
            if (open) expanded.add(branch);
            else expanded.delete(branch);
          }
          show(open);
        });
        row.append(toggle, checkbox(branch.label, branch.indexes));
        item.append(row, list);
        return item;
      }

      const result = tree(root, true);
      container.replaceChildren(result.childElementCount
        ? result : create("p", "Подходящих событий нет.", "subtitle"));
      caption();
    }

    trigger.addEventListener("click", () => {
      draft = new Set(applied);
      search.value = "";
      render();
      dialog.showModal();
      search.focus();
    });
    search.addEventListener("input", render);
    document.getElementById("journal-event-reset").addEventListener("click", () => {
      draft.clear();
      caption();
    });
    document.getElementById("journal-event-cancel").addEventListener("click", () => dialog.close());
    document.getElementById("journal-event-apply").addEventListener("click", () => {
      applied = draft.size === names.length ? new Set() : new Set(draft);
      trigger.textContent = applied.size ? `Выбрано событий: ${applied.size}` : "Все события";
      dialog.close();
      onApply();
    });
    return () => encode(version, names.length, applied);
  }

  window.journalEventTree = { picker };
})();
