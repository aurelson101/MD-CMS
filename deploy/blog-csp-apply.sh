#!/bin/sh
# Génère la CSP publique de nginx selon le mode demandé par l'application (liste blanche stricte).
# Lancé en root par md-cms-csp.service quand data/csp-mode change.
set -eu
MODE_FILE=/home/mdcms/md-cms/data/csp-mode
OUT=/etc/nginx/snippets/blog-csp.conf
mode=$(head -c 16 "$MODE_FILE" 2>/dev/null | tr -d '[:space:]' || true)
case "$mode" in base|recaptcha|ads|both) ;; *) mode=base ;; esac

RC_SCRIPT="https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/"
RC_FRAME="https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/"
RC_CONNECT="https://www.google.com/recaptcha/"
AD_SCRIPT="https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.adtrafficquality.google https://www.googletagservices.com https://partner.googleadservices.com https://adservice.google.com https://*.google.com"
AD_FRAME="https://googleads.g.doubleclick.net https://*.googlesyndication.com https://*.doubleclick.net https://*.google.com"
AD_CONNECT="https://pagead2.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.adtrafficquality.google https://*.googlesyndication.com"

script="'self'"; frame=""; connect="'self'"; img="'self' data:"; style="'self'"; extra=""
case "$mode" in recaptcha|both)
  script="$script $RC_SCRIPT"; frame="$frame $RC_FRAME"; connect="$connect $RC_CONNECT"; style="$style https://www.gstatic.com/recaptcha/"; extra="; style-src-attr 'unsafe-inline'";;
esac
case "$mode" in ads|both)
  script="$script $AD_SCRIPT"; frame="$frame $AD_FRAME"; connect="$connect $AD_CONNECT"; img="'self' data: https:"; extra="; style-src-attr 'unsafe-inline'";;
esac
frame_d=""; [ -n "$frame" ] && frame_d="; frame-src $frame"

csp="default-src 'self'; img-src $img; style-src $style; script-src $script; connect-src $connect$frame_d; object-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$extra"
prev=$(cat "$OUT" 2>/dev/null || true)
printf 'add_header Content-Security-Policy "%s" always;\n' "$csp" > "$OUT"
if nginx -t >/dev/null 2>&1; then
  systemctl reload nginx
  echo "CSP appliquée : $mode"
else
  printf '%s\n' "$prev" > "$OUT"
  echo "nginx -t a échoué, ancienne CSP restaurée" >&2
  exit 1
fi
