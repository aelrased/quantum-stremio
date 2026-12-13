// File search: if the visitor saved their settings on this device (Configure → "Remember my
// settings"), open hoster links through their own debrid account. Copy buttons keep the
// key-free link so keys never end up on the clipboard.
(() => {
  const STORE_KEY = "quantum:config";
  const LABELS = {
    realdebrid: "Real-Debrid",
    torbox: "TorBox",
    alldebrid: "AllDebrid",
    debridlink: "Debrid-Link",
    premiumize: "Premiumize",
    offcloud: "Offcloud",
  };

  let encoded = null;
  try {
    encoded = window.localStorage.getItem(STORE_KEY);
  } catch {
    encoded = null;
  }
  if (!encoded) return;
  // Encrypted settings (ADR 0003) can't be read here, but the server opens them: links still go
  // through the visitor's own accounts, we just can't name them.
  const sealed = /^q1\.[A-Za-z0-9_.-]+$/.test(encoded);
  if (!sealed && !/^[A-Za-z0-9_-]+$/.test(encoded)) return;

  let config = null;
  if (!sealed) {
    try {
      const b64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
      config = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    } catch {
      return;
    }
  }
  const providers = Object.keys(config?.debrid || {}).filter((id) => LABELS[id]);
  const hosters = Object.keys(config?.files?.hosters || {});

  for (const link of document.querySelectorAll("a[data-open]")) {
    link.href = link.href.replace(/\/l\/([^/?#]+)$/, `/${encoded}/l/$1`);
  }

  const text = document.querySelector("[data-unlock-text]");
  if (text) {
    const via = providers.map((id) => LABELS[id]);
    if (hosters.length) via.push("your hoster logins");
    text.textContent = sealed
      ? "Opening links through the accounts in your encrypted settings saved on this device."
      : via.length
        ? `Opening links through your own ${via.join(", ")}, using the settings saved on this device.`
        : "Your saved settings have no debrid key, so FileJoker, K2S and TezFiles links open on the hoster's site.";
    document.getElementById("unlock")?.classList.add("ok");
  }
})();
