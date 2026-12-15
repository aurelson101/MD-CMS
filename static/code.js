// Bouton « Copier » sur les blocs de code (aucune dépendance, aucun script inline).
for (const box of document.querySelectorAll(".code")) {
  const head = box.querySelector(".codehead"), code = box.querySelector("code");
  if (!head || !code) continue;
  const b = document.createElement("button");
  b.type = "button"; b.className = "copy"; b.textContent = "Copier";
  b.setAttribute("aria-label", "Copier le code dans le presse-papiers");
  b.addEventListener("click", async () => {
    const text = code.textContent.replace(/\n$/, "");
    try { await navigator.clipboard.writeText(text); }
    catch {
      const t = Object.assign(document.createElement("textarea"), { value: text });
      document.body.append(t); t.select(); try { document.execCommand("copy"); } catch { /* ignoré */ } t.remove();
    }
    b.textContent = "Copié ✓"; b.classList.add("done");
    setTimeout(() => { b.textContent = "Copier"; b.classList.remove("done"); }, 1800);
  });
  head.append(b);
}
