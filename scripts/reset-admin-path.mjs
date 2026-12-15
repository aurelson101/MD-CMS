// Secours : rétablit l'adresse /admin et retire la restriction d'IP (si vous avez perdu l'adresse personnalisée ou votre accès).
// Usage, dans le dossier du blog : node scripts/reset-admin-path.mjs   (avec root, `sudo blog-admin-apply off` fait aussi le ménage côté nginx)
import { saveSecurity, writeConfig } from "../server/adminpath.mjs";
saveSecurity({ adminPath: "", pending: "", appOnly: false, ipAllow: { enabled: false, list: [] } });
writeConfig();
console.log("Adresse de l'administration rétablie : /admin. Restriction d'IP retirée.");
