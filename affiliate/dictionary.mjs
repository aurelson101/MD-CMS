// Dictionnaire de correspondances techniques (extensible via config/affiliate-dictionary.json).
// Un sujet : { id, label, terms[], prio (0-10, priorité éditoriale), needs[] }
// Un besoin : { q (requête de recherche Amazon), label (texte de l'encart), icon, cat (famille, évite les doublons), w (0.6-1) }
// Aucun produit, ASIN ou prix n'est jamais saisi ici : seulement des intentions de recherche génériques.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../lib/config.mjs";

export const ICONS = ["server", "ssd", "network", "security", "book", "gpu", "nas", "ups", "hub", "monitor", "keyboard", "cable", "ram", "router", "rack", "generic"];

const n = (q, label, icon, cat, w = 1) => ({ q, label, icon, cat, w });
const MINI = n("mini pc virtualisation", "Mini-PC pour la virtualisation", "server", "compute");
const SSD = n("ssd nvme 2to", "SSD NVMe pour les machines virtuelles", "ssd", "storage");
const RAM = n("ram ddr5 32go sodimm", "Mémoire RAM pour l'hyperviseur", "ram", "memory", 0.85);
const SW10 = n("switch 10gbe", "Switch réseau 10 GbE", "network", "network", 0.9);
const NAS = n("nas sauvegarde", "NAS pour les sauvegardes", "nas", "storage");
const FIDO = n("cle securite fido2", "Clé de sécurité FIDO2", "security", "auth");
const UPS = n("onduleur 1000va", "Onduleur pour le homelab", "ups", "power", 0.8);

