// « Cet article vous a aidé ? » : avis anonyme (un par visiteur et par article), commentaire facultatif. Aucun cookie.
(() => {
  const box = document.querySelector(".helpful");
  if (!box) return;
  const slug = box.dataset.slug, key = "helpful:" + slug;
  const form = box.querySelector(".hp-form"), msg = box.querySelector(".hp-msg"), btns = [...box.querySelectorAll("[data-v]")], ta = form.querySelector("textarea");
  const store = { get: () => { try { return localStorage.getItem(key); } catch { return null; } }, set: (v) => { try { localStorage.setItem(key, v); } catch { /* ignoré */ } } };
  const send = async (v, c) => {
    const r = await fetch("/api/helpful", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ s: slug, v, c }) });
    if (!r.ok) throw new Error("envoi refusé");
  };
  const mark = (v) => btns.forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.v) === v)));
  const prev = store.get();
  if (prev !== null) { mark(Number(prev)); msg.textContent = "Merci pour votre retour."; }
  let vote = prev === null ? null : Number(prev);
  btns.forEach((b) => b.addEventListener("click", async () => {
    const v = Number(b.dataset.v);
    try { await send(v, ""); } catch { msg.textContent = "Envoi impossible pour le moment."; return; }
    vote = v; store.set(String(v)); mark(v);
    msg.textContent = "Merci pour votre retour.";
    form.hidden = false;
    ta.placeholder = v ? "Qu'avez-vous apprécié ?" : "Que manque-t-il ou qu'est-ce qui est incorrect ?";
  }));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const c = ta.value.trim();
    if (!c || vote === null) return;
    try { await send(vote, c); form.hidden = true; ta.value = ""; msg.textContent = "Merci, votre commentaire a été transmis."; }
    catch { msg.textContent = "Envoi impossible pour le moment."; }
  });
})();
