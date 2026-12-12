// Quantum — small progressive enhancements shared by every page. Pages work without it.
(() => {
  let toastTimer;
  function toast(message) {
    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback for browsers without async clipboard (older iOS, insecure origins).
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      area.remove();
      return ok;
    }
  }

  document.addEventListener("click", async (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-copy]") : null;
    if (!target) return;
    event.preventDefault();
    const text = target.getAttribute("data-copy");
    if (!text) return;
    const ok = await copyText(text);
    toast(ok ? target.getAttribute("data-copied") || "Link copied" : "Copy failed — select the link manually");
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && target.hasAttribute("data-autosubmit") && target.form) {
      target.form.requestSubmit ? target.form.requestSubmit() : target.form.submit();
    }
  });

  // "/" focuses the page search box, like most search UIs.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    const active = document.activeElement;
    if (active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
    const search = document.querySelector("[data-search]");
    if (search instanceof HTMLInputElement) {
      event.preventDefault();
      search.focus();
      search.select();
    }
  });

  // Posters that fail to load (no artwork found) are removed so the card falls back to text only.
  document.addEventListener(
    "error",
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement) || !img.hasAttribute("data-poster")) return;
      img.closest(".has-poster")?.classList.remove("has-poster");
      img.remove();
    },
    true,
  );

  // …including any that already failed before this script ran.
  for (const img of document.querySelectorAll("img[data-poster]")) {
    if (img instanceof HTMLImageElement && img.complete && img.naturalWidth === 0) {
      img.closest(".has-poster")?.classList.remove("has-poster");
      img.remove();
    }
  }

  window.Quantum = { toast, copyText };
})();
