// Plugin d'exemple qui MODIFIE LE SITE. MD-CMS l'appelle à chaque génération (événement « site.build ») dans un processus isolé et applique ce qu'il renvoie
// APRÈS validation : rien n'est repris tel quel (pas de script, pas de HTML brut, pas d'image ni de style externes, jamais de page existante écrasée).
//   head   (permission site-head)   : balises « meta » (liste fermée de noms), « link » (rel me / author / alternate flux), « jsonld »
//   blocks (permission site-blocks) : { place: "footer" | "post-end" | "sidebar", title?, markdown }
//   pages  (permission site-pages)  : { slug, title, description?, markdown, noindex? } à une adresse encore libre
//   css    (permission site-style)  : une feuille de style sans ressource externe
// payload.site = { title, url, lang, description } ; payload.posts (permission read-content) = [{ slug, title, url, date, tags, description }].
// Les titres viennent des contenus (donc d'un import WordPress, d'un invité…) : du TEXTE NON FIABLE. Avant de les mettre dans du Markdown, on retire ce qui en change la structure (le moteur de MD-CMS n'interprète pas les échappements par « \\ »).
const texte = (t) => String(t ?? "").replace(/[\\`*_\[\]()<>!|#]/g, " ");
export async function handle(event, payload, ctx) {
  if (event !== "site.build") return null;
  const posts = (payload.posts || []).slice(0, 200);
  return {
    head: [{ tag: "meta", name: "theme-color", content: String(ctx.settings.couleur || "#0b64a8") }],
    blocks: [
      { place: "footer", markdown: String(ctx.settings.mention || "") },
      { place: "post-end", markdown: "Merci de votre lecture. Tous les articles sont listés dans le [plan du site](/plan/)." },
    ],
    pages: [
      { slug: "plan", title: "Plan du site", description: "Tous les articles du site.", markdown: `${posts.map((p) => `- [${texte(p.title)}](/${p.slug}/) — ${texte(p.date)}`).join("\n") || "Aucun article."}` },
      { slug: "notes-internes", title: "Notes", markdown: "Page publique mais non indexée.", noindex: true },
    ],
    css: ".plugin-block { font-size: .92rem; opacity: .9; }",
  };
}
