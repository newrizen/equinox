#!/usr/bin/env bash
# Gera o APK usando apenas ferramentas livres empacotadas no Debian/Ubuntu:
#   sudo apt-get install aapt apksigner zipalign dalvik-exchange default-jdk zip e uma plataforma Android >= 34 (ANDROID_JAR)
#
# Assinatura de release (opcional): defina KEYSTORE, KEYSTORE_PASS e KEY_ALIAS.
# Sem isso o APK é assinado com uma chave de desenvolvimento em ~/.equinox/.
set -euo pipefail
cd "$(dirname "$0")/.."

# A miniatura do sistema (picture-in-picture) só existe a partir da API 26/31, então
# compilamos contra uma plataforma recente (>= 34). O app continua rodando no Android 7+.
find_jar() {
  local base jar api
  for base in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" /usr/lib/android-sdk /usr/local/lib/android/sdk; do
    [ -n "$base" ] || continue
    for jar in "$base"/platforms/android-*/android.jar; do
      [ -f "$jar" ] || continue
      api="${jar%/android.jar}"; api="${api##*android-}"
      case "$api" in ''|*[!0-9]*) continue ;; esac
      [ "$api" -ge 34 ] && echo "$api $jar"
    done
  done | sort -n | head -1 | cut -d' ' -f2-
}
ANDROID_JAR="${ANDROID_JAR:-$(find_jar)}"
VERSION_NAME="$(node -p 'require("./package.json").version')"
VERSION_CODE="${VERSION_CODE:-1}"
OUT=build/android

for tool in aapt2 javac dalvik-exchange zip zipalign apksigner keytool node; do
  command -v "$tool" >/dev/null || { echo "Ferramenta ausente: $tool" >&2; exit 1; }
done
[ -f "${ANDROID_JAR:-}" ] || {
  echo "android.jar (API 34 ou mais nova) não encontrado. Instale a plataforma android-34 do SDK" >&2
  echo "ou defina ANDROID_JAR=/caminho/para/android.jar" >&2
  exit 1
}

npm run --silent web
rm -rf "$OUT" && mkdir -p "$OUT/classes" dist

aapt2 compile --dir android/res -o "$OUT/res.zip"
aapt2 link -I "$ANDROID_JAR" --manifest android/AndroidManifest.xml -A build/web \
  --min-sdk-version 24 --target-sdk-version 34 \
  --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" \
  -o "$OUT/unsigned.apk" "$OUT/res.zip"

# O dx não entende lambdas: o código Java usa classes anônimas.
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -classpath "$ANDROID_JAR" \
  -d "$OUT/classes" $(find android/java -name '*.java')
dalvik-exchange --dex --min-sdk-version=24 --output="$OUT/classes.dex" "$OUT/classes"
(cd "$OUT" && zip -q unsigned.apk classes.dex)
zipalign -f -p 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

if [ -z "${KEYSTORE:-}" ]; then
  KEYSTORE="$HOME/.equinox/dev.keystore"
  KEYSTORE_PASS=android
  KEY_ALIAS=equinoxdev
  if [ ! -f "$KEYSTORE" ]; then
    mkdir -p "$(dirname "$KEYSTORE")"
    keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYSTORE_PASS" -keypass "$KEYSTORE_PASS" \
      -alias "$KEY_ALIAS" -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=Equinox Dev"
  fi
fi
export KEYSTORE_PASS
APK="dist/equinox-$VERSION_NAME.apk"
apksigner sign --ks "$KEYSTORE" --ks-key-alias "$KEY_ALIAS" --ks-pass env:KEYSTORE_PASS \
  --key-pass env:KEYSTORE_PASS --out "$APK" "$OUT/aligned.apk"
rm -f "$APK.idsig"
apksigner verify "$APK"
echo "APK pronto: $APK"
