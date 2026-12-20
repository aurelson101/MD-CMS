// Exécute `task` (asynchrone, ne rejette jamais) une seule fois à la fois. Les appels reçus PENDANT une exécution partagent UNE seule exécution
// suivante, lancée après l'appel : elle voit donc toujours les modifications faites avant lui, sans empiler une exécution par appel.
export function coalesce(task) {
  let running = null, waiting = null;
  const start = () => { const p = Promise.resolve().then(task); running = p; p.then(() => { if (running === p && !waiting) running = null; }, () => { if (running === p && !waiting) running = null; }); return p; };
  return () => (!running ? start() : (waiting ??= running.then(() => {}, () => {}).then(() => { waiting = null; return start(); })));
}
