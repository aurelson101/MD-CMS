// Robots d'IA et aspirateurs SEO : listes de User-Agents (blocage WAF) et de jetons robots.txt.
// Les jetons « robots seulement » (Google-Extended, Applebot-Extended) n'apparaissent pas dans les requêtes : ils ne se gèrent que par robots.txt.
export const AI_TRAIN = { ua: ["GPTBot", "ClaudeBot", "anthropic-ai", "CCBot", "Bytespider", "Meta-ExternalAgent", "cohere-ai", "Diffbot", "ImagesiftBot", "Omgilibot", "Timpibot", "AI2Bot"], robotsOnly: ["Google-Extended", "Applebot-Extended"] };
export const AI_SEARCH = { ua: ["OAI-SearchBot", "ChatGPT-User", "Claude-User", "Claude-SearchBot", "PerplexityBot", "Perplexity-User", "MistralAI-User", "YouBot"], robotsOnly: [] };
export const SEO_BOTS = { ua: ["AhrefsBot", "SemrushBot", "MJ12bot", "DotBot", "BLEXBot", "PetalBot", "DataForSeoBot", "serpstatbot", "Barkrowler", "MegaIndex"], robotsOnly: [] };
// Jetons à refuser dans robots.txt, selon les règles actives du WAF (aucun si le WAF est désactivé)
export const robotsBlocked = (cfg) => {
  if (!cfg || cfg.mode === "off") return [];
  const r = cfg.rules || {};
  return [...(r.aiTrain ? [...AI_TRAIN.ua, ...AI_TRAIN.robotsOnly] : []), ...(r.aiSearch ? [...AI_SEARCH.ua, ...AI_SEARCH.robotsOnly] : []), ...(r.seoBots ? SEO_BOTS.ua : [])];
};
