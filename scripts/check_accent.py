#!/usr/bin/env python3
"""
カンジフロー：イントネーション（東京式標準アクセント）辞書照合・確認ツール

使い方:
  # 全語彙の ACCENTS を国立国語研究所 UniDic と照合して監査
  python3 scripts/check_accent.py

  # 新しく追加したい語彙の標準アクセント候補を事前確認
  python3 scripts/check_accent.py --lookup 曖昧:あいまい 二律背反:にりつはいはん
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

OKURI_MAP = {
    '楽': '楽しい', '強': '強い', '弱': '弱い', '遠': '遠い', '近': '近い',
    '早': '早い', '広': '広い', '明': '明るい', '休': '休む', '走': '走る',
    '読': '読む', '書': '書く', '考': '考える', '知': '知る', '答': '答え',
}

SMALL = set('ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ')


def hira_to_kata(s: str) -> str:
    return ''.join(chr(ord(c) + 0x60) if 'ぁ' <= c <= 'ん' else c for c in s)


def split_moras(s: str) -> list[str]:
    out = []
    for c in s:
        if c in SMALL and out:
            out[-1] += c
        else:
            out.append(c)
    return out


def format_pitch_visual(reading: str, acc) -> str:
    ms = split_moras(reading)

    def fmt_one(arr: list[str], a: int) -> str:
        if a == 0:
            return ''.join(arr) + '(0)'
        return ''.join(arr[:a]) + '＼' + ''.join(arr[a:]) + f'({a})'

    if isinstance(acc, str) and ':' in acc:
        sp_s, pair = acc.split(':', 1)
        sp = int(sp_s)
        a1, a2 = [int(x) for x in pair.split('+')]
        return fmt_one(ms[:sp], a1) + '・' + fmt_one(ms[sp:], a2)
    return fmt_one(ms, int(acc))


def load_items() -> list[dict]:
    js = f"""
    const fs = require('fs');
    const vm = require('vm');
    const sb = {{ window: {{ KF_LOADED: [] }} }};
    vm.runInNewContext(fs.readFileSync({json.dumps(str(ROOT / 'kanji_data.js'))}, 'utf8'), sb);
    const KD = sb.window.KanjiData;
    console.log(JSON.stringify(KD.ITEMS.map(it => ({{
      id: it.id, cat: it.cat, k: it.k, r: it.r, acc: it.acc
    }}))));
    """
    raw = subprocess.check_output(['node', '-e', js], text=True)
    return json.loads(raw)


def lookup_unidic(tagger, kanji: str, reading: str) -> dict:
    q = OKURI_MAP.get(kanji, kanji)
    r_kata = hira_to_kata(reading)
    ms = list(tagger(q))
    u_kana = ''.join((m.feature.kana or m.surface) for m in ms)
    u_atypes = [m.feature.aType for m in ms]

    if len(ms) == 1 and u_kana == r_kata and u_atypes[0] not in (None, '*', ''):
        return {
            'source': 'unidic(kanji)',
            'candidates': [int(x) for x in u_atypes[0].split(',')],
            'morphs': [(m.surface, m.feature.kana, m.feature.aType) for m in ms],
        }

    # 難読語・当て字はひらがな読みでも辞書照合を試みる
    ms_r = list(tagger(reading))
    r_u_kana = ''.join((m.feature.kana or m.surface) for m in ms_r)
    r_u_atypes = [m.feature.aType for m in ms_r]
    if len(ms_r) == 1 and r_u_kana == r_kata and r_u_atypes[0] not in (None, '*', ''):
        return {
            'source': 'unidic(kana)',
            'candidates': [int(x) for x in r_u_atypes[0].split(',')],
            'morphs': [(m.surface, m.feature.kana, m.feature.aType) for m in ms_r],
        }

    return {
        'source': 'compound/unlisted',
        'candidates': [],
        'morphs': [(m.surface, m.feature.kana, m.feature.aType) for m in ms],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description='カンジフロー 東京式標準アクセント照合ツール')
    parser.add_argument('--lookup', nargs='*', help='新語候補を "漢字:よみ" 形式で照合')
    parser.add_argument('--show-all-diff', action='store_true', help='UniDicと異なる全語（複合語含む）を表示')
    args = parser.parse_args()

    try:
        import fugashi
    except ImportError:
        print('ERROR: fugashi / unidic-lite が必要です: pip install fugashi unidic-lite', file=sys.stderr)
        return 1

    tagger = fugashi.Tagger()

    if args.lookup:
        print('=== 新規語彙アクセント照合（UniDic） ===')
        for entry in args.lookup:
            if ':' not in entry:
                print(f'  [SKIP] "漢字:よみ" 形式で指定してください: {entry}')
                continue
            k, r = entry.split(':', 1)
            info = lookup_unidic(tagger, k, r)
            mora_n = len(split_moras(r))
            if info['candidates']:
                vis = ' / '.join(format_pitch_visual(r, c) for c in info['candidates'])
                print(f"  {k} ({r}, {mora_n}拍) [{info['source']}] -> 推奨候補: {vis}")
            else:
                print(f"  {k} ({r}, {mora_n}拍) [複合語/未登録] morphs={info['morphs']}")
                print('    → NHK日本語発音アクセント新辞典 / Wiktionary等で確認し、ACCENTS へ数値または "前拍:前核+後核" で登録してください')
        return 0

    items = load_items()
    missing = []
    mismatched_single = []
    compound_list = []

    for it in items:
        acc = it.get('acc')
        if acc is None:
            missing.append(it)
            continue
        info = lookup_unidic(tagger, it['k'], it['r'])
        if info['candidates']:
            if isinstance(acc, int) and acc in info['candidates']:
                continue
            mismatched_single.append((it, info))
        else:
            compound_list.append((it, info))

    print(f'✅ 照合完了: 全{len(items)}語 | 未定義:{len(missing)} | 単一語UniDic差異:{len(mismatched_single)} | 複合語/手動管理:{len(compound_list)}')
    if missing:
        print('\n❌ ACCENTS 未定義:')
        for it in missing:
            print(f"  {it['id']} {it['k']} ({it['r']})")
    if mismatched_single:
        print('\n⚠️ 単一語で UniDic 候補外の指定（意図的なNHK優先か確認）:')
        for it, info in mismatched_single:
            print(f"  {it['id']} {it['k']} ({it['r']}): 設定={format_pitch_visual(it['r'], it['acc'])} vs UniDic={info['candidates']}")
    if args.show_all_diff and compound_list:
        print('\nℹ️ 複合語・四字熟語など手動管理一覧:')
        for it, info in compound_list:
            print(f"  {it['id']} {it['k']} ({it['r']}): 設定={format_pitch_visual(it['r'], it['acc'])} | morphs={info['morphs']}")

    return 1 if missing else 0


if __name__ == '__main__':
    sys.exit(main())
