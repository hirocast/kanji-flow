// File: sound.js
// カンジフロー：和モダン効果音（Web Audio API）＆ VOICEVOX Nemo 標準イントネーション音声（オフライン時 Web Speech API フォールバック）
(function (global) {
  'use strict';

  let ctx = null;
  let sfxOn = true;
  let speechOn = true;
  let jaVoice = null;
  let lastSpoken = '';
  let lastEngine = 'Nemo(MP3)';

  // 事前生成 VOICEVOX Nemo MP3 用キャッシュ＆再生管理
  const MAX_RAW_CACHE = 80;
  const MAX_BUF_CACHE = 120;
  const rawCache = new Map();
  const bufCache = new Map();
  const inflightRaw = new Map();
  let activeVoiceSource = null;
  let playSeq = 0;

  function cacheSet(map, key, val, max) {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > max) {
      const oldest = map.keys().next().value;
      map.delete(oldest);
    }
  }

  function audioUrl(id) {
    const ver = global.KF_APP_VER ? ('?v=' + encodeURIComponent(global.KF_APP_VER)) : '';
    return 'audio/' + encodeURIComponent(id) + '.mp3' + ver;
  }

  function extractKanjiId(target) {
    if (!target || typeof target !== 'object') return null;
    const id = String(target.id || '');
    return /^k\d{3,}$/.test(id) ? id : null;
  }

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

  function fetchRawAudio(id) {
    if (rawCache.has(id)) return Promise.resolve(rawCache.get(id));
    if (inflightRaw.has(id)) return inflightRaw.get(id);
    if (typeof global.fetch !== 'function') return Promise.reject(new Error('no fetch'));

    const p = global.fetch(audioUrl(id), { cache: 'force-cache' })
      .then(res => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      })
      .then(ab => {
        cacheSet(rawCache, id, ab, MAX_RAW_CACHE);
        inflightRaw.delete(id);
        return ab;
      })
      .catch(err => {
        inflightRaw.delete(id);
        throw err;
      });
    inflightRaw.set(id, p);
    return p;
  }

  function decodeBuffer(c, id, ab) {
    if (bufCache.has(id)) return Promise.resolve(bufCache.get(id));
    const copy = ab.slice(0);
    return new Promise((resolve, reject) => {
      try {
        const ret = c.decodeAudioData(
          copy,
          buf => {
            cacheSet(bufCache, id, buf, MAX_BUF_CACHE);
            resolve(buf);
          },
          err => reject(err || new Error('decodeAudioData failed'))
        );
        if (ret && typeof ret.then === 'function') {
          ret.then(
            buf => {
              cacheSet(bufCache, id, buf, MAX_BUF_CACHE);
              resolve(buf);
            },
            reject
          );
        }
      } catch (e) {
        reject(e);
      }
    });
  }

  function stopVoiceSource() {
    if (activeVoiceSource) {
      try { activeVoiceSource.stop(); } catch (e) {}
      try { activeVoiceSource.disconnect(); } catch (e) {}
      activeVoiceSource = null;
    }
  }

  function playVoiceBuffer(c, buf, delaySec) {
    stopVoiceSource();
    const src = c.createBufferSource();
    const gain = c.createGain();
    src.buffer = buf;
    gain.gain.value = 1.05;
    src.connect(gain);
    gain.connect(c.destination);
    src.onended = () => {
      if (activeVoiceSource === src) activeVoiceSource = null;
    };
    activeVoiceSource = src;
    const when = c.currentTime + Math.max(0, delaySec || 0);
    src.start(when);
  }

  function speakFallbackTTS(target) {
    if (!speechOn || !target || !global.speechSynthesis) return;
    const text = resolveSpeechText(target);
    if (!text) return;
    try {
      global.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      const v = pickJaVoice();
      if (v) u.voice = v;
      u.rate = 0.95;
      u.pitch = 1.0;
      u.volume = 0.95;
      lastEngine = 'TTS:' + (v && v.name ? v.name : 'auto');
      lastSpoken = text;
      global.speechSynthesis.speak(u);
    } catch (e) {}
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
      if (!speechOn) Sound.stopSpeak();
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

    // 診断用：音声エンジン＆直近発話情報
    getSpeechInfo() {
      return 'Engine:' + lastEngine + (lastSpoken ? (' / 直近:' + lastSpoken) : '');
    },

    // 出題時の先読みキャッシュ（解答タップ時に0ms遅延で再生するため）
    preload(target) {
      if (!speechOn) return;
      const id = extractKanjiId(target);
      if (!id || bufCache.has(id)) return;
      fetchRawAudio(id)
        .then(ab => {
          if (ctx && ctx.state === 'running') {
            return decodeBuffer(ctx, id, ab);
          }
        })
        .catch(() => {});
    },

    stopSpeak() {
      playSeq++;
      stopVoiceSource();
      if (global.speechSynthesis) {
        try { global.speechSynthesis.cancel(); } catch (e) {}
      }
    },

    // 日本語音声読み上げ（事前生成 VOICEVOX Nemo 標準アクセント音声を最優先再生）
    // opts: { delay?: number }（秒単位。効果音直後の重なり防止用）
    speak(target, opts) {
      if (!speechOn || !target) return;
      const id = extractKanjiId(target);
      const delaySec = (opts && typeof opts.delay === 'number' && opts.delay > 0) ? opts.delay : 0;

      Sound.stopSpeak();
      const seq = playSeq;

      if (id && typeof global.fetch === 'function') {
        const c = ensureCtx();
        if (c) {
          const pitchLabel = (global.KanjiData && typeof global.KanjiData.formatPitch === 'function')
            ? global.KanjiData.formatPitch(target)
            : (target.r || id);
          lastEngine = 'Nemo(MP3)';
          lastSpoken = id + '(' + pitchLabel + ')';

          const cached = bufCache.get(id);
          if (cached) {
            playVoiceBuffer(c, cached, delaySec);
            return;
          }
          const tStart = performance.now();
          fetchRawAudio(id)
            .then(ab => decodeBuffer(c, id, ab))
            .then(buf => {
              if (seq !== playSeq || !speechOn) return;
              const elapsedSec = (performance.now() - tStart) / 1000;
              const remDelay = Math.max(0, delaySec - elapsedSec);
              playVoiceBuffer(c, buf, remDelay);
            })
            .catch(() => {
              if (seq !== playSeq || !speechOn) return;
              speakFallbackTTS(target);
            });
          return;
        }
      }

      speakFallbackTTS(target);
    }
  };

  global.Sound = Sound;
  if (global.KF_LOADED) global.KF_LOADED.push('sound.js');
})(window);
