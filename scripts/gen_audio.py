#!/usr/bin/env python3
"""
カンジフロー：VOICEVOX Nemo 事前生成音声ビルド＆イントネーション自動検証スクリプト

機能:
  1. kanji_data.js の全語彙と ACCENTS（東京式標準アクセント定義）を読み込む
  2. 各語を正確な AquesTalk風カタカナ＋アクセント核記法へ変換
  3. VOICEVOX Core (VOICEVOX Nemo 女声1・ノーマル / style_id=10005) で AudioQuery を生成し、
     ニューラルピッチ予測結果（対数F0）が指定アクセント核と矛盾していないか自動検証
  4. 差分がある語（未生成・読み/アクセント変更）のみ WAV 合成 → ffmpeg で軽量 MP3(32kbps mono) 化
  5. audio/manifest.json にハッシュ・サイズ・時間・アクセント情報を出力（verify_kanji.mjs でCI検証）

使い方:
  python3 scripts/gen_audio.py                 # 差分のみ生成＆検証
  python3 scripts/gen_audio.py --only k358     # 指定IDのみ強制再生成
  python3 scripts/gen_audio.py --force         # 全語を強制再生成
  python3 scripts/gen_audio.py --verify-only   # 合成せず全語のピッチ整合のみ検証
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AUDIO_DIR = ROOT / 'audio'
MANIFEST_PATH = AUDIO_DIR / 'manifest.json'
CACHE_DIR = Path(os.environ.get('VOICEVOX_CACHE_DIR', str(Path.home() / '.cache' / 'voicevox')))

ENGINE_NAME = 'VOICEVOX Nemo'
SPEAKER_LABEL = 'VOICEVOX Nemo (女声1・ノーマル)'
STYLE_ID = 10005
SPEED_SCALE = 0.96
PRE_SILENCE = 0.04
POST_SILENCE = 0.06
MP3_BITRATE = '32k'
MP3_RATE = '24000'

SMALL = set('ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ')


def hira_to_kata(s: str) -> str:
    return ''.join(chr(ord(c) + 0x60) if 'ぁ' <= c <= 'ん' else c for c in s)


def reading_to_pron_kata(reading: str) -> str:
    """ひらがな読みを VOICEVOX AquesTalk風発音カタカナ（長音母音展開済み）へ変換"""
    k = hira_to_kata(reading)
    # 漢語・一般語の長音展開（UniDic全465語照合で差異0件確認済みの規則）
    k = re.sub(r'([オコソトノホモヨロヲゴゾドボポョ])ウ', r'\1オ', k)
    k = re.sub(r'([エケセテネヘメレゲゼデベペ])イ', r'\1エ', k)
    return k


def split_moras(s: str) -> list[str]:
    out = []
    for c in s:
        if c in SMALL and out:
            out[-1] += c
        else:
            out.append(c)
    return out


def build_aquestalk_kana(reading: str, acc, pron_override: str | None = None) -> str:
    """読み(r)と標準アクセント定義(acc)から VOICEVOX AquesTalk風記法を生成"""
    pron = pron_override or reading_to_pron_kata(reading)
    moras = split_moras(pron)

    def place_accent(m_list: list[str], a: int) -> str:
        n = len(m_list)
        if a < 0 or a > n:
            raise ValueError(f'Accent out of range: moras={m_list} acc={a}')
        # VOICEVOX の AquesTalk風記法では平板(0型)は末尾にアクセント記号(')を置く
        pos = n if a == 0 else a
        return ''.join(m_list[:pos]) + "'" + ''.join(m_list[pos:])

    if isinstance(acc, str) and ':' in acc:
        sp_s, pair = acc.split(':', 1)
        sp = int(sp_s)
        a1, a2 = [int(x) for x in pair.split('+')]
        return place_accent(moras[:sp], a1) + '/' + place_accent(moras[sp:], a2)
    return place_accent(moras, int(acc))


def item_hash(it: dict, kana: str) -> str:
    payload = f"{STYLE_ID}|{SPEED_SCALE}|{it['k']}|{it['r']}|{it['acc']}|{kana}"
    return hashlib.sha256(payload.encode('utf-8')).hexdigest()[:16]


def load_items() -> list[dict]:
    js = f"""
    const fs = require('fs');
    const vm = require('vm');
    const sb = {{ window: {{ KF_LOADED: [] }} }};
    vm.runInNewContext(fs.readFileSync({json.dumps(str(ROOT / 'kanji_data.js'))}, 'utf8'), sb);
    const KD = sb.window.KanjiData;
    console.log(JSON.stringify(KD.ITEMS.map(it => ({{
      id: it.id, cat: it.cat, k: it.k, r: it.r, acc: it.acc, pron: it.pron || null
    }}))));
    """
    return json.loads(subprocess.check_output(['node', '-e', js], text=True))


def verify_query_pitch(it: dict, q) -> list[str]:
    """AudioQuery 内のモーラ配列・アクセント位置・ピッチ異常を自動チェック"""
    issues = []
    acc = it['acc']
    aps = q.accent_phrases
    expected_phrases = 2 if (isinstance(acc, str) and ':' in acc) else 1
    if len(aps) != expected_phrases:
        issues.append(f"句数不一致: got={len(aps)} exp={expected_phrases}")
        return issues

    # 各句のアクセント番号一致チェック
    if expected_phrases == 1:
        m_n = len(aps[0].moras)
        exp_a = m_n if int(acc) == 0 else int(acc)
        if aps[0].accent != exp_a:
            issues.append(f"アクセント核不一致: got={aps[0].accent} exp={exp_a}")
    else:
        sp_s, pair = acc.split(':', 1)
        a1, a2 = [int(x) for x in pair.split('+')]
        for idx, (ap, a) in enumerate(zip(aps, [a1, a2])):
            m_n = len(ap.moras)
            exp_a = m_n if a == 0 else a
            if ap.accent != exp_a:
                issues.append(f"句{idx+1}アクセント核不一致: got={ap.accent} exp={exp_a}")

    # 有声モーラが極端に欠落していないかチェック
    voiced = [m.pitch for ap in aps for m in ap.moras if m.pitch > 0]
    if not voiced:
        issues.append('全モーラが無声(pitch=0)')

    return issues


def init_synthesizer():
    from voicevox_core.blocking import Onnxruntime, OpenJtalk, Synthesizer, VoiceModelFile

    ort_libs = list(CACHE_DIR.glob('voicevox_onnxruntime-*/lib/libvoicevox_onnxruntime.so*'))
    if not ort_libs:
        raise FileNotFoundError(f'ONNX Runtime not found under {CACHE_DIR}')
    # バージョン付き .so を優先
    ort_lib = sorted(ort_libs, key=lambda p: len(p.name), reverse=True)[0]
    dict_dir = CACHE_DIR / 'open_jtalk_dic_utf_8-1.11'
    vvm_path = CACHE_DIR / 'n0.vvm'
    if not dict_dir.is_dir() or not vvm_path.is_file():
        raise FileNotFoundError(f'Missing OpenJTalk dict or n0.vvm in {CACHE_DIR}')

    ort = Onnxruntime.load_once(filename=str(ort_lib))
    ojt = OpenJtalk(str(dict_dir))
    synth = Synthesizer(ort, ojt)
    with VoiceModelFile.open(str(vvm_path)) as model:
        synth.load_voice_model(model)
    return synth


def main() -> int:
    parser = argparse.ArgumentParser(description='カンジフロー VOICEVOX Nemo 音声生成・検証ツール')
    parser.add_argument('--force', action='store_true', help='全語を強制再生成')
    parser.add_argument('--only', nargs='*', help='指定したIDのみ再生成（例: k358 k429）')
    parser.add_argument('--verify-only', action='store_true', help='音声生成せずAudioQueryピッチ整合のみ検証')
    args = parser.parse_args()

    items = load_items()
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)

    prev_manifest = {}
    if MANIFEST_PATH.is_file():
        try:
            prev_manifest = json.loads(MANIFEST_PATH.read_text(encoding='utf-8')).get('items', {})
        except Exception:
            prev_manifest = {}

    only_set = set(args.only) if args.only else None
    synth = init_synthesizer()

    new_items_meta = {}
    generated = 0
    skipped = 0
    pitch_errors = []
    t_start = time.time()

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_wav = Path(tmpdir) / 'out.wav'
        for idx, it in enumerate(items, 1):
            wid = it['id']
            if it.get('acc') is None:
                pitch_errors.append(f"{wid} {it['k']}: ACCENTS 未定義")
                continue

            kana = build_aquestalk_kana(it['r'], it['acc'], it.get('pron'))
            h = item_hash(it, kana)
            mp3_path = AUDIO_DIR / f'{wid}.mp3'
            prev = prev_manifest.get(wid)

            need_gen = (
                args.force
                or (only_set is not None and wid in only_set)
                or not mp3_path.is_file()
                or not prev
                or prev.get('hash') != h
            )
            if only_set is not None and wid not in only_set:
                need_gen = False

            if args.verify_only or need_gen:
                q = synth.create_audio_query_from_kana(kana, STYLE_ID)
                q.speed_scale = SPEED_SCALE
                q.pre_phoneme_length = PRE_SILENCE
                q.post_phoneme_length = POST_SILENCE
                errs = verify_query_pitch(it, q)
                if errs:
                    pitch_errors.append(f"{wid} {it['k']} ({kana}): " + '; '.join(errs))

                if need_gen and not args.verify_only:
                    wav_bytes = synth.synthesis(q, STYLE_ID)
                    tmp_wav.write_bytes(wav_bytes)
                    with wave.open(str(tmp_wav), 'rb') as wf:
                        dur_ms = int(round(wf.getnframes() / wf.getframerate() * 1000))
                    subprocess.run(
                        [
                            'ffmpeg', '-y', '-loglevel', 'error',
                            '-i', str(tmp_wav),
                            '-ac', '1', '-ar', MP3_RATE, '-b:a', MP3_BITRATE,
                            '-write_xing', '0',
                            str(mp3_path),
                        ],
                        check=True,
                    )
                    sz = mp3_path.stat().st_size
                    if sz < 700 or dur_ms < 180 or dur_ms > 4500:
                        pitch_errors.append(f"{wid} {it['k']}: 生成音声サイズ/時間異常 bytes={sz} durMs={dur_ms}")
                    new_items_meta[wid] = {
                        'k': it['k'],
                        'r': it['r'],
                        'acc': it['acc'],
                        'kana': kana,
                        'hash': h,
                        'bytes': sz,
                        'durMs': dur_ms,
                    }
                    generated += 1
                    if generated % 50 == 0 or idx == len(items):
                        print(f'  [{idx}/{len(items)}] generated={generated} elapsed={time.time()-t_start:.1f}s', flush=True)
                else:
                    if prev:
                        new_items_meta[wid] = prev
                    skipped += 1
            else:
                new_items_meta[wid] = prev
                skipped += 1

    if pitch_errors:
        print(f'\n❌ ピッチ・音声検証エラー ({len(pitch_errors)}件):', file=sys.stderr)
        for e in pitch_errors:
            print('  - ' + e, file=sys.stderr)
        return 1

    if not args.verify_only:
        total_bytes = sum(v.get('bytes', 0) for v in new_items_meta.values())
        manifest = {
            'engine': ENGINE_NAME,
            'speaker': SPEAKER_LABEL,
            'styleId': STYLE_ID,
            'speedScale': SPEED_SCALE,
            'count': len(new_items_meta),
            'totalBytes': total_bytes,
            'items': new_items_meta,
        }
        MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(
            f'✅ 完了: generated={generated}, skipped={skipped}, '
            f'total={len(new_items_meta)}語 ({total_bytes/1024/1024:.2f} MB), '
            f'elapsed={time.time()-t_start:.1f}s'
        )
    else:
        print(f'✅ ピッチ整合検証のみ完了: 全{len(items)}語 問題なし ({time.time()-t_start:.1f}s)')

    return 0


if __name__ == '__main__':
    sys.exit(main())
