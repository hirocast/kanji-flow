// File: sound.js
// カンジフロー：和モダン効果音（Web Audio API）＆ 音声読み上げ（Web Speech API）
(function (global) {
  'use strict';

  let ctx = null;
  let sfxOn = true;
  let speechOn = true;
  let jaVoice = null;
  let lastSpoken = '';

  function pickJaVoice() {
    if (!global.speechSynthesis || typeof global.speechSynthesis.getVoices !== 'function') return null;
    try {
      const voices = global.speechSynthesis.getVoices() || [];
      if (!voices.length) return jaVoice;
      const jaList = voices.filter(v => v && /^ja(?:[-_]|$)/i.test(v.lang || ''));
      if (!jaList.length) return null;
      jaVoice =
        jaList.find(v => v.localService && v.default) ||
        jaList.find(v => v.default) ||
        jaList.find(v => v.localService) ||
        jaList[0];
      return jaVoice;
    } catch (e) {
      return jaVoice;
    }
  }

  if (global.speechSynthesis) {
    pickJaVoice();
    try {
      if (typeof global.speechSynthesis.addEventListener === 'function') {
        global.speechSynthesis.addEventListener('voiceschanged', pickJaVoice);
      }
    } catch (e) {}
  }

  function resolveSpeechText(target) {
    if (!target) return '';
    if (global.KanjiData && typeof global.KanjiData.speechText === 'function') {
      return global.KanjiData.speechText(target);
    }
    if (typeof target === 'object') return String(target.sp || target.r || '');
    return String(target);
  }

  function ensureCtx() {
    if (!ctx) {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freq, dur, type, vol, delay, slideTo) {
    if (!sfxOn) return;
    const c = ensureCtx();
    if (!c) return;
    const t0 = c.currentTime + (delay || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || 'triangle';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol || 0.16, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  // 和の五音音階（ヨナ抜き音階: C D E G A）
  const PENTA = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

  const Sound = {
    setSfx(v) { sfxOn = !!v; },
    setSpeech(v) {
      speechOn = !!v;
      if (!speechOn && global.speechSynthesis) {
        try { global.speechSynthesis.cancel(); } catch (e) {}
      }
    },
    isSfx() { return sfxOn; },
    isSpeech() { return speechOn; },

    tap() {
      tone(660, 0.055, 'sine', 0.09, 0, 740);
    },

    flip() {
      tone(420, 0.07, 'triangle', 0.1, 0, 620);
    },

    // 正解（コンボが伸びるほど音階が上がって気持ちいい！）
    correct(combo) {
      const idx = Math.min(PENTA.length - 2, Math.max(0, (combo || 1) - 1));
      const f1 = PENTA[idx];
      const f2 = PENTA[idx + 1];
      tone(f1, 0.13, 'triangle', 0.18, 0);
      tone(f2, 0.22, 'sine', 0.19, 0.065);
    },

    // 不正解（やさしい低めポコッ）
    wrong() {
      tone(220, 0.12, 'sawtooth', 0.08, 0, 175);
      tone(170, 0.16, 'triangle', 0.11, 0.07, 140);
    },

    // 拍子木風スタート「カンッ・カンッ！」
    start() {
      tone(1180, 0.06, 'triangle', 0.16, 0, 980);
      tone(1320, 0.08, 'triangle', 0.18, 0.11, 1080);
    },

    // ハンコ「ポンッ」
    stamp() {
      tone(320, 0.08, 'sine', 0.18, 0, 180);
      tone(784, 0.18, 'triangle', 0.14, 0.04, 1046.5);
    },

    // クリア・勝利ファンファーレ
    fanfare() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => {
        tone(f, i === notes.length - 1 ? 0.45 : 0.16, 'triangle', 0.17, i * 0.085);
      });
    },

    // 診断用：AudioContext の状態
    getCtxState() {
      return ctx ? ctx.state : '未起動';
    },

    // 診断用：選択中の日本語ボイス＆直近発話テキスト
    getSpeechInfo() {
      const v = pickJaVoice();
      const vName = v && v.name ? v.name : 'auto';
      return 'Voice:' + vName + (lastSpoken ? (' / 直近:' + lastSpoken) : '');
    },

    stopSpeak() {
      if (global.speechSynthesis) {
        try { global.speechSynthesis.cancel(); } catch (e) {}
      }
    },

    // 日本語音声読み上げ（読み方を耳からもクリアにインプット！）
    // iOS Safari のユーザージェスチャ制約を守るため、常に同期的に speak() を呼ぶ
    speak(target) {
      if (!speechOn || !target || !global.speechSynthesis) return;
      const text = resolveSpeechText(target);
      if (!text) return;
      try {
        global.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'ja-JP';
        const v = pickJaVoice();
        if (v) u.voice = v;
        // 1音1音（特に「はい」「たい」などの母音連続）が潰れない標準寄りの速度
        u.rate = 0.95;
        u.pitch = 1.0;
        u.volume = 0.95;
        lastSpoken = text;
        global.speechSynthesis.speak(u);
      } catch (e) {}
    }
  };

  global.Sound = Sound;
  if (global.KF_LOADED) global.KF_LOADED.push('sound.js');
})(window);
