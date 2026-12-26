#!/usr/bin/env bash
# Essai de l'APK sur un émulateur Android (workflow « APK de recette », job « essai ») : installe,
# ouvre l'application, attend, et échoue si elle s'est fermée. Le journal (logcat) est gardé.
set -u
APK="$1"
PKG="$2"
OUT="${3:-essai-apk}"
mkdir -p "$OUT"
adb logcat -c
adb install -r "$APK"
adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1
sleep 40
adb exec-out screencap -p > "$OUT/ecran.png" || true
adb logcat -d > "$OUT/logcat.txt"
grep -E "AndroidRuntime|ReactNativeJS|FATAL|Hermes|ReactNative" "$OUT/logcat.txt" | tail -200 > "$OUT/extrait.txt" || true
if adb shell pidof "$PKG" > /dev/null; then
  echo "L'application tourne toujours après 40 s."
  # Relance à froid : relit les données enregistrées au premier lancement.
  adb shell am force-stop "$PKG"
  adb logcat -c
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1
  sleep 25
  adb logcat -d > "$OUT/logcat-relance.txt"
  if adb shell pidof "$PKG" > /dev/null; then
    echo "Relance : l'application tourne toujours."
    exit 0
  fi
  echo "::error::L'application s'est fermée à la relance."
  grep -E "AndroidRuntime|ReactNativeJS|FATAL" -A30 "$OUT/logcat-relance.txt" | head -150
  exit 1
fi
echo "::error::L'application s'est fermée au lancement."
grep -E "AndroidRuntime|ReactNativeJS|FATAL" -A30 "$OUT/logcat.txt" | head -150
exit 1
