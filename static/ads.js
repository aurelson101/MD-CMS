// Google AdSense : rien n'est chargé chez Google tant que le visiteur n'a pas donné son accord.
(() => {
const KEY = "blog-ads-consent";
const client = document.querySelector('meta[name="adsense-client"]')?.content;
const store = {
  get() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(KEY, v); } catch { /* stockage indisponible */ } },
};
let loaded = false;
function load() {
  if (loaded || !/^ca-pub-\d+$/.test(client || "")) return;
  loaded = true;
  const s = document.createElement("script");
  s.async = true; s.crossOrigin = "anonymous";
  s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(client);
  s.onload = () => document.querySelectorAll("ins.adsbygoogle").forEach(() => { try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch { /* bloc refusé */ } });
  document.head.append(s);
}
function banner() {
  const box = document.createElement("div");
  box.className = "consent"; box.setAttribute("role", "region"); box.setAttribute("aria-label", "Consentement publicitaire");
  const p = document.createElement("p");
  p.textContent = "Ce site affiche de la publicité Google AdSense, qui peut utiliser des cookies. Acceptez-vous leur chargement ?";
  const yes = Object.assign(document.createElement("button"), { type: "button", textContent: "Accepter", className: "yes" });
  const no = Object.assign(document.createElement("button"), { type: "button", textContent: "Refuser", className: "no" });
  const done = (v) => { store.set(v); box.remove(); if (v === "yes") load(); };
  yes.addEventListener("click", () => done("yes")); no.addEventListener("click", () => done("no"));
  box.append(p, yes, no);
  document.body.append(box);
}
const v = store.get();
if (v === "yes") load(); else if (v !== "no") banner();
const foot = document.querySelector("footer span:last-child");
if (foot) {
  const b = Object.assign(document.createElement("button"), { type: "button", textContent: "Publicité", className: "linklike" });
  b.addEventListener("click", () => { store.set(""); document.querySelector(".consent")?.remove(); banner(); });
  foot.append(" · ", b);
}
})();
