// Plugin d'exemple. MD-CMS l'exécute dans un processus isolé : lecture limitée à ce dossier, aucune écriture, aucun sous-processus, environnement vide.
// handle(event, payload, ctx) est appelé pour :
//   - "admin.page"        (permission admin-page)  : renvoyer { title, markdown } ; le Markdown est rendu et assaini par MD-CMS (aucun HTML du plugin n'est repris tel quel)
//   - "content.published" (permission events)      : payload = { kind, slug, title, url, date } ; la valeur renvoyée est ignorée
// payload.posts (permission read-content) : [{ slug, title, url, date, tags, description }] des contenus publiés. ctx.settings : valeurs des réglages du plugin.
export async function handle(event, payload, ctx) {
  if (event === "admin.page") {
    const posts = (payload.posts || []).slice(0, Number(ctx.settings.limite) || 10);
    return {
      title: "Bonjour",
      markdown: `${ctx.settings.message}\n\n## Vos derniers articles\n\n${posts.map((p) => `- [${p.title}](${p.url}) — ${p.date}`).join("\n") || "Aucun article publié."}`,
    };
  }
  return null;
}
