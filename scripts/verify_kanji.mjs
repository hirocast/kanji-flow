#!/usr/bin/env node
// カンジフロー：語彙・例文・誤読選択肢・バージョン整合・構文の自動検証スクリプト
// 使い方: node scripts/verify_kanji.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const errors = [];
const warnings = [];
function fail(msg) { errors.push(msg); }
function warn(msg) { warnings.push(msg); }

// 1. バージョン一元管理チェック（version.json / boot.js / index.html）
let manifest = null;
try {
  manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  if (!manifest.version || typeof manifest.version !== 'string') {
    fail('version.json に version がありません');
  }
} catch (e) {
  fail('version.json の読み込みに失敗しました: ' + e.message);
}

const bootCode = fs.readFileSync(path.join(ROOT, 'boot.js'), 'utf8');
const bootSandbox = { window: { addEventListener() {} }, document: {} };
try {
  vm.runInNewContext(bootCode, bootSandbox);
} catch (e) {
  fail('boot.js の実行チェックに失敗しました: ' + e.message);
}
const bootVer = bootSandbox.window.KF_APP_VER;
const kfFiles = Array.isArray(bootSandbox.window.KF_FILES) ? bootSandbox.window.KF_FILES : [];

if (manifest && manifest.version && bootVer !== manifest.version) {
  fail(`バージョン不一致: version.json(${manifest.version}) !== boot.js(${bootVer})`);
}

const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const assetRefs = [...indexHtml.matchAll(/(?:href|src)="([^"]+\.(?:css|js))(?:\?v=([^"]+))?"/g)];
for (const [, file, ver] of assetRefs) {
  if (!ver) {
    fail(`index.html の ${file} に ?v= クエリがありません`);
  } else if (bootVer && ver !== bootVer) {
    fail(`index.html の ${file}?v=${ver} が boot.js(${bootVer}) と一致しません`);
  }
}

// CSP チェック（インラインスクリプトや inline on* ハンドラが混入していないか）
if (!indexHtml.includes('Content-Security-Policy')) {
  fail('index.html に Content-Security-Policy メタタグがありません');
}
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(indexHtml)) {
  fail('index.html にインライン <script> があります（CSP script-src self 違反）');
}
if (/\son(?:click|load|error|change|input|submit)=/i.test(indexHtml)) {
  fail('index.html にインラインイベントハンドラ（on*=）があります');
}

// 2. 全 JS ファイルの構文チェック＆KF_LOADED.push チェック
const allJsFiles = ['boot.js', ...kfFiles, 'boot_check.js'];
for (const f of allJsFiles) {
  const full = path.join(ROOT, f);
  if (!fs.existsSync(full)) {
    fail(`必須 JS ファイルが存在しません: ${f}`);
    continue;
  }
  try {
    execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
  } catch (e) {
    fail(`構文エラー (${f}): ${(e.stderr || e.message).toString().trim()}`);
  }
  if (kfFiles.includes(f)) {
    const src = fs.readFileSync(full, 'utf8');
    if (!src.includes(`KF_LOADED.push('${f}')`) && !src.includes(`KF_LOADED.push("${f}")`)) {
      fail(`${f} 末尾に KF_LOADED.push('${f}') がありません`);
    }
    if (!indexHtml.includes(`src="${f}?v=`)) {
      fail(`index.html で ${f} が読み込まれていません`);
    }
  }
}

