// Thème clair / sombre : suit le système par défaut, le choix manuel est mémorisé dans ce navigateur
(() => {
  const K = "blog-theme", root = document.documentElement;
  try { const t = localStorage.getItem(K); if (t === "light" || t === "dark") root.dataset.theme = t; } catch { /* stockage indisponible */ }
  const eff = () => root.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  document.addEventListener("DOMContentLoaded", () => {
    const host = document.querySelector(".topbar") || document.querySelector(".masthead"); if (!host) return;
    const b = document.createElement("button"); b.type = "button"; b.className = "themebtn";
    const show = () => { const l = eff() === "light"; b.textContent = l ? "☾" : "☀"; b.title = b.ariaLabel = l ? "Passer en thème sombre" : "Passer en thème clair"; };
    b.addEventListener("click", () => { const n = eff() === "light" ? "dark" : "light"; root.dataset.theme = n; try { localStorage.setItem(K, n); } catch { /* ignoré */ } show(); });
    show(); host.append(b);
  });
})();