export const DEFAULT_DICTIONARY = [
  { id: "proxmox", label: "Proxmox", terms: ["proxmox", "pve", "proxmox ve"], prio: 8, needs: [MINI, SSD, SW10, RAM] },
  { id: "ceph", label: "Ceph", terms: ["ceph", "cephfs", "rados"], prio: 7, needs: [n("ssd entreprise sata 1to", "SSD professionnels pour le stockage distribué", "ssd", "storage"), SW10, n("carte reseau 10gbe sfp+", "Cartes réseau 10 GbE SFP+", "network", "nic", 0.85)] },
  { id: "linux", label: "Linux", terms: ["linux"], prio: 3, needs: [n("mini pc linux", "Mini-PC pour Linux", "server", "compute", 0.8), n("livre administration linux", "Livres d'administration Linux", "book", "book", 0.85)] },
  { id: "debian", label: "Debian / Ubuntu", terms: ["debian", "ubuntu"], prio: 3, needs: [n("serveur mini pc", "Mini-serveur", "server", "compute", 0.8), n("livre debian ubuntu serveur", "Livres Debian et Ubuntu", "book", "book", 0.85)] },
  { id: "ad", label: "Active Directory", terms: ["active directory", "adds", "gpo", "kerberos", "ldap"], prio: 5, needs: [n("livre active directory", "Livres Active Directory", "book", "book"), n("switch manageable poe", "Switch manageable", "network", "network", 0.7)] },
  { id: "cyber", label: "la cybersécurité", terms: ["cybersecurite", "cybersecurity", "securite informatique", "zero trust", "ztna", "mfa", "2fa", "authentification forte"], prio: 6, needs: [FIDO, n("livre cybersecurite", "Livres de cybersécurité", "book", "book", 0.85)] },
  { id: "fido", label: "l'authentification FIDO2", terms: ["fido2", "webauthn", "passkey", "passkeys", "yubikey", "cle de securite"], prio: 8, needs: [FIDO, n("yubikey", "Clés de sécurité YubiKey", "security", "auth", 0.95)] },
  { id: "rssi", label: "la gouvernance de la sécurité", terms: ["rssi", "iso 27001", "ebios", "homologation", "isms", "smsi", "gestion des risques"], prio: 6, needs: [n("livre iso 27001", "Livres ISO 27001", "book", "book"), n("livre gestion des risques securite information", "Livres sur la gestion des risques", "book", "book2", 0.85)] },
  { id: "pki", label: "PKI / TLS", terms: ["pki", "tls", "x509", "certificat", "certificats", "adcs", "ssl"], prio: 5, needs: [n("livre pki cryptographie", "Livres PKI et cryptographie", "book", "book"), n("cle securite fido2", "Clé de sécurité matérielle", "security", "auth", 0.75)] },
  { id: "openssl", label: "la cryptographie", terms: ["openssl", "cryptographie", "chiffrement"], prio: 5, needs: [n("livre cryptographie", "Livres de cryptographie", "book", "book")] },
  { id: "adcs", label: "ADCS", terms: ["adcs", "active directory certificate services"], prio: 6, needs: [n("livre active directory pki", "Livres Active Directory et PKI", "book", "book")] },
  { id: "vpn", label: "votre réseau privé", terms: ["netbird", "vpn", "tailscale", "zerotier", "ipsec", "openvpn"], prio: 6, needs: [n("routeur vpn wireguard", "Routeur compatible VPN", "router", "router"), n("mini pc pare feu", "Mini-PC pour appliance réseau", "server", "compute", 0.85)] },
  { id: "wireguard", label: "WireGuard", terms: ["wireguard"], prio: 6, needs: [n("mini pc routeur", "Mini-PC routeur", "server", "compute"), n("routeur wifi 6", "Routeur", "router", "router", 0.8)] },
  { id: "wireshark", label: "Wireshark", terms: ["wireshark", "tcpdump", "pcap"], prio: 5, needs: [n("adaptateur usb ethernet gigabit", "Adaptateur réseau USB", "network", "nic"), n("switch manageable miroir de port", "Switch avec miroir de ports", "network", "network", 0.85)] },
  { id: "k8s", label: "Kubernetes", terms: ["kubernetes", "k8s", "k3s", "helm", "kubectl"], prio: 7, needs: [n("mini pc 16go ram cluster", "Mini-serveurs pour un cluster", "server", "compute"), RAM, SSD] },
  { id: "docker", label: "Docker", terms: ["docker", "docker compose", "podman", "conteneur", "conteneurs"], prio: 5, needs: [n("mini pc docker", "Mini-PC pour vos conteneurs", "server", "compute"), NAS, SSD] },
  { id: "ansible", label: "Ansible", terms: ["ansible", "terraform", "infrastructure as code", "iac"], prio: 4, needs: [n("livre ansible", "Livres Ansible", "book", "book"), n("mini pc serveur", "Serveur de laboratoire", "server", "compute", 0.75)] },
  { id: "vault", label: "la gestion des secrets", terms: ["openbao", "vault", "hashicorp vault", "gestion des secrets", "hsm"], prio: 6, needs: [FIDO, n("livre securite secrets devops", "Livres sécurité DevOps", "book", "book", 0.85)] },
  { id: "ai", label: "l'IA locale", terms: ["intelligence artificielle", "llm", "ollama", "machine learning", "gpu", "cuda", "inference"], prio: 6, needs: [n("carte graphique 16go vram", "Carte graphique avec beaucoup de VRAM", "gpu", "gpu"), RAM, n("mini pc ia", "Mini-PC puissant pour l'IA", "server", "compute", 0.8)] },
  { id: "ollama", label: "Ollama", terms: ["ollama", "llama.cpp", "inference locale"], prio: 7, needs: [n("carte graphique 16go vram", "Carte graphique pour l'inférence locale", "gpu", "gpu"), n("mini pc 64go ram", "Mini-PC puissant", "server", "compute", 0.85)] },
  { id: "macos", label: "macOS", terms: ["macos", "macbook", "mac mini", "apple silicon"], prio: 4, needs: [n("dock thunderbolt", "Dock Thunderbolt", "hub", "hub"), n("hub usb-c", "Hub USB-C", "hub", "hub2", 0.85)] },
  { id: "homelab", label: "votre homelab", terms: ["homelab", "home lab", "auto-hebergement", "auto hebergement", "self-hosting", "self hosting", "selfhosted"], prio: 8, needs: [NAS, UPS, n("baie serveur 19 pouces 6u", "Baie rack 19 pouces", "rack", "rack", 0.85), MINI] },
  { id: "storage", label: "le stockage", terms: ["stockage", "raid", "zfs", "btrfs", "disque dur", "ssd"], prio: 5, needs: [SSD, n("disque dur nas 8to", "Disques durs pour NAS", "nas", "hdd")] },
  { id: "backup", label: "la sauvegarde", terms: ["sauvegarde", "sauvegardes", "backup", "restic", "borg", "3-2-1"], prio: 5, needs: [n("disque dur externe 4to", "Disques externes de sauvegarde", "nas", "hdd"), NAS] },
  { id: "network", label: "le réseau", terms: ["switch", "vlan", "sfp+", "10gbe", "routeur", "reseau local", "poe", "wifi"], prio: 5, needs: [SW10, n("cable ethernet cat6a", "Câbles Ethernet Cat6a", "cable", "cable", 0.8), n("module sfp+ 10g", "Modules SFP+", "network", "sfp", 0.8)] },
  { id: "monitoring", label: "la supervision", terms: ["supervision", "monitoring", "grafana", "prometheus", "zabbix", "nagios"], prio: 4, needs: [n("mini pc faible consommation", "Mini-PC de supervision", "server", "compute"), n("ecran 24 pouces", "Écran de supervision", "monitor", "monitor", 0.75)] },
  { id: "dev", label: "le poste de développement", terms: ["developpement", "developpeur", "ide", "vscode", "poste de travail"], prio: 3, needs: [n("ecran 27 pouces 4k", "Écran 4K pour développer", "monitor", "monitor", 0.8), n("clavier mecanique", "Clavier mécanique", "keyboard", "keyboard", 0.75)] },
];

