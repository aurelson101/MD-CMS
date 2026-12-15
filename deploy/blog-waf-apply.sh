#!/bin/sh
# Applique la configuration du WAF générée par le blog (data/waf/waf-http.conf) : validation stricte, nginx -t, rechargement, restauration en cas d'échec.
# Lancé en root par md-cms-waf.service quand le fichier change. Usage manuel : blog-waf-apply [off]   (off = coupure d'urgence : WAF neutralisé)
set -eu
F2B_WORK=""; trap '[ -z "$F2B_WORK" ] || rm -f "$F2B_WORK"' EXIT
SRC=/home/mdcms/md-cms/data/waf/waf-http.conf
DST=/etc/nginx/conf.d/blog-waf.conf
STATUS=/home/mdcms/md-cms/data/waf/apply-status.json
F2B_SRC=/home/mdcms/md-cms/data/waf/f2b.env
F2B_STATUS=/home/mdcms/md-cms/data/waf/f2b-status.json
F2B_JAIL=/etc/fail2ban/jail.d/blog-waf.local
F2B_FILTER=/etc/fail2ban/filter.d/blog-waf.conf
F2B_BASE=/etc/fail2ban/jail.d/blog.local
LOGFMT='log_format blog_waf escape=json '"'"'{"t":"$time_iso8601","ip":"$remote_addr","m":"$request_method","u":"$request_uri","s":$status,"ua":"$http_user_agent","r":"$waf_reason","a":"$waf_action"}'"'"';'
STUB='# WAF neutralisé
log_format blog_waf escape=json '"'"'{"t":"$time_iso8601"}'"'"';
map "$request_method" $waf_reason { default ""; }
map "$request_method" $waf_action { default ""; }
map "$request_method" $waf_block { default 0; }
map "$request_method" $waf_logit { default 0; }'

status() { # ok msg sha
  esc=$(printf '%s' "$2" | tr -d '"\\' | head -c 300)
  printf '{"ok":%s,"msg":"%s","sha":"%s","ts":%s}\n' "$1" "$esc" "$3" "$(date +%s)000" > "$STATUS.tmp"
  chown mdcms:mdcms "$STATUS.tmp"; chmod 640 "$STATUS.tmp"; mv "$STATUS.tmp" "$STATUS"
}

if [ "${1:-}" = "off" ]; then
  printf '%s\n' "$STUB" > "$DST"; nginx -t >/dev/null 2>&1 && systemctl reload nginx && echo "WAF neutralisé" && exit 0
  echo "échec : nginx -t" >&2; exit 1
fi

apply_nginx() {
  [ -f "$DST" ] || printf '%s\n' "$STUB" > "$DST"            # le vhost inclut toujours ces variables
  [ -e "$SRC" ] || { echo "rien à appliquer"; return 0; }
  # Validation d'une COPIE appartenant à root, sans lien symbolique (le fichier est écrit par l'utilisateur du blog)
  [ -f "$SRC" ] && [ ! -L "$SRC" ] && [ "$(readlink -f "$SRC")" = "$SRC" ] || { status false "fichier source refusé (lien symbolique ou type inattendu)" ""; return 1; }
  WORK=$(mktemp); head -c 1048577 "$SRC" > "$WORK"
  size=$(wc -c < "$WORK"); [ "$size" -le 1048576 ] || { rm -f "$WORK"; status false "fichier trop gros" ""; return 1; }
  sha=$(sha256sum "$WORK" | cut -c1-16)

  # Grammaire fermée : seules les instructions geo / map / log_format attendues sont acceptées. Toute autre ligne => rejet.
  KEY='(default|"([^"\\]|\\[^"])*"|[0-9A-Fa-f:.]+(/[0-9]{1,3})?|[A-Z]{3,7}|blocked[0-9]{3})'
  VAL='("([^"\\]|\\[^"])*"|[A-Za-z0-9_$.-]+)'
  bad=$(grep -v -E -e '^[[:space:]]*$' -e '^# ' \
    -e '^geo \$waf_(allow|bl_ip) \{$' \
    -e '^map ("[$a-z_|:]+"|\$[a-z_]+) \$waf_[a-z_]+ \{$' \
    -e '^\}$' \
    -e "^[[:space:]]+${KEY}[[:space:]]+${VAL};\$" "$WORK" | grep -v -x -F -e "$LOGFMT" || true)
  long=$(awk 'length($0) > 3000' "$WORK" | head -1)
  if [ -n "$bad" ] || [ -n "$long" ]; then
    rm -f "$WORK"
    status false "configuration rejetée : ligne non autorisée" "$sha"      # aucun extrait du fichier dans le statut
    echo "configuration rejetée" >&2; return 1
  fi

  prev=$(cat "$DST")
  cp "$WORK" "$DST"; rm -f "$WORK"
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx
    status true "appliquée" "$sha"; echo "WAF appliqué ($sha)"
  else
    err=$(nginx -t 2>&1 | grep -i "emerg" | head -1)
    printf '%s\n' "$prev" > "$DST"
    status false "nginx -t a échoué : $err" "$sha"; echo "nginx -t a échoué, configuration précédente restaurée" >&2; return 1
  fi
}

