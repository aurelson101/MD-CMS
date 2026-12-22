#!/bin/sh
# Applique les redirections HTTP générées par le blog (data/seo/redirects-server.conf) : validation stricte, nginx -t, rechargement, restauration en cas d'échec.
# Lancé en root par md-cms-redirects.service quand le fichier change. Usage manuel : blog-redirects-apply [off]   (off = aucune redirection)
set -eu
SRC=/home/mdcms/md-cms/data/seo/redirects-server.conf
DST=/etc/nginx/snippets/blog-redirects-server.conf
STATUS=/home/mdcms/md-cms/data/seo/apply-status.json
STUB='# Redirections : aucune'

status() { # ok msg sha
  esc=$(printf '%s' "$2" | tr -d '"\\' | head -c 300)
  printf '{"ok":%s,"msg":"%s","sha":"%s","ts":%s}\n' "$1" "$esc" "$3" "$(date +%s)000" > "$STATUS.tmp"
  chown mdcms:mdcms "$STATUS.tmp"; chmod 640 "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"
}
[ -f "$DST" ] || printf '%s\n' "$STUB" > "$DST"      # le vhost inclut toujours ce fichier

if [ "${1:-}" = "off" ]; then
  printf '%s\n' "$STUB" > "$DST"; nginx -t >/dev/null 2>&1 && systemctl reload nginx && echo "Redirections : aucune" && exit 0
  echo "échec : nginx -t" >&2; exit 1
fi
[ -e "$SRC" ] || { echo "rien à appliquer"; exit 0; }
# Le fichier est écrit par l'utilisateur du blog : jamais de lien symbolique (lecture d'un fichier root), et validation d'une COPIE
# appartenant à root (sinon le fichier pourrait être remplacé entre la validation et l'installation).
[ -f "$SRC" ] && [ ! -L "$SRC" ] && [ "$(readlink -f "$SRC")" = "$SRC" ] || { status false "fichier source refusé (lien symbolique ou type inattendu)" ""; exit 1; }
WORK=$(mktemp); trap 'rm -f "$WORK"' EXIT
head -c 1048577 "$SRC" > "$WORK"
size=$(wc -c < "$WORK"); [ "$size" -le 1048576 ] || { status false "fichier trop gros" ""; exit 1; }
sha=$(sha256sum "$WORK" | cut -c1-16)

# Grammaire fermée : seules ces deux formes de règle sont acceptées. Toute autre ligne => rejet.
#   location = /chemin { return 301 /cible; }        location ^~ /prefixe/ { return 302 https://exemple.org/x; }        location = /chemin { return 410; }
FROM='/[A-Za-z0-9._~/-]+'
TO='(/[A-Za-z0-9._~%/?=&+:@,-]*|https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~%/?=&+:@,-]*)?)'
bad=$(grep -v -E -e '^[[:space:]]*$' -e '^# ' \
  -e "^location (=|\\^~) ${FROM} \\{ return (301|302|307|308) ${TO}; \\}\$" \
  -e "^location (=|\\^~) ${FROM} \\{ return 410; \\}\$" "$WORK" || true)
long=$(awk 'length($0) > 600' "$WORK" | head -1)
# Jamais d'adresse réservée au fonctionnement du site (administration, API, médias, relecture, ACME…), ni de cible « //hôte » (redirection ouverte déguisée)
protected=$(grep -E -e '^location (=|\^~) /(admin|api|media|relecture|og|themes|assets|\.well-known)([/ ]|$)' -e 'return (301|302|307|308) //' "$WORK" | head -1 || true)
if [ -n "$bad" ] || [ -n "$long" ] || [ -n "$protected" ]; then
  # Aucun extrait du fichier n'est recopié dans le statut (lisible par l'utilisateur du blog)
  status false "configuration rejetée : ligne non autorisée" "$sha"
  echo "configuration rejetée" >&2; exit 1
fi
prev=$(cat "$DST")
cp "$WORK" "$DST"
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx; status true "appliquée" "$sha"; echo "Redirections appliquées ($sha)"
else
  err=$(nginx -t 2>&1 | grep -i "emerg" | head -1)
  printf '%s\n' "$prev" > "$DST"
  status false "nginx -t a échoué : $err" "$sha"; echo "nginx -t a échoué, configuration précédente restaurée" >&2; exit 1
fi
