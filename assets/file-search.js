// File search helpers: typeahead from the local index and a small recent-search list.
// Everything stays in this browser; the suggestions request never leaves the addon origin.
(() => {
  const input = document.getElementById("q");
  const list = document.getElementById("file-suggestions");
  const recent = document.getElementById("recent-searches");
  if (!(input instanceof HTMLInputElement) || !(list instanceof HTMLDataListElement)) return;

  const SEARCHES = "quantum:file-searches";
  const suggestUrl = new URL("api/files/suggest", document.baseURI).toString();
  let timer = 0;
  let controller = null;

  function options(items) {
    list.replaceChildren();
    for (const item of items) {
      const option = document.createElement("option");
      option.value = String(item.title || "");
      const meta = [item.hoster, item.quality].filter(Boolean).join(" · ");
      if (meta) option.label = meta;
      if (option.value) list.append(option);
    }
  }

  input.addEventListener("input", () => {
    window.clearTimeout(timer);
    const query = input.value.trim();
    if (query.length < 2) {
      options([]);
      return;
    }
    timer = window.setTimeout(async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const url = new URL(suggestUrl);
        url.searchParams.set("q", query);
        url.searchParams.set("limit", "8");
        const response = await fetch(url, { signal: controller.signal, headers: { accept: "application/json" } });
        if (!response.ok) return;
        const data = await response.json();
        options(Array.isArray(data?.suggestions) ? data.suggestions : []);
      } catch (error) {
        if (error?.name !== "AbortError") options([]);
      }
    }, 160);
  });

  function readSearches() {
    try {
      const parsed = JSON.parse(localStorage.getItem(SEARCHES) || "[]");
      return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string").slice(0, 6) : [];
    } catch {
      return [];
    }
  }

  function writeSearches(items) {
    try {
      localStorage.setItem(SEARCHES, JSON.stringify(items.slice(0, 6)));
    } catch {
      // Private mode or storage disabled: recent searches are simply unavailable.
    }
  }

  function renderRecent() {
    if (!(recent instanceof HTMLElement)) return;
    const items = readSearches();
    recent.replaceChildren();
    if (!items.length) {
      recent.hidden = true;
      return;
    }
    recent.hidden = false;
    const label = document.createElement("span");
    label.className = "hint m0";
    label.textContent = "Recent:";
    recent.append(label);
    for (const query of items) {
      const link = document.createElement("a");
      link.className = "chip";
      link.href = `${location.pathname}?q=${encodeURIComponent(query)}`;
      link.textContent = query;
      recent.append(link);
    }
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "linkish";
    clear.textContent = "Clear";
    clear.addEventListener("click", () => {
      writeSearches([]);
      renderRecent();
    });
    recent.append(clear);
  }

  function remember(query) {
    const value = query.trim();
    if (value.length < 2) return;
    const next = [value, ...readSearches().filter((item) => item.toLowerCase() !== value.toLowerCase())];
    writeSearches(next);
    renderRecent();
  }

  input.form?.addEventListener("submit", () => remember(input.value));
  if (input.value.trim().length >= 2) remember(input.value);
  renderRecent();

  // "/" focuses search unless the visitor is already typing somewhere.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return;
    }
    event.preventDefault();
    input.focus();
    input.select();
  });
})();
