// La traduction assistée ne doit changer que le texte : aucune destination de lien ne peut apparaître, disparaître ou changer.
import test from "node:test";
import assert from "node:assert/strict";

process.env.MISTRAL_API_KEY = "test";   // jamais utilisée : le modèle est simulé
const { translateArticle } = await import("../server/translate.mjs");
const src = { title: "Titre", description: "", body: "Voir [le guide](/guide/) et https://exemple.fr/a.\n" };
const model = (extra) => async (_system, text) => (text.includes("@@K") ? text + extra : "Title");

test("liens d'origine conservés", async () => {
  const out = await translateArticle(src, { ask: model("") });
  assert.match(out.body, /\]\(\/guide\/\)/); assert.match(out.body, /https:\/\/exemple\.fr\/a/);
});
test("lien ajouté par le modèle : traduction refusée", async () => {
  for (const extra of [" [ici](https://pirate.example/)", " https://pirate.example/", ' <a href="/autre/">x</a>', "\n\n[ref]: /autre/"]) await assert.rejects(translateArticle(src, { ask: model(extra) }), /liens/, extra);
});
test("lien ajouté dans le titre : traduction refusée", async () => {
  const ask = async (_s, text) => (text.includes("@@K") ? text : "Title https://pirate.example/");
  await assert.rejects(translateArticle(src, { ask }), /liens/);
});