# Escalade fail2ban : paramètres numériques validés ligne par ligne, jail générée, test de configuration, rechargement, restauration en cas d'échec.
f2b_status() { # ok msg enabled
  esc=$(printf '%s' "$2" | tr -d '"\\' | head -c 200)
  printf '{"ok":%s,"msg":"%s","enabled":%s,"ts":%s}\n' "$1" "$esc" "${3:-false}" "$(date +%s)000" > "$F2B_STATUS.tmp"
  chown mdcms:mdcms "$F2B_STATUS.tmp"; chmod 640 "$F2B_STATUS.tmp"; mv "$F2B_STATUS.tmp" "$F2B_STATUS"
}
apply_f2b() {
  [ -f "$F2B_SRC" ] && [ ! -L "$F2B_SRC" ] || return 0
  F2B_WORK=$(mktemp); head -c 4096 "$F2B_SRC" > "$F2B_WORK"; F2B_SRC="$F2B_WORK"
  command -v fail2ban-client >/dev/null 2>&1 || { f2b_status false "fail2ban non installé"; return 1; }
  bad=$(grep -v -E -e '^(enabled=[01]|maxretry=[0-9]{1,3}|findtime=[0-9]{2,5}|bantime=[0-9]{3,7})$' "$F2B_SRC" || true)
  [ -z "$bad" ] || { f2b_status false "paramètres rejetés"; return 1; }
  en=$(sed -n 's/^enabled=//p' "$F2B_SRC" | head -1); mr=$(sed -n 's/^maxretry=//p' "$F2B_SRC" | head -1)
  ft=$(sed -n 's/^findtime=//p' "$F2B_SRC" | head -1); bt=$(sed -n 's/^bantime=//p' "$F2B_SRC" | head -1)
  { [ -n "$en" ] && [ -n "$mr" ] && [ -n "$ft" ] && [ -n "$bt" ]; } || { f2b_status false "paramètres incomplets"; return 1; }
  { [ "$mr" -ge 2 ] && [ "$mr" -le 999 ] && [ "$ft" -ge 60 ] && [ "$ft" -le 86400 ] && [ "$bt" -ge 300 ] && [ "$bt" -le 2592000 ]; } || { f2b_status false "valeurs hors limites"; return 1; }
  ign=$(grep -m1 -E '^ignoreip *= *[0-9a-fA-F:./ ]+$' "$F2B_BASE" 2>/dev/null || echo 'ignoreip = 127.0.0.1/8 ::1')   # mêmes adresses exclues que les autres jails du blog
  [ -f "$F2B_FILTER" ] || { f2b_status false "filtre fail2ban absent ($F2B_FILTER)"; return 1; }
  [ -f /var/log/nginx/blog-waf.log ] || : > /var/log/nginx/blog-waf.log
  prev=""; [ -f "$F2B_JAIL" ] && prev=$(cat "$F2B_JAIL")
  flag=false; [ "$en" = 1 ] && flag=true
  cat > "$F2B_JAIL" <<JAILEND
# Généré par blog-waf-apply : ne pas modifier à la main
[blog-waf]
enabled = $flag
$ign
filter = blog-waf
logpath = /var/log/nginx/blog-waf.log
backend = auto
port = http,https
maxretry = $mr
findtime = $ft
bantime = $bt
bantime.increment = true
bantime.factor = 2
bantime.maxtime = 4w
JAILEND
  # Pas de « fail2ban-client -t » global : une jail étrangère invalide (ignorée par fail2ban) le ferait échouer. On contrôle uniquement la nôtre.
  ok=false
  if fail2ban-regex /dev/null "$F2B_FILTER" >/dev/null 2>&1 && fail2ban-client reload >/dev/null 2>&1; then
    if [ "$flag" = true ]; then sleep 1; fail2ban-client status blog-waf >/dev/null 2>&1 && ok=true; else ok=true; fi
  fi
  if [ "$ok" = true ]; then
    n=""; [ "$flag" = true ] && n=" ($(fail2ban-client status blog-waf 2>/dev/null | sed -n 's/.*Currently banned:[[:space:]]*//p' | head -1) banni(s))"
    f2b_status true "appliquée$n" "$flag"
  else
    if [ -n "$prev" ]; then printf '%s\n' "$prev" > "$F2B_JAIL"; else rm -f "$F2B_JAIL"; fi
    fail2ban-client reload >/dev/null 2>&1 || true
    f2b_status false "jail blog-waf non chargée par fail2ban, configuration précédente restaurée"; return 1
  fi
}

rc=0
apply_nginx || rc=1
apply_f2b || rc=1
exit $rc
