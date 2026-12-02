#!/bin/sh
# שחרור גרסה: ./release.sh 1.11.0 "מה חדש"
set -e
V="$1"; N="${2:-עדכון}"
[ -z "$V" ] && { echo "usage: ./release.sh X.Y.Z \"notes\""; exit 1; }
sed -i.bak "s/const APP_VERSION='[^']*'/const APP_VERSION='$V'/; s/StudioKeff v[0-9.]*</StudioKeff v$V</; s/<span class=\"vtag\">v[0-9.]*</<span class=\"vtag\">v$V</" index.html
sed -i.bak "s/const V='sk-[^']*'/const V='sk-$V'/" sw.js
printf '{"version":"%s","date":"%s","notes":"%s"}\n' "$V" "$(date +%F)" "$N" > version.json
rm -f index.html.bak sw.js.bak
echo "v$V ready — commit & push"
