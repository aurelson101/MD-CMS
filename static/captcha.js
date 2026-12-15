// reCAPTCHA v3 : rien n'est chargé chez Google sans l'accord du visiteur.
// Sans accord, le formulaire reste désactivé et aucune requête n'est envoyée à Google.
(() => {
const KEY = "blog-rc-consent";
const store = {
  get() { try { return localStorage.getItem(KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(KEY, v); } catch { /* stockage indisponible : l'accord ne sera valable que pour cette page */ } },
};
let memo = store.get();
const forms = document.querySelectorAll("form[data-rc]");
if (forms.length) {
  const key = forms[0].dataset.rc;
  let loading;
  const load = () => (loading ||= new Promise((ok, ko) => {
    const s = document.createElement("script");
    s.src = "https://www.google.com/recaptcha/api.js?render=" + encodeURIComponent(key);
    s.async = true; s.onload = () => window.grecaptcha.ready(ok); s.onerror = ko;
    document.head.append(s);
  }));
  const el = (tag, props, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const notes = [];
  const refresh = () => {
    const yes = memo === "yes";
    for (const { f, note, btn, ok, off } of notes) {
      btn.disabled = !yes;
      ok.hidden = !yes; off.hidden = yes;
      note.classList.toggle("on", yes);
    }
  };
  for (const f of forms) {
    const btn = f.querySelector('button[type="submit"]');
    const accept = el("button", { type: "button", className: "rc-yes", textContent: "Autoriser reCAPTCHA" });
    const off = el("span", {}, "Pour limiter le spam, ce formulaire utilise Google reCAPTCHA. Google recevra votre adresse IP et des données techniques de votre navigation. Sans votre accord, rien n'est chargé chez Google et l'envoi est désactivé. ", accept);
    const revoke = el("button", { type: "button", className: "linklike", textContent: "Retirer mon accord" });
    const ok = el("span", {}, "reCAPTCHA autorisé. ", revoke);
    ok.hidden = true;
    const note = el("p", { className: "rcnote", role: "status" }, off, ok);
    btn.before(note);
    notes.push({ f, note, btn, ok, off });
    accept.addEventListener("click", () => { memo = "yes"; store.set("yes"); refresh(); load().catch(() => {}); });
    revoke.addEventListener("click", () => { memo = "no"; store.set("no"); refresh(); });
    f.addEventListener("submit", async (e) => {
      const field = f.querySelector('[name="g-recaptcha-response"]');
      if (memo !== "yes") { e.preventDefault(); return; }
      if (!field || field.value) return;
      e.preventDefault();
      try { field.value = await (await load(), window.grecaptcha.execute(key, { action: f.dataset.action || "comment" })); f.submit(); }
      catch { window.alert("Le contrôle anti-spam n'a pas pu se charger. Réessayez dans un instant."); }
    });
  }
  refresh();
  if (memo === "yes") forms[0].addEventListener("focusin", () => { load().catch(() => {}); }, { once: true });
}
})();
