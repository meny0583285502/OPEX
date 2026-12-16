#!/data/data/com.termux/files/usr/bin/bash
# כספי הבית - התקנת הגשר בטלפון, בתוך Termux. אפשר להריץ שוב: הבנקים וההגדרות נשמרים.
BASE="${KB_BASE:-https://meny0583285502.github.io/OPEX/termux}"
DIR="$HOME/kaspei-bayit-bridge"
PORT=17345
say() { printf '\n\033[1;34m== %s\033[0m\n' "$1"; }
die() { printf '\n\033[1;31mXX %s\033[0m\n' "$1"; exit 1; }

case "${PREFIX:-}" in */com.termux/files/usr) ;; *) die "צריך להריץ את זה בתוך אפליקציית Termux" ;; esac
[ "$(uname -m)" = "aarch64" ] || die "צריך טלפון 64 ביט (כאן: $(uname -m))"
free=$(df -Pk "$HOME" | awk 'NR==2{print int($4/1024)}')
[ "${free:-0}" -ge 2000 ] || die "צריך לפחות 2 ג'יגה פנויים בטלפון (פנוי: ${free}MB)"
export DEBIAN_FRONTEND=noninteractive
termux-wake-lock 2>/dev/null

APT="-y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"
say "1/5 מעדכן את Termux (כמה דקות)"
pkg update -y </dev/null || die "אין חיבור לשרתי Termux. אם התקנת מ-Google Play, מחק והתקן מ-F-Droid"
apt-get $APT upgrade </dev/null || die "העדכון של Termux נכשל"
say "2/5 מתקין Node ודפדפן (הורדה גדולה, עדיף WiFi)"
apt-get $APT install x11-repo </dev/null && pkg update -y </dev/null
command -v node >/dev/null || apt-get $APT install nodejs-lts </dev/null || die "התקנת Node נכשלה"
if ! apt-get $APT install chromium </dev/null; then
  apt-get $APT install tur-repo </dev/null && pkg update -y </dev/null && apt-get $APT install chromium </dev/null || die "התקנת הדפדפן נכשלה"
fi
CHROME=$(command -v chromium-browser || command -v chromium) || die "הדפדפן הותקן אבל לא נמצא"

say "3/5 מוריד את הגשר"
mkdir -p "$DIR" && chmod 700 "$DIR" && cd "$DIR" || die "אי אפשר ליצור את התיקייה"
for f in bridge.js package.json; do
  curl -fsSL "$BASE/$f" -o "$f.new" && mv "$f.new" "$f" || die "ההורדה של $f נכשלה. בדוק אינטרנט והרץ שוב"
done
PUPPETEER_SKIP_DOWNLOAD=1 npm install --omit=dev --ignore-scripts --no-audit --no-fund </dev/null || die "התקנת החבילות נכשלה"
# המפתח האישי מהאתר נכנס להגדרות, בלי לגעת בבנקים שכבר הוגדרו
KB_KEY="${KB_KEY:-}" node -e '
const fs=require("fs"),f="config.json";let c={};
if(fs.existsSync(f)){try{c=JSON.parse(fs.readFileSync(f,"utf8"))}catch(e){console.error("config.json פגום");process.exit(1)}}
if(process.env.KB_KEY)c.importKey=process.env.KB_KEY;
fs.writeFileSync(f,JSON.stringify(c,null,2),{mode:0o600});fs.chmodSync(f,0o600)' || die "שמירת ההגדרות נכשלה"

say "4/5 מגדיר הפעלה אוטומטית"
cat > run.sh <<EOF
#!$PREFIX/bin/bash
# מחזיק את הגשר פועל: אם הוא נופל, הוא עולה שוב
cd "$DIR" || exit 1
export KB_CHROME="$CHROME"
child=
trap '[ -n "\$child" ] && kill "\$child" 2>/dev/null; exit 0' TERM INT
while :; do
  [ -f bridge.log ] && [ "\$(wc -c < bridge.log)" -gt 1000000 ] && tail -n 500 bridge.log > bridge.log.t && mv bridge.log.t bridge.log
  node bridge.js >> bridge.log 2>&1 & child=\$!
  wait "\$child"; sleep 5 & child=\$!; wait "\$child"
done
EOF
cat > "$PREFIX/bin/kb" <<EOF
#!$PREFIX/bin/bash
# kb start | stop | restart | status | log | open | update
D="$DIR"; P="\$D/run.pid"
alive() { [ -f "\$P" ] && kill -0 "\$(cat "\$P")" 2>/dev/null && tr '\0' ' ' < "/proc/\$(cat "\$P")/cmdline" 2>/dev/null | grep -q "\$D/run.sh"; }
start() { alive && return 0; termux-wake-lock 2>/dev/null; nohup bash "\$D/run.sh" >/dev/null 2>&1 & echo \$! > "\$P"; }
stop() { alive && kill "\$(cat "\$P")"; rm -f "\$P"; }
case "\${1:-status}" in
  start) start; [ "\$2" = "-q" ] || echo "הגשר פועל" ;;
  stop) stop; termux-wake-unlock 2>/dev/null; echo "הגשר נעצר" ;;
  restart) stop; sleep 2; start; echo "הגשר הופעל מחדש" ;;
  log) tail -n 60 -f "\$D/bridge.log" ;;
  open) start; termux-open-url http://127.0.0.1:$PORT ;;
  update) curl -fsSL "$BASE/install.sh" -o "\$HOME/kb-install.sh" && KB_BASE="$BASE" bash "\$HOME/kb-install.sh" ;;
  *) alive && echo "הגשר פועל" || echo "הגשר לא פועל. להפעלה: kb start" ;;
esac
EOF
chmod 700 run.sh "$PREFIX/bin/kb"
mkdir -p "$HOME/.termux/boot"
printf '#!%s/bin/bash\n%s/bin/kb start -q\n' "$PREFIX" "$PREFIX" > "$HOME/.termux/boot/kaspei-bayit" && chmod 700 "$HOME/.termux/boot/kaspei-bayit"
touch "$HOME/.bashrc"
grep -q 'kb start -q' "$HOME/.bashrc" || printf '\n# כספי הבית: הגשר עולה כשפותחים את Termux\nkb start -q\n' >> "$HOME/.bashrc"

say "5/5 מפעיל ובודק"
if timeout 90 "$CHROME" --headless --no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --dump-dom 'data:text/html,<b>kb-ok</b>' 2>"$DIR/chrome-test.log" | grep -q kb-ok; then echo "הדפדפן עובד"; else
  die "הדפדפן לא עולה בטלפון הזה. צלם מסך ושלח: $(tail -n 4 "$DIR/chrome-test.log")"; fi
"$PREFIX/bin/kb" stop >/dev/null; sleep 1; "$PREFIX/bin/kb" start
for i in $(seq 1 30); do curl -fs "http://127.0.0.1:$PORT/api/status" >/dev/null && ok=1 && break; sleep 1; done
[ -n "${ok:-}" ] || die "הגשר לא עלה. צלם מסך ושלח: $(tail -n 8 "$DIR/bridge.log")"
say "מוכן! נפתח דף ההגדרות: שם מוסיפים את הבנק והכרטיסים"
echo "אם הדף לא נפתח לבד: http://127.0.0.1:$PORT"
termux-open-url "http://127.0.0.1:$PORT" 2>/dev/null
exit 0
