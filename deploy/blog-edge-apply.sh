#!/bin/sh
# Applique la configuration « Cache & CDN » générée par le blog (data/edge/edge-server.conf) : validation stricte, nginx -t, rechargement, restauration en cas d'échec.
# Lancé en root par md-cms-edge.service quand le fichier change. Usage manuel : blog-edge-apply [off]   (off = valeurs par défaut sûres, sans CDN)
set -eu
SRC=/home/mdcms/md-cms/data/edge/edge-server.conf
DST=/etc/nginx/snippets/blog-edge-server.conf
STATUS=/home/mdcms/md-cms/data/edge/apply-status.json
STUB='# Cache & CDN : valeurs par défaut
set $blog_cc_html "no-cache";
set $blog_cc_img "public, max-age=2592000";'

status() { # ok msg sha
  esc=$(printf '%s' "$2" | tr -d '"\\' | head -c 300)
  printf '{"ok":%s,"msg":"%s","sha":"%s","ts":%s}\n' "$1" "$esc" "$3" "$(date +%s)000" > "$STATUS.tmp"
  chown mdcms:mdcms "$STATUS.tmp"; chmod 640 "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"
}
[ -f "$DST" ] || printf '%s\n' "$STUB" > "$DST"      # le vhost inclut toujours ce fichier (variables Cache-Control)

if [ "${1:-}" = "off" ]; then
  printf '%s\n' "$STUB" > "$DST"; nginx -t >/dev/null 2>&1 && systemctl reload nginx && echo "Cache & CDN : valeurs par défaut" && exit 0
  echo "échec : nginx -t" >&2; exit 1
fi
[ -e "$SRC" ] || { echo "rien à appliquer"; exit 0; }
# Le fichier est écrit par l'utilisateur du blog : jamais de lien symbolique (lecture d'un fichier root), et validation d'une COPIE
# appartenant à root (sinon le fichier pourrait être remplacé entre la validation et l'installation).
[ -f "$SRC" ] && [ ! -L "$SRC" ] && [ "$(readlink -f "$SRC")" = "$SRC" ] || { status false "fichier source refusé (lien symbolique ou type inattendu)" ""; exit 1; }
WORK=$(mktemp); trap 'rm -f "$WORK"' EXIT
head -c 262145 "$SRC" > "$WORK"
size=$(wc -c < "$WORK"); [ "$size" -le 262144 ] || { status false "fichier trop gros" ""; exit 1; }
sha=$(sha256sum "$WORK" | cut -c1-16)

# Grammaire fermée : seules ces instructions sont acceptées. Toute autre ligne => rejet.
CIDR='[0-9A-Fa-f:.]+(/[0-9]{1,3})?'
bad=$(grep -v -E -e '^[[:space:]]*$' -e '^# ' \
  -e '^set \$blog_cc_(html|img) "[a-z0-9=, -]{2,120}";$' \
  -e '^open_file_cache (off|max=[0-9]{1,5} inactive=[0-9]{1,4}s);$' \
  -e '^open_file_cache_valid [0-9]{1,4}s;$' -e '^open_file_cache_min_uses [0-9]{1,2};$' -e '^open_file_cache_errors on;$' \
  -e "^set_real_ip_from ${CIDR};\$" \
  -e '^real_ip_header (CF-Connecting-IP|X-Forwarded-For|True-Client-IP|X-Real-IP);$' \
  -e '^real_ip_recursive (on|off);$' "$WORK" || true)
long=$(awk 'length($0) > 300' "$WORK" | head -1)
# Plages de confiance : jamais « tout Internet » (IPv4 plus large que /8, IPv6 plus large que /16), sinon n'importe qui pourrait falsifier son adresse
wide=$(awk '$1 == "set_real_ip_from" { v = $2; sub(/;$/, "", v); n = split(v, a, "/"); p = (n == 2) ? a[2] + 0 : 128; if (v ~ /:/ ? p < 16 : p < 8) print v }' "$WORK" | head -1)
if [ -n "$bad" ] || [ -n "$long" ] || [ -n "$wide" ]; then
  # Aucun extrait du fichier n'est recopié dans le statut (lisible par l'utilisateur du blog)
  status false "configuration rejetée : ligne non autorisée ou plage trop large" "$sha"
  echo "configuration rejetée" >&2; exit 1
fi
prev=$(cat "$DST")
cp "$WORK" "$DST"
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx; status true "appliquée" "$sha"; echo "Cache & CDN appliqué ($sha)"
else
  err=$(nginx -t 2>&1 | grep -i "emerg" | head -1)
  printf '%s\n' "$prev" > "$DST"
  status false "nginx -t a échoué : $err" "$sha"; echo "nginx -t a échoué, configuration précédente restaurée" >&2; exit 1
fi