// 3. kanji_data.js の全語彙・例文・誤読選択肢の徹底検証
const dataCode = fs.readFileSync(path.join(ROOT, 'kanji_data.js'), 'utf8');
const dataSandbox = { window: { KF_LOADED: [] } };
vm.runInNewContext(dataCode, dataSandbox);
const KD = dataSandbox.window.KanjiData;
if (!KD || !Array.isArray(KD.ITEMS) || !Array.isArray(KD.LEVELS)) {
  fail('KanjiData の初期化に失敗しました');
} else {
  const { LEVELS, ITEMS, BY_ID, buildChoices } = KD;
  const validCats = new Set(LEVELS.filter(l => l.id !== 'mix').map(l => l.id));
  const seenIds = new Set();
  const seenKanji = new Set();
  const PURE_HIRA = /^[ぁ-んー]+$/;
  const SENTENCE_END = /[。！？!?]$/;

  if (ITEMS.length !== 465) {
    warn(`総語数が 465 ではなく ${ITEMS.length} です（意図した追加なら問題ありません）`);
  }

  for (let idx = 0; idx < ITEMS.length; idx++) {
    const it = ITEMS[idx];
    const expectedId = 'k' + String(idx + 1).padStart(3, '0');
    if (it.id !== expectedId) {
      fail(`[${it.id}] ID連番不一致: 期待=${expectedId}`);
    }
    if (seenIds.has(it.id)) fail(`[${it.id}] ID重複`);
    seenIds.add(it.id);

    if (!validCats.has(it.cat)) fail(`[${it.id}] 不正なカテゴリ: ${it.cat}`);
    if (!it.k || typeof it.k !== 'string') fail(`[${it.id}] 漢字が空`);
    if (seenKanji.has(it.k)) fail(`[${it.id}] 漢字が重複しています: ${it.k}`);
    seenKanji.add(it.k);

    if (!it.r || !PURE_HIRA.test(it.r)) {
      fail(`[${it.id}] ${it.k} の読みが純ひらがなではありません: "${it.r}"`);
    }
    if (!it.sub || !it.m) {
      fail(`[${it.id}] ${it.k} の sub または意味(m)が空です`);
    }

    // 例文整合チェック
    if (!it.e || it.e.length < 6) {
      fail(`[${it.id}] ${it.k} の例文が短すぎます: "${it.e}"`);
    } else {
      if (!SENTENCE_END.test(it.e)) {
        fail(`[${it.id}] ${it.k} の例文が句点/感嘆符で終わっていません: "${it.e}"`);
      }
      const stem = it.k.replace(/[ぁ-ん]+$/, '');
      if (!it.e.includes(it.k) && (!stem || !it.e.includes(stem))) {
        fail(`[${it.id}] ${it.k} が例文に含まれていません: "${it.e}"`);
      }
    }

    // 誤読選択肢チェック（3つ以上・純ひらがな・重複なし・送り仮名整合）
    if (!Array.isArray(it.wrongs) || it.wrongs.length < 3) {
      fail(`[${it.id}] ${it.k} の誤読選択肢が3件未満です`);
    } else {
      const seenChoices = new Set([it.r]);
      const okuriMatch = it.k.match(/[ぁ-ん]+$/);
      const okuri = okuriMatch ? okuriMatch[0] : '';
      if (okuri && !it.r.endsWith(okuri)) {
        fail(`[${it.id}] ${it.k} の正答読み "${it.r}" が送り仮名 "${okuri}" で終わっていません`);
      }
      for (const w of it.wrongs) {
        if (typeof w !== 'string' || !PURE_HIRA.test(w)) {
          fail(`[${it.id}] ${it.k} の誤読選択肢が純ひらがなではありません: "${w}"`);
        }
        if (seenChoices.has(w)) {
          fail(`[${it.id}] ${it.k} の誤読選択肢が重複または正答と一致しています: "${w}"`);
        }
        seenChoices.add(w);
        if (okuri && !w.endsWith(okuri)) {
          fail(`[${it.id}] ${it.k} の誤読選択肢 "${w}" が送り仮名 "${okuri}" と不整合です`);
        }
      }
    }

    // buildChoices 実行検証（読み・意味ともに4択ユニーク＆正答1つ）
    for (const qType of ['read', 'mean']) {
      const ch = buildChoices(it, qType, 4);
      if (!Array.isArray(ch) || ch.length !== 4) {
        fail(`[${it.id}] ${it.k} buildChoices(${qType}) が4択を返しませんでした`);
      } else {
        const okCnt = ch.filter(c => c.correct).length;
        const uniq = new Set(ch.map(c => c.text)).size;
        if (okCnt !== 1 || uniq !== 4) {
          fail(`[${it.id}] ${it.k} buildChoices(${qType}) 不正: okCnt=${okCnt}, uniq=${uniq}`);
        }
      }
    }

    // 東京式標準アクセント定義(ACCENTS)の必須＆拍数範囲チェック
    const moraCount = [...it.r].filter(ch => !/[ぁぃぅぇぉゃゅょゎ]/.test(ch)).length;
    if (it.acc === null || it.acc === undefined) {
      fail(`[${it.id}] ${it.k} の標準アクセント(ACCENTS)が未定義です`);
    } else if (typeof it.acc === 'number') {
      if (!Number.isInteger(it.acc) || it.acc < 0 || it.acc > moraCount) {
        fail(`[${it.id}] ${it.k} のアクセント型(${it.acc})が拍数(${moraCount})の範囲外です`);
      }
    } else if (typeof it.acc === 'string' && /^\d+:\d+\+\d+$/.test(it.acc)) {
      const [spStr, pair] = it.acc.split(':');
      const sp = Number(spStr);
      const [a1, a2] = pair.split('+').map(Number);
      if (sp < 1 || sp >= moraCount || a1 < 0 || a1 > sp || a2 < 0 || a2 > (moraCount - sp)) {
        fail(`[${it.id}] ${it.k} の複合アクセント(${it.acc})が拍数(${moraCount})と不整合です`);
      }
    } else {
      fail(`[${it.id}] ${it.k} のアクセント形式が不正です: ${JSON.stringify(it.acc)}`);
    }

    // 音声読み上げテキストの音韻一致＆語中・語末「は/へ」助詞誤読防止チェック
    const sp = typeof KD.speechText === 'function' ? KD.speechText(it) : it.r;
    if (!sp || typeof sp !== 'string') {
      fail(`[${it.id}] ${it.k} の読み上げテキストが空です`);
    } else {
      const norm = sp
        .replace(/\s+/g, '')
        .replace(/[ァ-ン]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
        .replace(/([おこそとのほもよろをごぞどぼぽょ])ー/g, '$1う');
      if (norm !== it.r) {
        fail(`[${it.id}] ${it.k} の読み上げテキスト "${sp}" が正答読み "${it.r}" と音韻不一致です (norm="${norm}")`);
      }
      if (/[はへ]/.test(sp.slice(1))) {
        fail(`[${it.id}] ${it.k} の読み上げテキスト "${sp}" に助詞誤読リスクのあるひらがな「は/へ」が残っています`);
      }
    }
  }

  // ACCENTS / SPEECH_HINTS / SYNONYMS のキー存在＆妥当性チェック
  if (KD.ACCENTS && typeof KD.ACCENTS === 'object') {
    for (const k of Object.keys(KD.ACCENTS)) {
      if (!seenKanji.has(k)) {
        fail(`ACCENTS に存在しない漢字キーがあります: "${k}"`);
      }
    }
  }
  if (KD.SPEECH_HINTS && typeof KD.SPEECH_HINTS === 'object') {
    for (const k of Object.keys(KD.SPEECH_HINTS)) {
      if (!seenKanji.has(k)) {
        fail(`SPEECH_HINTS に存在しない漢字キーがあります: "${k}"`);
      }
    }
  }
  if (KD.SYNONYMS && typeof KD.SYNONYMS === 'object') {
    const readByK = Object.create(null);
    ITEMS.forEach(it => { readByK[it.k] = it.r; });
    for (const [k, arr] of Object.entries(KD.SYNONYMS)) {
      if (!seenKanji.has(k)) {
        fail(`SYNONYMS に存在しない漢字キーがあります: "${k}"`);
        continue;
      }
      if (!Array.isArray(arr) || arr.length === 0 || arr.length > 4) {
        fail(`SYNONYMS["${k}"] は1〜4件の配列である必要があります`);
        continue;
      }
      const seenSyn = new Set();
      for (const s of arr) {
        const str = typeof s === 'string' ? s.trim() : '';
        const base = str.split('（')[0];
        if (!str || base === k || str === readByK[k]) {
          fail(`SYNONYMS["${k}"] に不正または自己参照の類語があります: "${s}"`);
        }
        if (seenSyn.has(str)) {
          fail(`SYNONYMS["${k}"] に重複する類語があります: "${s}"`);
        }
        seenSyn.add(str);
      }
    }
  }

  // 4. 事前生成音声(audio/kXXX.mp3)＆ audio/manifest.json の完全整合チェック
  const audioDir = path.join(ROOT, 'audio');
  const manifestPath = path.join(audioDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    fail('audio/manifest.json が存在しません（python3 scripts/gen_audio.py を実行してください）');
  } else {
    let audioManifest = null;
    try {
      audioManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (e) {
      fail('audio/manifest.json の JSON パースに失敗しました: ' + e.message);
    }
    const mItems = audioManifest && audioManifest.items ? audioManifest.items : {};
    for (const it of ITEMS) {
      const mp3 = path.join(audioDir, `${it.id}.mp3`);
      if (!fs.existsSync(mp3)) {
        fail(`[${it.id}] ${it.k} の音声ファイル audio/${it.id}.mp3 がありません（gen_audio.py を実行してください）`);
        continue;
      }
      const stat = fs.statSync(mp3);
      if (stat.size < 700) {
        fail(`[${it.id}] ${it.k} の音声ファイル audio/${it.id}.mp3 のサイズが小さすぎます (${stat.size}B)`);
      }
      const meta = mItems[it.id];
      if (!meta) {
        fail(`[${it.id}] ${it.k} が audio/manifest.json に登録されていません`);
      } else {
        if (meta.k !== it.k || meta.r !== it.r || String(meta.acc) !== String(it.acc)) {
          fail(`[${it.id}] ${it.k} の音声マニフェストが最新データと不一致です（manifest: ${meta.k}/${meta.r}/${meta.acc} vs data: ${it.k}/${it.r}/${it.acc} → gen_audio.py を再実行してください）`);
        }
      }
    }
    const extraAudio = Object.keys(mItems).filter(id => !seenIds.has(id));
    if (extraAudio.length) {
      warn(`audio/manifest.json に未使用のIDがあります: ${extraAudio.join(', ')}`);
    }
  }

  // BY_ID の整合チェック
  if (Object.keys(BY_ID).length !== ITEMS.length) {
    fail(`BY_ID 件数(${Object.keys(BY_ID).length}) !== ITEMS 件数(${ITEMS.length})`);
  }

  console.log(`✅ KanjiData & Audio checked: ${ITEMS.length} items across ${validCats.size} levels (ver ${bootVer})`);
}

if (warnings.length) {
  console.warn('\n⚠️ Warnings:');
  warnings.forEach(w => console.warn('  - ' + w));
}
if (errors.length) {
  console.error(`\n❌ Verification failed (${errors.length} errors):`);
  errors.forEach(e => console.error('  - ' + e));
  process.exit(1);
}
console.log('✅ All syntax, version, CSP, kanji, accent, audio, example, and distractor checks passed!');
