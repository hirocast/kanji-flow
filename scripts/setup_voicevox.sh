#!/usr/bin/env bash
# カンジフロー：アクセント照合 (UniDic) ＆ 音声合成 (VOICEVOX Nemo) の自動セットアップスクリプト
# 使い方: bash scripts/setup_voicevox.sh
set -euo pipefail

VV_VER="0.17.1"
ORT_VER="1.17.3"
CACHE_DIR="${VOICEVOX_CACHE_DIR:-$HOME/.cache/voicevox}"
mkdir -p "$CACHE_DIR"

echo "=== 1. Python パッケージ (fugashi, unidic-lite, voicevox_core) ==="
pip install -q fugashi unidic-lite \
  "https://github.com/VOICEVOX/voicevox_core/releases/download/${VV_VER}/voicevox_core-${VV_VER}-cp310-abi3-manylinux_2_34_x86_64.whl"

echo "=== 2. ffmpeg ==="
if ! command -v ffmpeg >/dev/null 2>&1; then
  sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg >/dev/null
fi

echo "=== 3. VOICEVOX ONNX Runtime / OpenJTalk 辞書 / VOICEVOX Nemo (n0.vvm) ==="
if [ ! -d "${CACHE_DIR}/voicevox_onnxruntime-linux-x64-${ORT_VER}" ]; then
  gh release download "voicevox_onnxruntime-${ORT_VER}" -R VOICEVOX/onnxruntime-builder \
    -p "voicevox_onnxruntime-linux-x64-${ORT_VER}.tgz" -D "$CACHE_DIR" --clobber
  tar -xzf "${CACHE_DIR}/voicevox_onnxruntime-linux-x64-${ORT_VER}.tgz" -C "$CACHE_DIR"
fi

if [ ! -f "${CACHE_DIR}/n0.vvm" ]; then
  gh release download "${VV_VER}" -R VOICEVOX/voicevox_vvm -p "n0.vvm" -D "$CACHE_DIR" --clobber
fi

if [ ! -d "${CACHE_DIR}/open_jtalk_dic_utf_8-1.11" ]; then
  curl -sSL "https://sourceforge.net/projects/open-jtalk/files/Dictionary/open_jtalk_dic-1.11/open_jtalk_dic_utf_8-1.11.tar.gz/download" \
    -o "${CACHE_DIR}/dict.tar.gz"
  tar -xzf "${CACHE_DIR}/dict.tar.gz" -C "$CACHE_DIR"
fi

echo "✅ セットアップ完了: ${CACHE_DIR}"
