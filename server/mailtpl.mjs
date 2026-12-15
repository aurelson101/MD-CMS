// Gabarit d'e-mail responsive (tables + styles en ligne, compatible Gmail/Outlook/Apple Mail/Proton).
// Mode sombre via prefers-color-scheme, bouton « bulletproof », pré-en-tête masqué, version texte jointe.
import { esc } from "../lib/markdown.mjs";
import { getSite, getEmails } from "../lib/config.mjs";

const BASE = { bg: "#eef1f4", card: "#ffffff", ink: "#1d2630", muted: "#5d6b79", line: "#d7dee5", accent: "#0a7d3e", btn: "#3ddc84", btnInk: "#06130b", head: "#0b0f14", headInk: "#e8eef4" };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/**
 * @param {object} o
 * @param {string} o.preheader   texte d'aperçu dans la boîte de réception
 * @param {string} o.title       titre principal
 * @param {string[]} o.paragraphs paragraphes (texte brut, échappé ici)
 * @param {{label:string,url:string}} [o.button]
 * @param {string} [o.meta]      ligne discrète sous le titre (date, tags…)
 * @param {string} [o.note]      petit texte sous le bouton (ex. validité du lien)
 * @param {string} [o.fallbackUrl] adresse affichée si le bouton ne fonctionne pas
 * @param {string} [o.footer]    texte de pied (raison de la réception)
 * @param {{label:string,url:string}} [o.footerLink]
 */
