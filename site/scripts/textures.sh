#!/usr/bin/env bash
# Baked maps and tiles -> WebP for the browser. Run from site/.
set -e
B=blender/baked T=textures-src O=public/textures
mkdir -p "$O/m"
w() { ffmpeg -v error -y -i "$1" -vf "$3" -c:v libwebp -quality "$4" -compression_level 6 -frames:v 1 "$2"; }
w $T/walnut.png $O/walnut.webp null 80 &
w $T/linen.png $O/linen.webp scale=1024:-1 78 &
w $T/plaster.png $O/plaster.webp scale=1600:-1 72 &
w $B/panels_color.png $O/panels.webp null 88 &
w $B/lock_color.png $O/lock.webp null 92 &
w $B/brass_color.png $O/brass.webp null 86 &
w $B/lock_rough.png $O/lock-rough.webp null 85 &
w $B/brass_rough.png $O/brass-rough.webp null 82 &
w $B/wood_mask.png $O/age-dark.webp format=rgb24,extractplanes=r 84 &
w $B/wood_mask.png $O/age-wear.webp format=rgb24,scale=1024:-1 84 &
w $B/niche.png $O/niche.webp null 84 &
for p in offline:app-1 waiting:app-2 sent:app-3; do w $T/app/feed-${p%%:*}.png $O/${p##*:}.webp null 86 & done
# The phone gets half the size.
w $T/walnut.png $O/m/walnut.webp scale=1024:-1 78 &
w $T/linen.png $O/m/linen.webp scale=512:-1 76 &
w $T/plaster.png $O/m/plaster.webp scale=1024:-1 72 &
w $B/panels_color.png $O/m/panels.webp scale=1024:-1 86 &
w $B/lock_color.png $O/m/lock.webp scale=1024:-1 90 &
w $B/brass_color.png $O/m/brass.webp scale=1024:-1 84 &
w $B/lock_rough.png $O/m/lock-rough.webp scale=512:-1 84 &
w $B/brass_rough.png $O/m/brass-rough.webp scale=512:-1 82 &
w $B/wood_mask.png $O/m/age-dark.webp format=rgb24,extractplanes=r,scale=1024:-1 82 &
w $B/wood_mask.png $O/m/age-wear.webp format=rgb24,scale=512:-1 82 &
w $B/niche-tall.png $O/m/niche.webp null 82 &
w $B/shadow.png $O/m/shadow.webp format=gray,scale=256:-1 80 &
for p in offline:app-1 waiting:app-2 sent:app-3; do w $T/app/feed-${p%%:*}.png $O/m/${p##*:}.webp null 82 & done
for l in ru en; do for p in offline:app-1 waiting:app-2 sent:app-3; do w $T/app/$l/feed-${p%%:*}.png $O/${p##*:}-$l.webp null 86 & w $T/app/$l/feed-${p%%:*}.png $O/m/${p##*:}-$l.webp null 82 & done; done
wait
