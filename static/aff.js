// Comptage anonyme et facultatif des clics sur les encarts (sendBeacon : ne retarde pas la navigation, aucun cookie, aucune donnée personnelle).
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest("a[data-aff]");
  if (!a || !navigator.sendBeacon) return;
  navigator.sendBeacon("/api/aff", new Blob([JSON.stringify({ i: a.dataset.aff })], { type: "application/json" }));
});