const HEX = /^#[0-9a-fA-F]{6}$/;
const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).reduce((a, c, i) => a + c * [0.299, 0.587, 0.114][i], 0);
// Couleurs de marque personnalisables (en-tête et bouton), validées au format #rrggbb ; le texte reste lisible automatiquement.
const brand = () => {
  const b = getEmails().brand || {}, o = {};
  if (HEX.test(b.head || "")) { o.head = b.head; o.headInk = lum(b.head) > 0.6 ? "#0b0f14" : "#e8eef4"; }
  if (HEX.test(b.btn || "")) { o.btn = b.btn; o.btnInk = lum(b.btn) > 0.5 ? "#06130b" : "#ffffff"; }
  return o;
};
export function renderMail(o) {
  const site = getSite(), C = { ...BASE, ...brand() };
  const url = (u) => esc(String(u));
  const paras = (o.paragraphs || []).map((p) => `<p style="margin:0 0 16px;font:16px/1.65 ${FONT};color:${C.ink}" class="ink">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const button = o.button ? `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px"><tr>
<td bgcolor="${C.btn}" style="border-radius:6px;background:${C.btn}" class="btn-cell">
<a href="${url(o.button.url)}" target="_blank" rel="noopener" style="display:inline-block;padding:13px 26px;font:700 15px/1 ${FONT};color:${C.btnInk};text-decoration:none;border-radius:6px" class="btn-link">${esc(o.button.label)}</a>
</td></tr></table>` : "";
  const fallback = o.fallbackUrl ? `<p style="margin:0 0 8px;font:13px/1.5 ${FONT};color:${C.muted}" class="muted">Le bouton ne fonctionne pas ? Copiez cette adresse dans votre navigateur :<br><a href="${url(o.fallbackUrl)}" style="color:${C.accent};word-break:break-all;font-family:${MONO};font-size:12px" class="lnk">${esc(o.fallbackUrl)}</a></p>` : "";
  const note = o.note ? `<p style="margin:0 0 8px;font:13px/1.5 ${FONT};color:${C.muted}" class="muted">${esc(o.note)}</p>` : "";
  const footerLink = o.footerLink ? ` · <a href="${url(o.footerLink.url)}" style="color:${C.muted};text-decoration:underline" class="muted">${esc(o.footerLink.label)}</a>` : "";

  const html = `<!doctype html>
<html lang="${esc(site.lang)}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${esc(o.title)}</title>
<style>
  body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
  table{border-collapse:collapse!important} img{border:0;max-width:100%}
  @media only screen and (max-width:620px){
    .container{width:100%!important} .px{padding-left:18px!important;padding-right:18px!important}
    .h1{font-size:22px!important} .btn-cell,.btn-link{display:block!important;text-align:center!important}
  }
  @media (prefers-color-scheme:dark){
    body,.bg{background:#0b0f14!important} .card{background:#111820!important;border-color:#1f2a36!important}
    .ink,.h1{color:#e8eef4!important} .muted{color:#9aa7b4!important} .lnk{color:#3ddc84!important}
    .head{background:#05080b!important}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${C.bg}" class="bg">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all">${esc(o.preheader || "")}${"&nbsp;&zwnj;".repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}" class="bg"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="container" style="width:600px;max-width:600px">
<tr><td class="head px" bgcolor="${C.head}" style="background:${C.head};padding:18px 28px;border-radius:10px 10px 0 0">
<a href="${url(site.url)}/" style="font:700 18px/1 ${MONO};color:${C.headInk};text-decoration:none"><span style="color:${C.btn}">&gt;_</span> ${esc(site.title)}</a>
</td></tr>
<tr><td class="card px" bgcolor="${C.card}" style="background:${C.card};padding:32px 28px 24px;border:1px solid ${C.line};border-top:0;border-radius:0 0 10px 10px">
<h1 class="h1 ink" style="margin:0 0 6px;font:700 26px/1.25 ${FONT};color:${C.ink}">${esc(o.title)}</h1>
${o.meta ? `<p style="margin:0 0 20px;font:12px/1.4 ${MONO};color:${C.muted}" class="muted">${esc(o.meta)}</p>` : '<div style="height:14px;line-height:14px">&nbsp;</div>'}
${paras}${button}${note}${fallback}
</td></tr>
<tr><td class="px" style="padding:18px 28px 0;text-align:center">
<p style="margin:0;font:12px/1.6 ${FONT};color:${C.muted}" class="muted">${esc(o.footer || `Message envoyé par ${site.title}.`)}${footerLink}</p>
<p style="margin:6px 0 0;font:12px/1.6 ${FONT};color:${C.muted}" class="muted"><a href="${url(site.url)}/" style="color:${C.muted}" class="muted">${esc(site.url.replace(/^https?:\/\//, ""))}</a></p>
</td></tr>
</table>
</td></tr></table>
${o.pixel ? `<img src="${url(o.pixel)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">` : ""}
</body></html>`;

  const text = [
    o.title, o.meta || "", "", ...(o.paragraphs || []), "",
    o.button ? `${o.button.label} : ${o.button.url}` : "", o.note || "", "", "--",
    o.footer || `Message envoyé par ${site.title}.`, o.footerLink ? `${o.footerLink.label} : ${o.footerLink.url}` : "", site.url,
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n").trim();
  return { html, text };
}

// ---------- Messages ----------
const SITE_URL = () => process.env.SITE_URL || getSite().url;

// Champs modifiables depuis l'admin. Les adresses (boutons, liens de désinscription…) ne sont jamais modifiables :
// un texte personnalisé ne peut donc pas rediriger un lecteur vers un autre site.
export const FIELDS = {
  subject: { label: "Objet du message", max: 150, line: true },
  preheader: { label: "Texte d'aperçu (affiché dans la boîte de réception)", max: 150, line: true },
  title: { label: "Titre", max: 120, line: true },
  intro: { label: "Texte (séparez les paragraphes par une ligne vide)", max: 1500, line: false },
  button: { label: "Texte du bouton", max: 40, line: true },
  note: { label: "Petite note sous le bouton", max: 300, line: false },
  footer: { label: "Pied de message", max: 300, line: true },
  footerlink: { label: "Texte du lien de pied de message", max: 60, line: true },
};
export const VARS = {
  site: "nom du blog", article: "titre de l'article", titre: "titre de l'article", nom: "nom de la personne", ip: "adresse IP de la connexion",
};
export const SPEC = {
  reset: { label: "Réinitialisation du mot de passe", when: "Envoyé à l'administrateur qui demande un nouveau mot de passe.", vars: ["site"], fields: {
    subject: "Réinitialisation de votre mot de passe", preheader: "Lien valable 30 minutes, à usage unique.", title: "Réinitialiser le mot de passe",
    intro: "Une réinitialisation du mot de passe de l'administration du blog a été demandée.\n\nCliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe. Votre authentification à deux facteurs restera exigée à la connexion.",
    button: "Choisir un nouveau mot de passe", note: "Ce lien expire dans 30 minutes et ne fonctionne qu'une seule fois. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : votre mot de passe ne sera pas modifié.",
    footer: "Message de sécurité envoyé automatiquement." } },
  confirm: { label: "Confirmation d'inscription à la newsletter", when: "Envoyé au lecteur qui s'inscrit, pour confirmer son adresse.", vars: ["site"], fields: {
    subject: "Confirmez votre inscription — {{site}}", preheader: "Un clic pour confirmer votre inscription.", title: "Confirmez votre inscription",
    intro: "Vous avez demandé à recevoir les nouveaux articles de {{site}} par e-mail.\n\nConfirmez votre adresse pour finaliser l'inscription.",
    button: "Confirmer mon inscription", note: "Ce lien est valable 7 jours. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : rien ne sera enregistré.",
    footer: "Vous recevez ce message suite à une demande d'inscription sur le site." } },
  newsletter: { label: "Newsletter (nouvel article)", when: "Envoyé aux abonnés confirmés pour chaque article. Le résumé de l'article est repris automatiquement.", vars: ["site", "titre"], fields: {
    subject: "{{titre}}", button: "Lire l'article", footer: "Vous recevez ce message car vous êtes abonné(e) à {{site}}.", footerlink: "Se désinscrire" } },
  comment: { label: "Notification de commentaire (pour vous)", when: "Envoyé à l'administrateur à chaque nouveau commentaire, avec les liens de modération.", vars: ["site", "article", "nom"], fields: {
    subject: "Nouveau commentaire sur « {{article}} »", title: "Nouveau commentaire à modérer", button: "Modérer le commentaire", footer: "Notification de modération." } },
  approved: { label: "Commentaire publié (au lecteur)", when: "Envoyé au lecteur dont le commentaire vient d'être approuvé, s'il a demandé à être prévenu.", vars: ["site", "article"], fields: {
    subject: "Votre commentaire est publié — {{article}}", preheader: "Votre commentaire est maintenant visible sur le blog.", title: "Votre commentaire est publié",
    intro: "Merci pour votre participation, votre commentaire vient d'être approuvé :", button: "Voir le commentaire",
    footer: "Vous recevez ce message car vous avez demandé à être prévenu(e)." } },
  reply: { label: "Réponse à un commentaire (au lecteur)", when: "Envoyé au lecteur quand quelqu'un répond à son commentaire.", vars: ["site", "article", "nom"], fields: {
    subject: "Nouvelle réponse à votre commentaire — {{article}}", title: "Une réponse à votre commentaire", intro: "{{nom}} a répondu à votre commentaire :",
    button: "Voir la réponse", footer: "Vous recevez ce message car vous avez demandé à être prévenu(e) des réponses.", footerlink: "Ne plus être prévenu(e)" } },
  alert: { label: "Alerte de nouvelle connexion", when: "Envoyé à l'administrateur quand une connexion a lieu depuis une adresse IP inconnue.", vars: ["site", "ip"], fields: {
    subject: "Nouvelle connexion à l'administration du blog", title: "Nouvelle connexion détectée",
    intro: "Si ce n'était pas vous, changez immédiatement votre mot de passe et régénérez vos codes de secours.", button: "Sécuriser mon compte",
    footer: "Alerte de sécurité envoyée automatiquement." } },
  test: { label: "Message de test", when: "Envoyé quand vous testez la configuration d'envoi.", vars: ["site"], fields: {
    subject: "Test d'envoi — gabarit e-mail", preheader: "Vérification de l'affichage du gabarit.", title: "Test du gabarit d'e-mail",
    intro: "Si ce message s'affiche correctement sur ordinateur, tablette et smartphone, en mode clair comme en mode sombre, le gabarit est prêt.\n\nL'envoi passe par blog@example.com en SMTP chiffré (STARTTLS).",
    button: "Ouvrir le blog" } },
};

const fill = (s, v) => String(s).replace(/\{\{(\w+)\}\}/g, (_, k) => (k in v ? String(v[k]) : ""));
const paras = (s) => String(s || "").split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
// Texte du modèle : valeur personnalisée (config/emails.json) sinon valeur par défaut, variables remplacées.
const tpl = (key, vars = {}) => {
  const def = SPEC[key].fields, own = getEmails().templates?.[key] || {}, v = { site: getSite().title, ...vars }, out = {};
  for (const f of Object.keys(def)) out[f] = fill(typeof own[f] === "string" && own[f].trim() ? own[f] : def[f], v).trim();
  return out;
};

export const resetMail = ({ url }) => { const t = tpl("reset"); return { subject: t.subject, ...renderMail({
  preheader: t.preheader, title: t.title, paragraphs: paras(t.intro), button: { label: t.button, url }, note: t.note, fallbackUrl: url, footer: t.footer }) }; };

export const confirmMail = ({ url }) => { const t = tpl("confirm"); return { subject: t.subject, ...renderMail({
  preheader: t.preheader, title: t.title, paragraphs: paras(t.intro), button: { label: t.button, url }, note: t.note, fallbackUrl: url, footer: t.footer }) }; };

export const newsletterMail = ({ post, unsubscribeUrl, pixelUrl }) => {
  const t = tpl("newsletter", { titre: post.title, article: post.title });
  return { subject: t.subject, ...renderMail({
    preheader: post.description || post.excerpt || post.title, title: post.title,
    meta: [post.date, ...(post.tags || []).slice(0, 4).map((x) => `#${x}`)].filter(Boolean).join("  ·  "),
    paragraphs: [post.description || post.excerpt || ""].filter(Boolean),
    button: { label: t.button, url: `${SITE_URL()}/api/go?s=${post.slug}` }, footer: t.footer, footerLink: { label: t.footerlink, url: unsubscribeUrl }, pixel: pixelUrl }) };
};

export const commentMail = ({ postTitle, postUrl, name, body, moderateUrl, approveUrl, deleteUrl, spamUrl }) => {
  const t = tpl("comment", { article: postTitle, nom: name });
  return { subject: t.subject, ...renderMail({
    preheader: `${name} : ${body.slice(0, 90)}`, title: t.title, meta: `Article : ${postTitle}`,
    paragraphs: [`De : ${name}`, body, ...(approveUrl ? [`Approuver en un clic : ${approveUrl}`, `Marquer comme spam : ${spamUrl}`, `Supprimer : ${deleteUrl}`] : [])],
    button: { label: t.button, url: moderateUrl }, note: `Article concerné : ${postUrl}`, footer: t.footer }) };
};

export const loginAlertMail = ({ ip, ua, when }) => {
  const t = tpl("alert", { ip });
  return { subject: t.subject, ...renderMail({
    preheader: `Connexion depuis l'adresse ${ip}`, title: t.title, meta: when,
    paragraphs: [`Une connexion a eu lieu depuis une adresse IP jamais utilisée auparavant : ${ip}.`, `Navigateur : ${ua || "inconnu"}`, ...paras(t.intro)],
    button: { label: t.button, url: `${SITE_URL()}/admin/profile` }, footer: t.footer }) };
};

export const testMail = () => { const t = tpl("test"); return { subject: t.subject, ...renderMail({
  preheader: t.preheader, title: t.title, paragraphs: paras(t.intro), button: { label: t.button, url: `${SITE_URL()}/` } }) }; };

export const approvedMail = ({ postTitle, url, body, stopUrl }) => {
  const t = tpl("approved", { article: postTitle });
  return { subject: t.subject, ...renderMail({
    preheader: t.preheader, title: t.title, meta: `Article : ${postTitle}`,
    paragraphs: [...paras(t.intro), body.length > 300 ? body.slice(0, 297) + "…" : body], button: { label: t.button, url },
    note: stopUrl ? `Ne plus recevoir de messages liés à ce commentaire : ${stopUrl}` : undefined, footer: t.footer }) };
};

export const replyMail = ({ postTitle, replyUrl, name, body, stopUrl }) => {
  const t = tpl("reply", { article: postTitle, nom: name });
  return { subject: t.subject, ...renderMail({
    preheader: `${name} a répondu : ${body.slice(0, 90)}`, title: t.title, meta: `Article : ${postTitle}`,
    paragraphs: [...paras(t.intro), body], button: { label: t.button, url: replyUrl }, footer: t.footer, footerLink: { label: t.footerlink, url: stopUrl } }) };
};

// Données d'exemple pour l'aperçu dans l'admin
const EX = "Durcir un serveur Linux en 10 étapes";
export const SAMPLES = {
  reset: () => resetMail({ url: `${SITE_URL()}/admin/reset?token=EXEMPLE` }),
  confirm: () => confirmMail({ url: `${SITE_URL()}/api/confirm?e=lecteur%40exemple.fr&t=EXEMPLE` }),
  newsletter: () => newsletterMail({ post: { title: EX, slug: "exemple", date: "2026-11-24", tags: ["linux", "sécurité"], description: "Un tour d'horizon des réglages essentiels : SSH, pare-feu, mises à jour automatiques et journalisation." }, unsubscribeUrl: `${SITE_URL()}/api/unsubscribe?e=lecteur%40exemple.fr&t=EXEMPLE` }),
  approved: () => approvedMail({ postTitle: EX, url: `${SITE_URL()}/exemple/#c1`, body: "Merci pour cet article, très clair !", stopUrl: `${SITE_URL()}/api/stop-notify?c=1&t=EXEMPLE` }),
  comment: () => commentMail({ postTitle: EX, postUrl: `${SITE_URL()}/exemple/`, name: "Camille", body: "Merci pour cet article, très clair !\nUne question sur l'étape 4…", moderateUrl: `${SITE_URL()}/admin/comments` }),
  reply: () => replyMail({ postTitle: EX, replyUrl: `${SITE_URL()}/exemple/#c1`, name: "Camille", body: "Bonne question ! Pour l'étape 4, je recommande d'activer les mises à jour automatiques de sécurité.", stopUrl: `${SITE_URL()}/api/stop-notify?c=1&t=EXEMPLE` }),
  alert: () => loginAlertMail({ ip: "203.0.113.42", ua: "Firefox 150 / Windows 11", when: new Date().toLocaleString("fr-FR") }),
  test: () => testMail(),
};
