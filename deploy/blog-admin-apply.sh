#!/bin/sh
# Applique la configuration « Sécurité de l'administration » générée par le blog (data/security/admin-server.conf) : adresse personnalisée et
# restriction par IP. Validation stricte (grammaire fermée), nginx -t, rechargement, restauration en cas d'échec.
# Lancé en root par md-cms-admin.service quand le fichier change.
# Usage manuel : blog-admin-apply [off]   (off = coupure d'urgence : retour à /admin, sans restriction d'IP)
set -eu
SRC=/home/mdcms/md-cms/data/security/admin-server.conf
DST=/etc/nginx/snippets/blog-admin-server.conf
STATUS=/home/mdcms/md-cms/data/security/apply-status.json
CFG=/home/mdcms/md-cms/config/security.json
STUB='# Administration : adresse par défaut
if ($uri ~ ^/(admin)(/|$)) { set $maintenance 0; }
location = /admin/login { limit_req zone=blog_login burst=5 nodelay; limit_req_status 429; include snippets/blog-proxy.conf; }
location = /admin/mfa { limit_req zone=blog_login burst=5 nodelay; limit_req_status 429; include snippets/blog-proxy.conf; }
location = /admin/forgot { limit_req zone=blog_login burst=3 nodelay; limit_req_status 429; include snippets/blog-proxy.conf; }
location = /admin/reset { limit_req zone=blog_login burst=3 nodelay; limit_req_status 429; include snippets/blog-proxy.conf; }
location = /admin/media/upload { client_max_body_size 13m; client_body_timeout 60s; include snippets/blog-proxy.conf; }
location = /admin/transfer/import { client_max_body_size 66m; client_body_timeout 120s; proxy_request_buffering on; include snippets/blog-proxy.conf; }
location = /admin/passkey/login/begin { limit_req zone=blog_login burst=5 nodelay; limit_req_status 429; include snippets/blog-proxy.conf; }
location = /admin/passkey/login/finish { limit_req zone=blog_login burst=5 nodelay; limit_req_status 429; include snippets/blog-proxy.conf; }
location ^~ /admin { include snippets/blog-proxy.conf; }'

status() { # ok msg sha
  esc=$(printf '%s' "$2" | tr -d '"\\' | head -c 300)
  printf '{"ok":%s,"msg":"%s","sha":"%s","ts":%s}\n' "$1" "$esc" "$3" "$(date +%s)000" > "$STATUS.tmp"
  chown mdcms:mdcms "$STATUS.tmp"; chmod 640 "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"
}
[ -f "$DST" ] || printf '%s\n' "$STUB" > "$DST"        # le vhost inclut toujours ce fichier

if [ "${1:-}" = "off" ]; then
  printf '%s\n' "$STUB" > "$DST"
  # la configuration de l'application revient aussi à /admin (sinon /admin répondrait 404)
  [ -f "$CFG" ] && printf '{"adminPath":"","pending":"","appOnly":false,"ipAllow":{"enabled":false,"list":[]}}\n' > "$CFG" && chown mdcms:mdcms "$CFG"
  nginx -t >/dev/null 2>&1 && systemctl reload nginx && echo "Administration : adresse /admin rétablie, restriction d'IP retirée" && exit 0
  echo "échec : nginx -t" >&2; exit 1
fi
[ -e "$SRC" ] || { echo "rien à appliquer"; exit 0; }
# Fichier écrit par l'utilisateur du blog : jamais de lien symbolique, et validation d'une COPIE appartenant à root
[ -f "$SRC" ] && [ ! -L "$SRC" ] && [ "$(readlink -f "$SRC")" = "$SRC" ] || { status false "fichier source refusé (lien symbolique ou type inattendu)" ""; exit 1; }
WORK=$(mktemp); trap 'rm -f "$WORK"' EXIT
head -c 65537 "$SRC" > "$WORK"
size=$(wc -c < "$WORK"); [ "$size" -le 65536 ] || { status false "fichier trop gros" ""; exit 1; }
sha=$(sha256sum "$WORK" | cut -c1-16)

# Grammaire fermée : seules ces instructions sont acceptées. Toute autre ligne => rejet.
SEG='(admin|[a-z0-9][a-z0-9-]{4,38}[a-z0-9])'
DIR='(limit_req zone=blog_login burst=[0-9]{1,2} nodelay;|limit_req_status 429;|client_max_body_size [0-9]{1,3}m;|client_body_timeout [0-9]{1,3}s;|proxy_request_buffering on;|allow [0-9A-Fa-f:.]+(/[0-9]{1,3})?;|deny all;|include snippets/blog-proxy\.conf;)'
bad=$(grep -v -E -e '^[[:space:]]*$' -e '^# ' \
  -e '^if \(\$uri ~ \^/\('"$SEG"'(\|'"$SEG"')*\)\(/\|\$\)\) \{ set \$maintenance 0; \}$' \
  -e '^location = /'"$SEG"'/(login|mfa|forgot|reset|media/upload|transfer/import|passkey/login/(begin|finish)) \{( '"$DIR"')+ \}$' \
  -e '^location = /'"$SEG"' \{( '"$DIR"')+ \}$' \
  -e '^location \^~ /(admin|'"$SEG"'/) \{( '"$DIR"')+ \}$' "$WORK" || true)
long=$(awk 'length($0) > 1500' "$WORK" | head -1)
if [ -n "$bad" ] || [ -n "$long" ]; then
  status false "configuration rejetée : ligne non autorisée" "$sha"      # aucun extrait du fichier dans le statut
  echo "configuration rejetée" >&2; exit 1
fi
prev=$(cat "$DST")
cp "$WORK" "$DST"
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx; status true "appliquée" "$sha"; echo "Sécurité de l'administration appliquée ($sha)"
else
  err=$(nginx -t 2>&1 | grep -i "emerg" | head -1)
  printf '%s\n' "$prev" > "$DST"
  status false "nginx -t a échoué : $err" "$sha"; echo "nginx -t a échoué, configuration précédente restaurée" >&2; exit 1
fi