// Rayons de la boutique : famille de besoin (cat) -> rayon
export const SHOP_SECTIONS = [
  { id: "compute", label: "Serveurs, mini-PC et mémoire", intro: "De quoi monter un serveur de virtualisation ou de conteneurs, de la machine à la mémoire.", cats: ["compute", "memory"] },
  { id: "storage", label: "Stockage et sauvegarde", intro: "SSD, disques et NAS pour héberger vos données et appliquer une vraie stratégie de sauvegarde.", cats: ["storage", "hdd"] },
  { id: "network", label: "Réseau et connectique", intro: "Switchs, cartes, modules et câbles pour un réseau fiable, du gigabit au 10 GbE.", cats: ["network", "nic", "sfp", "router", "cable"] },
  { id: "security", label: "Sécurité et authentification", intro: "Clés de sécurité matérielles pour protéger vos comptes avec FIDO2 et les passkeys.", cats: ["auth"] },
  { id: "books", label: "Livres et formation", intro: "Lectures de référence pour progresser en administration, sécurité et cryptographie.", cats: ["book", "book2"] },
  { id: "ai", label: "IA et calcul", intro: "Matériel pour exécuter des modèles d'IA en local.", cats: ["gpu"] },
  { id: "setup", label: "Baie, énergie et poste de travail", intro: "Onduleur, baie, hubs, écran et clavier pour un laboratoire et un poste confortables.", cats: ["rack", "power", "hub", "hub2", "monitor", "keyboard"] },
];

export function loadDictionary() {
  let extra = [];
  try { const j = JSON.parse(readFileSync(join(ROOT, "config", "affiliate-dictionary.json"), "utf8")); if (Array.isArray(j)) extra = j; } catch { /* optionnel */ }
  const clean = extra.filter((t) => t && /^[a-z0-9_-]{1,30}$/.test(t.id) && Array.isArray(t.terms) && Array.isArray(t.needs)).map((t) => ({
    id: t.id, label: String(t.label || t.id).slice(0, 60), terms: t.terms.map((x) => String(x).slice(0, 40)).slice(0, 30), prio: Math.min(10, Math.max(0, Number(t.prio) || 3)),
    needs: t.needs.filter((x) => x && x.q).slice(0, 8).map((x) => ({ q: String(x.q).slice(0, 80), label: String(x.label || x.q).slice(0, 80), icon: ICONS.includes(x.icon) ? x.icon : "generic", cat: String(x.cat || x.q).slice(0, 30), w: Math.min(1, Math.max(0.3, Number(x.w) || 0.8)) })),
  }));
  const ids = new Set(clean.map((t) => t.id));
  return [...DEFAULT_DICTIONARY.filter((t) => !ids.has(t.id)), ...clean]; // une entrée utilisateur remplace celle par défaut
}
