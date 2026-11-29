// File: app.js
// カンジフロー：メインアプリロジック
(function () {
  'use strict';

  const { LEVELS, ITEMS, BY_ID, BY_KANJI, getPool, buildChoices } = window.KanjiData;
  const Sound = window.Sound;

  const STORAGE_KEY = 'kanji_flow_v1';
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 類似語チップの描画（収録465語と一致する語は読みを自動付与し、図鑑詳細ではタップ遷移に対応）
  function renderSynonyms(rowEl, listEl, item, opts) {
    if (!rowEl || !listEl) return;
    const syns = (item && Array.isArray(item.syns)) ? item.syns : [];
    if (!syns.length) {
      rowEl.classList.add('hidden');
      listEl.innerHTML = '';
      return;
    }
    const linkable = !!(opts && opts.linkable);
    listEl.innerHTML = syns.map(raw => {
      const s = String(raw || '').trim();
      const base = s.split('（')[0];
      const linked = BY_KANJI && BY_KANJI[base];
      let labelHtml = esc(s);
      if (linked && !s.includes('（') && linked.r && linked.r !== s) {
        labelHtml = esc(s) + '<small>（' + esc(linked.r) + '）</small>';
      }
      if (linkable && linked && linked.id !== item.id) {
        return '<button type="button" class="syn-chip linkable" data-detail-id="' + esc(linked.id) + '">' + labelHtml + ' ↗</button>';
      }
      return '<span class="syn-chip">' + labelHtml + '</span>';
    }).join('');
    rowEl.classList.remove('hidden');
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function levelMeta(cat) {
    return LEVELS.find(l => l.id === cat) || LEVELS[0];
  }

  // ================= 永続化ステート =================
  const DEFAULT_MEMBERS = [
    { name: 'こども1', level: 'g12' },
    { name: 'ママ', level: 'jr' },
    { name: 'パパ', level: 'nan' },
    { name: 'こども2', level: 'g34' }
  ];

  function localDateKey(offsetDays) {
    const d = new Date();
    if (offsetDays) d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }

  function freshDaily(dateStr) {
    return { date: dateStr || localDateKey(0), answered: 0, correct: 0, weakCleared: 0, setsDone: 0, rewarded: [] };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        const dailyRaw = d.daily && typeof d.daily === 'object' ? d.daily : null;
        return {
          level: d.level || 'g12',
          sfx: d.sfx !== false,
          speech: d.speech !== false,
          bestCombo: Number(d.bestCombo) || 0,
          familyBestScore: Number(d.familyBestScore) || 0,
          familyBestCombo: Number(d.familyBestCombo) || 0,
          progress: d.progress && typeof d.progress === 'object' ? d.progress : {},
          relayCount: Number(d.relayCount) || 3,
          relayBurst: Number(d.relayBurst) || 2,
          relayMembers: Array.isArray(d.relayMembers) && d.relayMembers.length >= 2
            ? d.relayMembers
            : DEFAULT_MEMBERS.map(m => Object.assign({}, m)),
          streak: Math.max(0, Number(d.streak) || 0),
          bestStreak: Math.max(0, Number(d.bestStreak) || 0),
          lastStudyDate: typeof d.lastStudyDate === 'string' ? d.lastStudyDate : '',
          daily: dailyRaw
            ? {
                date: String(dailyRaw.date || ''),
                answered: Math.max(0, Number(dailyRaw.answered) || 0),
                correct: Math.max(0, Number(dailyRaw.correct) || 0),
                weakCleared: Math.max(0, Number(dailyRaw.weakCleared) || 0),
                setsDone: Math.max(0, Number(dailyRaw.setsDone) || 0),
                rewarded: Array.isArray(dailyRaw.rewarded) ? dailyRaw.rewarded.slice(0, 10) : []
              }
            : freshDaily()
        };
      }
    } catch (e) {}
    return {
      level: 'g12',
      sfx: true,
      speech: true,
      bestCombo: 0,
      familyBestScore: 0,
      familyBestCombo: 0,
      progress: {},
      relayCount: 3,
      relayBurst: 2,
      relayMembers: DEFAULT_MEMBERS.map(m => Object.assign({}, m)),
      streak: 0,
      bestStreak: 0,
      lastStudyDate: '',
      daily: freshDaily()
    };
  }

  const state = loadState();
  Sound.setSfx(state.sfx);
  Sound.setSpeech(state.speech);

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {}
    if (typeof window.KF_onSavePersist === 'function') {
      try { window.KF_onSavePersist(); } catch (e) {}
    }
  }

  function ensureTodayDaily() {
    const today = localDateKey(0);
    if (!state.daily || state.daily.date !== today) {
      state.daily = freshDaily(today);
    }
    return state.daily;
  }

  function getActiveStreak() {
    const today = localDateKey(0);
    const yest = localDateKey(-1);
    if (state.lastStudyDate === today || state.lastStudyDate === yest) {
      return state.streak || 0;
    }
    return 0;
  }

  function getDailyGoals() {
    const d = ensureTodayDaily();
    const hasWeak = getWeakItems().length > 0 || d.weakCleared > 0;
    return [
      { id: 'ans10', icon: '⚡', label: '今日10問チャレンジ', cur: Math.min(10, d.answered), target: 10 },
      { id: 'ok5', icon: '◎', label: '5問せいかいしよう', cur: Math.min(5, d.correct), target: 5 },
      hasWeak
        ? { id: 'weak1', icon: '🔥', label: '苦手漢字を1問克服', cur: Math.min(1, d.weakCleared), target: 1 }
        : { id: 'set1', icon: '🏁', label: '1セット完走しよう', cur: Math.min(1, d.setsDone), target: 1 }
    ];
  }

  function touchStreakAndDaily(opts) {
    const o = opts || {};
    const today = localDateKey(0);
    const yest = localDateKey(-1);
    const d = ensureTodayDaily();

    if (state.lastStudyDate !== today) {
      if (state.lastStudyDate === yest) {
        state.streak = (state.streak || 0) + 1;
      } else {
        state.streak = 1;
      }
      state.lastStudyDate = today;
      if (state.streak > state.bestStreak) state.bestStreak = state.streak;
    }

    if (o.answered) d.answered++;
    if (o.correct) d.correct++;
    if (o.weakCleared) d.weakCleared++;
    if (o.setDone) d.setsDone++;

    const goals = getDailyGoals();
    let newlyDone = null;
    for (const g of goals) {
      if (g.cur >= g.target && d.rewarded.indexOf(g.id) < 0) {
        d.rewarded.push(g.id);
        newlyDone = g;
      }
    }
    if (newlyDone) {
      showToast('🎯 デイリー目標達成！「' + newlyDone.label + '」');
    }
  }

  // 漢字ごとの習熟度 record: { m: 0..3 (3=極習得), ok: n, ng: n, weak: bool }
  function getRec(id) {
    if (!state.progress[id]) state.progress[id] = { m: 0, ok: 0, ng: 0, weak: false };
    return state.progress[id];
  }

  function recordResult(id, isCorrect) {
    const rec = getRec(id);
    const wasWeak = !!rec.weak;
    if (isCorrect) {
      rec.ok++;
      rec.m = Math.min(3, rec.m + 1);
      if (rec.m >= 2) rec.weak = false;
    } else {
      rec.ng++;
      rec.m = Math.max(0, rec.m - 1);
      rec.weak = true;
    }
    const weakCleared = wasWeak && !rec.weak;
    touchStreakAndDaily({ answered: true, correct: !!isCorrect, weakCleared });
    saveState();
    return rec;
  }

  function countMastered() {
    let n = 0;
    for (const it of ITEMS) {
      const r = state.progress[it.id];
      if (r && r.m >= 2) n++;
    }
    return n;
  }

  function countTotalAnswered() {
    let n = 0;
    for (const k of Object.keys(state.progress)) {
      const r = state.progress[k];
      if (r) n += (Number(r.ok) || 0) + (Number(r.ng) || 0);
    }
    return n;
  }

  function getWeakItems() {
    return ITEMS.filter(it => {
      const r = state.progress[it.id];
      return r && r.weak;
    });
  }

  // ================= トースト =================
  let toastTimer = null;
  function showToast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  // ================= 画面遷移 =================
  let currentScreen = 'home';
  const screenTrail = ['home'];

  function showScreen(name) {
    clearTimers();
    if (Sound && typeof Sound.stopSpeak === 'function') Sound.stopSpeak();
    currentScreen = name;
    if (screenTrail[screenTrail.length - 1] !== name) {
      screenTrail.push(name);
      if (screenTrail.length > 8) screenTrail.shift();
    }
    $$('.screen').forEach(s => s.classList.remove('active'));
    const target = $('#screen-' + name);
    if (target) target.classList.add('active');

    const topbar = $('#topbar');
    const backBtn = $('#btn-home-back');
    const titleEl = $('#topbar-title');

    if (name === 'battle') {
      topbar.classList.add('hidden');
    } else {
      topbar.classList.remove('hidden');
      backBtn.classList.toggle('hidden', name === 'home');
      const titles = {
        home: 'カンジフロー',
        solo: solo.mode === 'mean' ? '📘 意味クイズ' : '⚡ 読み高速暗記',
        'battle-setup': '⚔️ 2人対面バトル',
        'relay-setup': '🤝 家族リレー協力',
        relay: '🤝 家族リレー中',
        zukan: '📖 漢字マスター帳'
      };
      titleEl.textContent = titles[name] || 'カンジフロー';
    }

    if (name === 'home') renderHome();
    window.scrollTo(0, 0);
  }

  function clearTimers() {
    if (solo.autoTimer) { clearTimeout(solo.autoTimer); solo.autoTimer = null; }
    if (battle.nextTimer) { clearTimeout(battle.nextTimer); battle.nextTimer = null; }
    if (battle.p1LockTimer) { clearTimeout(battle.p1LockTimer); battle.p1LockTimer = null; }
    if (battle.p2LockTimer) { clearTimeout(battle.p2LockTimer); battle.p2LockTimer = null; }
    if (battle.handicapTimer) { clearTimeout(battle.handicapTimer); battle.handicapTimer = null; }
    if (relay.autoTimer) { clearTimeout(relay.autoTimer); relay.autoTimer = null; }
  }

  // ================= 共通UIヘルパー =================
  function renderAudioButtons() {
    const sfxBtn = $('#btn-toggle-sfx');
    const spBtn = $('#btn-toggle-speech');
    sfxBtn.textContent = state.sfx ? '🔊' : '🔇';
    sfxBtn.classList.toggle('muted', !state.sfx);
    spBtn.textContent = state.speech ? '🗣️' : '🤫';
    spBtn.classList.toggle('muted', !state.speech);
  }

  function renderRecapList(container, items) {
    container.innerHTML = items.map(entry => {
      const it = entry.item;
      return '<button type="button" class="recap-item' + (entry.missed ? ' missed' : '') + '" data-speak-id="' + it.id + '">' +
        '<span class="recap-k">' + esc(it.k) + '</span>' +
        '<span class="recap-info"><b>' + esc(it.r) + '（' + esc(it.sub) + '）</b><small>' + esc(it.m) + '</small></span>' +
        '<span aria-hidden="true">' + (entry.missed ? '🔁' : '🔊') + '</span>' +
      '</button>';
    }).join('');
  }

  // ================= ホーム画面 =================
  function renderDailyCard() {
    const goals = getDailyGoals();
    const doneCnt = goals.filter(g => g.cur >= g.target).length;
    const activeStreak = getActiveStreak();
    const daysEl = $('#home-streak-days');
    const bestEl = $('#home-streak-best');
    const pillEl = $('#home-daily-done-pill');
    const listEl = $('#home-daily-goals');
    if (daysEl) daysEl.textContent = String(activeStreak);
    if (bestEl) bestEl.textContent = '（最高 ' + Math.max(state.bestStreak || 0, activeStreak) + '日）';
    if (pillEl) {
      pillEl.textContent = doneCnt === goals.length ? '🎉 今日の目標コンプリート！' : ('今日 ' + doneCnt + ' / ' + goals.length + ' 達成');
      pillEl.classList.toggle('all-done', doneCnt === goals.length);
    }
    if (listEl) {
      listEl.innerHTML = goals.map(g => {
        const pct = Math.min(100, Math.round((g.cur / g.target) * 100));
        const done = g.cur >= g.target;
        return '<div class="daily-goal' + (done ? ' done' : '') + '">' +
          '<div class="dg-top">' +
            '<span class="dg-label">' + (done ? '✅' : g.icon) + ' ' + esc(g.label) + '</span>' +
            '<span class="dg-num">' + g.cur + ' / ' + g.target + '</span>' +
          '</div>' +
          '<div class="dg-bar"><i style="width:' + pct + '%"></i></div>' +
        '</div>';
      }).join('');
    }
  }

  function renderHome() {
    const mastered = countMastered();
    const total = ITEMS.length;
    $('#home-master-count').textContent = String(mastered);
    $('#home-total-count').textContent = String(total);
    $('#home-master-bar').style.width = Math.round((mastered / total) * 100) + '%';
    $('#home-best-combo').textContent = '🔥 最高コンボ ' + state.bestCombo;
    $('#home-family-best').textContent = '🤝 家族ベスト ' + state.familyBestScore + '問';
    $('#btn-home-zukan').textContent = '📖 漢字マスター帳をみる（全' + total + '語）';

    renderDailyCard();

    const strip = $('#home-level-strip');
    strip.innerHTML = LEVELS.map(lv => (
      '<button type="button" class="level-pill' + (lv.id === state.level ? ' active' : '') + (lv.id === 'mix' ? ' full-span' : '') + '" data-lv="' + lv.id + '" role="radio" aria-checked="' + (lv.id === state.level) + '">' +
        '<span>' + lv.badge + '</span><span>' + esc(lv.short) + '</span>' +
      '</button>'
    )).join('');

    const curLv = levelMeta(state.level);
    $('#home-level-desc').textContent = curLv.desc;

    const weak = getWeakItems();
    const weakBtn = $('#btn-weak-drill');
    if (weak.length > 0) {
      weakBtn.classList.remove('hidden');
      $('#weak-count').textContent = String(weak.length);
    } else {
      weakBtn.classList.add('hidden');
    }
  }

  // ================= 1人・読み高速暗記 / 意味クイズ（別モード） =================
  const solo = {
    mode: 'read',       // 'read'（読み問題・解答後に意味と例文を表示） | 'mean'（意味4択・別モード）
    style: 'quiz',      // 'quiz' | 'flash'（読みモード専用）
    weakOnly: false,
    queue: [],          // [{ item, qType, isRetry }]
    totalBase: 10,
    doneCount: 0,
    correctFirst: 0,
    combo: 0,
    maxCombo: 0,
    missedIds: new Set(),
    recap: [],          // [{ item, missed }]
    current: null,
    answered: false,
    flipped: false,
    qStartAt: 0,
    flipElapsed: 0,
    totalMs: 0,
    ansCount: 0,
    lastChoices: [],
    autoTimer: null
  };

  function pickSmartDeck(cat, count, customPool) {
    const pool = customPool ? customPool.slice() : getPool(cat);
    // 苦手・未習得を優先しつつランダム性を混ぜて高速定着させる
    const scored = pool.map(it => {
      const r = state.progress[it.id];
      let prio = 1;
      if (r && r.weak) prio = 0;
      else if (!r || r.m === 0) prio = 0.5;
      else if (r.m === 1) prio = 1.2;
      else if (r.m === 2) prio = 2.0;
      else prio = 3.0;
      return { it, key: prio + Math.random() * 1.4 };
    });
    scored.sort((a, b) => a.key - b.key);
    return scored.slice(0, Math.min(count, scored.length)).map(x => x.it);
  }

  function startSolo(opts) {
    const o = opts || {};
    solo.mode = o.mode === 'mean' ? 'mean' : 'read';
    if (o.style === 'flash' && solo.mode === 'read') solo.style = 'flash';
    else if (o.style === 'quiz' || solo.mode === 'mean') solo.style = 'quiz';
    solo.weakOnly = !!o.weakOnly;
    let deck;
    if (Array.isArray(o.exactDeck) && o.exactDeck.length > 0) {
      deck = o.exactDeck.slice();
    } else {
      const customPool = o.customPool || (solo.weakOnly ? getWeakItems() : null);
      if (customPool && customPool.length === 0) {
        showToast('苦手な漢字はありません！');
        return;
      }
      deck = pickSmartDeck(state.level, 10, customPool);
    }
    solo.queue = deck.map(item => ({
      item,
      qType: solo.mode,
      isRetry: false
    }));
    solo.totalBase = deck.length;
    solo.doneCount = 0;
    solo.correctFirst = 0;
    solo.combo = 0;
    solo.maxCombo = 0;
    solo.missedIds = new Set();
    solo.recap = [];
    solo.totalMs = 0;
    solo.ansCount = 0;
    solo.current = null;

    showScreen('solo');
    syncSoloToolbar();
    Sound.start();
    nextSoloCard();
  }

  function syncSoloToolbar() {
    $('#solo-toolbar').classList.toggle('hidden', solo.mode === 'mean');
    $$('#solo-style-seg .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.style === solo.style));
  }

  function updateSoloHud() {
    const retryLeft = solo.queue.filter(q => q.isRetry).length + (solo.current && solo.current.isRetry ? 1 : 0);
    const curNum = (solo.answered && solo.current && !solo.current.isRetry)
      ? solo.doneCount
      : Math.min(solo.doneCount + 1, solo.totalBase);
    $('#solo-progress').textContent = Math.max(1, curNum) + ' / ' + solo.totalBase;
    $('#solo-combo').textContent = '🔥 ' + solo.combo;
    const rc = $('#solo-retry-chip');
    if (retryLeft > 0) {
      rc.classList.remove('hidden');
      rc.textContent = '🔁 復習 ' + retryLeft;
    } else {
      rc.classList.add('hidden');
    }
  }

  function renderMasteryDots(el, rec) {
    const m = rec ? rec.m : 0;
    if (m >= 3) {
      el.innerHTML = '<span class="m-stamp">極 マスター済み</span>';
      return;
    }
    let html = '';
    for (let i = 0; i < 3; i++) {
      html += '<span class="m-dot' + (i < m ? ' on' : '') + '"></span>';
    }
    html += '<span>' + (m === 0 ? 'はじめて' : m === 1 ? 'あと2回で習得' : 'あと1回で極！') + '</span>';
    el.innerHTML = html;
  }

  function nextSoloCard() {
    if (solo.autoTimer) { clearTimeout(solo.autoTimer); solo.autoTimer = null; }
    if (Sound && typeof Sound.stopSpeak === 'function') Sound.stopSpeak();
    if (solo.queue.length === 0) {
      showSoloResult();
      return;
    }
    solo.current = solo.queue.shift();
    solo.answered = false;
    solo.flipped = false;
    solo.flipElapsed = 0;
    solo.qStartAt = performance.now();
    updateSoloHud();

    $('#solo-result-view').classList.add('hidden');
    if (solo.mode === 'read' && solo.style === 'flash') {
      $('#solo-quiz-view').classList.add('hidden');
      $('#solo-flash-view').classList.remove('hidden');
      renderFlashCard();
    } else {
      $('#solo-flash-view').classList.add('hidden');
      $('#solo-quiz-view').classList.remove('hidden');
      renderQuizCard();
    }
  }

  function renderQuizCard() {
    const cur = solo.current;
    const it = cur.item;
    if (Sound && typeof Sound.preload === 'function') Sound.preload(it);
    const lv = levelMeta(it.cat);
    const qType = solo.mode;
    cur.activeQType = qType;

    $('#solo-cat-tag').textContent = (cur.isRetry ? '🔁 リトライ · ' : '') + lv.badge + ' ' + lv.short;
    const pt = $('#solo-prompt-tag');
    pt.textContent = qType === 'mean' ? 'いみは どれ？' : 'よみかたは？';
    pt.classList.toggle('mean-mode', qType === 'mean');

    const kEl = $('#solo-kanji');
    kEl.textContent = it.k;
    kEl.classList.toggle('long-word', it.k.length >= 3);

    renderMasteryDots($('#solo-mastery-dots'), getRec(it.id));

    $('#solo-ribbon').classList.add('hidden');
    $('#btn-solo-next').classList.add('hidden');

    const choices = buildChoices(it, qType, 4);
    solo.lastChoices = choices.map(c => c.text);
    const grid = $('#solo-choices');
    grid.classList.remove('hidden');
    grid.classList.toggle('mean-layout', qType === 'mean');
    grid.innerHTML = choices.map((c, idx) => (
      '<button type="button" class="choice-btn" data-ok="' + (c.correct ? '1' : '0') + '" data-idx="' + idx + '">' +
        esc(c.text) +
      '</button>'
    )).join('');
  }

  function answerSoloQuiz(btn) {
    if (solo.answered || !solo.current) return;
    solo.answered = true;
    const isOk = btn.dataset.ok === '1';
    const cur = solo.current;
    const it = cur.item;
    const elapsed = Math.max(150, performance.now() - solo.qStartAt);
    solo.totalMs += elapsed;
    solo.ansCount++;

    $('#solo-choices').classList.add('hidden');

    const rec = recordResult(it.id, isOk);
    renderMasteryDots($('#solo-mastery-dots'), rec);

    if (isOk) {
      solo.combo++;
      if (solo.combo > solo.maxCombo) solo.maxCombo = solo.combo;
      if (solo.combo > state.bestCombo) {
        state.bestCombo = solo.combo;
        saveState();
      }
      if (!cur.isRetry) {
        solo.doneCount++;
        if (!solo.missedIds.has(it.id)) solo.correctFirst++;
      }
      Sound.correct(solo.combo);
      Sound.speak(it, { delay: 0.13 });
    } else {
      solo.combo = 0;
      solo.missedIds.add(it.id);
      // 2問後に自動リトライ挿入（高速記憶定着）
      const insertAt = Math.min(2, solo.queue.length);
      solo.queue.splice(insertAt, 0, { item: it, qType: cur.activeQType, isRetry: true });
      if (!cur.isRetry) solo.doneCount++;
      Sound.wrong();
      Sound.speak(it, { delay: 0.13 });
    }

    // おさらいリストに重複なく登録
    const existing = solo.recap.find(r => r.item.id === it.id);
    if (existing) {
      if (!isOk) existing.missed = true;
    } else {
      solo.recap.push({ item: it, missed: !isOk });
    }

    // 解答画面に意味と例文をゆっくり見られるよう表示
    const rib = $('#solo-ribbon');
    rib.classList.remove('hidden', 'is-wrong');
    if (!isOk) rib.classList.add('is-wrong');
    $('#solo-judge').textContent = isOk ? '◎ せいかい！' : '✕ おしい！（あとでもう1回！）';
    $('#solo-ans-read').textContent = it.r;
    $('#solo-ans-sub').textContent = it.sub;
    $('#solo-ans-mean').textContent = it.m;
    $('#solo-ans-hint').textContent = it.e;
    renderSynonyms($('#solo-syn-row'), $('#solo-ans-syn'), it);

    updateSoloHud();

    // 「つぎへ」をタップするまで次の問題に進まない
    const nextBtn = $('#btn-solo-next');
    nextBtn.classList.remove('hidden');
    nextBtn.textContent = solo.queue.length === 0 ? '結果を見る ▶' : 'つぎへ ▶';
  }

  // ---- フラッシュめくり（解答後に読み・意味・例文を表示） ----
  function renderFlashCard() {
    const cur = solo.current;
    const it = cur.item;
    if (Sound && typeof Sound.preload === 'function') Sound.preload(it);
    const lv = levelMeta(it.cat);

    const card = $('#flash-card');
    card.classList.remove('flipped', 'swipe-know', 'swipe-again');
    $('#flash-cat-tag').textContent = (cur.isRetry ? '🔁 リトライ · ' : '') + lv.badge + ' ' + lv.short;
    $('#flash-state-tag').textContent = 'タップで答えを見る';

    const kEl = $('#flash-kanji');
    kEl.textContent = it.k;
    kEl.classList.toggle('long-word', it.k.length >= 3);

    $('#flash-front-tip').classList.remove('hidden');
    $('#flash-back').classList.add('hidden');
    $('#btn-flash-reveal').classList.remove('hidden');
    $('#flash-judge-row').classList.add('hidden');

    $('#flash-read').textContent = it.r;
    $('#flash-sub').textContent = it.sub;
    $('#flash-mean').textContent = it.m;
    $('#flash-example').textContent = it.e;
    renderSynonyms($('#flash-syn-row'), $('#flash-syn'), it);
  }

  function flipFlashCard() {
    if (!solo.current || solo.style !== 'flash' || solo.flipped) return;
    solo.flipped = true;
    solo.flipElapsed = Math.max(150, performance.now() - solo.qStartAt);
    const it = solo.current.item;
    $('#flash-card').classList.add('flipped');
    $('#flash-state-tag').textContent = 'おぼえた？';
    $('#flash-front-tip').classList.add('hidden');
    $('#flash-back').classList.remove('hidden');
    $('#btn-flash-reveal').classList.add('hidden');
    $('#flash-judge-row').classList.remove('hidden');
    Sound.flip();
    Sound.speak(it, { delay: 0.06 });
  }

  function judgeFlashCard(known) {
    if (!solo.current || !solo.flipped) return;
    solo.flipped = false;
    const cur = solo.current;
    const it = cur.item;
    const elapsed = solo.flipElapsed || Math.max(150, performance.now() - solo.qStartAt);
    solo.totalMs += elapsed;
    solo.ansCount++;

    recordResult(it.id, known);
    const card = $('#flash-card');
    card.classList.add(known ? 'swipe-know' : 'swipe-again');

    if (known) {
      solo.combo++;
      if (solo.combo > solo.maxCombo) solo.maxCombo = solo.combo;
      if (solo.combo > state.bestCombo) { state.bestCombo = solo.combo; saveState(); }
      if (!cur.isRetry) {
        solo.doneCount++;
        if (!solo.missedIds.has(it.id)) solo.correctFirst++;
      }
      Sound.correct(solo.combo);
    } else {
      solo.combo = 0;
      solo.missedIds.add(it.id);
      const insertAt = Math.min(2, solo.queue.length);
      solo.queue.splice(insertAt, 0, { item: it, qType: cur.qType, isRetry: true });
      if (!cur.isRetry) solo.doneCount++;
      Sound.wrong();
    }

    const existing = solo.recap.find(r => r.item.id === it.id);
    if (existing) {
      if (!known) existing.missed = true;
    } else {
      solo.recap.push({ item: it, missed: !known });
    }

    solo.autoTimer = setTimeout(nextSoloCard, 170);
  }

  function showSoloResult(isPreview) {
    $('#solo-quiz-view').classList.add('hidden');
    $('#solo-flash-view').classList.add('hidden');
    $('#solo-result-view').classList.remove('hidden');

    if (!isPreview) {
      touchStreakAndDaily({ setDone: true });
      saveState();
    }

    const accRate = solo.totalBase > 0 ? solo.correctFirst / solo.totalBase : 1;
    const avgSec = solo.ansCount > 0 ? (solo.totalMs / solo.ansCount / 1000).toFixed(1) : '0.0';
    let seal = '歩', title = 'ナイスチャレンジ！';
    if (accRate >= 1) { seal = '極'; title = 'パーフェクト達成！'; }
    else if (accRate >= 0.8) { seal = '優'; title = 'スピードマスター！'; }
    else if (accRate >= 0.6) { seal = '良'; title = 'ぐんぐん定着中！'; }

    $('#solo-res-seal').textContent = seal;
    $('#solo-res-title').textContent = title;
    $('#solo-res-sub').textContent = '平均 ' + avgSec + '秒/問 でテンポよく学習できました！';
    $('#solo-res-acc').textContent = solo.correctFirst + ' / ' + solo.totalBase;
    $('#solo-res-combo').textContent = String(solo.maxCombo);
    $('#solo-res-time').textContent = avgSec + '秒';

    renderRecapList($('#solo-recap-list'), solo.recap);

    const missedList = solo.recap.filter(r => r.missed).map(r => r.item);
    const weakBtn = $('#btn-solo-weak');
    if (missedList.length > 0) {
      weakBtn.classList.remove('hidden');
      weakBtn.textContent = '🔁 間違えた ' + missedList.length + '問だけすぐ復習';
    } else {
      weakBtn.classList.add('hidden');
    }
    Sound.fanfare();
  }

  // ================= 2人対面・早押しバトル =================
  const battle = {
    level: 'g12',
    target: 7,
    qtype: 'read',    // 'read'（読みバトル） | 'mean'（意味クイズ別モード）
    handicap: 'none', // 'none' | 'p1' | 'p2'
    p1Score: 0,
    p2Score: 0,
    round: 0,
    deck: [],
    current: null,
    roundOver: false,
    p1Locked: false,
    p2Locked: false,
    p1LockTimer: null,
    p2LockTimer: null,
    handicapTimer: null,
    nextTimer: null,
    history: []
  };

  function openBattleSetup() {
    battle.level = state.level;
    const wrap = $('#battle-level-chips');
    wrap.innerHTML = LEVELS.map(lv => (
      '<button type="button" class="chip-opt' + (lv.id === battle.level ? ' active' : '') + '" data-val="' + lv.id + '">' +
        lv.badge + ' ' + esc(lv.short) +
      '</button>'
    )).join('');
    $$('#battle-qtype-chips .chip-opt').forEach(b => b.classList.toggle('active', b.dataset.val === battle.qtype));
    showScreen('battle-setup');
  }

  function startBattle() {
    battle.p1Score = 0;
    battle.p2Score = 0;
    battle.round = 0;
    battle.history = [];
    battle.deck = shuffle(getPool(battle.level));
    $('#battle-result-modal').classList.add('hidden');
    showScreen('battle');
    Sound.start();
    nextBattleRound();
  }

  function updateBattleScoreUI() {
    $('#b-p1-score').textContent = String(battle.p1Score);
    $('#b-p2-score').textContent = String(battle.p2Score);
    $('#bridge-p1').textContent = battle.p1Score + ' 朱';
    $('#bridge-p2').textContent = '藍 ' + battle.p2Score;
    $('#bridge-goal').textContent = battle.target + '点先取';
  }

  function showBattleTeach(item) {
    $('#screen-battle').classList.add('round-over');
    $('#battle-teach-title').textContent = item.k + '（' + item.r + '）';
    $('#battle-teach-sub').textContent = item.sub;
    $('#battle-teach-mean').textContent = item.m;
    $('#battle-teach-example').textContent = item.e;
    renderSynonyms($('#battle-syn-row'), $('#battle-teach-syn'), item);
    const isFinished = battle.p1Score >= battle.target || battle.p2Score >= battle.target;
    $('#btn-battle-next').textContent = isFinished ? '結果を見る ▶' : 'つぎへ ▶';
    $('#battle-teach').classList.remove('hidden');
  }

  function nextBattleRound() {
    if (battle.nextTimer) { clearTimeout(battle.nextTimer); battle.nextTimer = null; }
    if (Sound && typeof Sound.stopSpeak === 'function') Sound.stopSpeak();
    if (battle.p1LockTimer) { clearTimeout(battle.p1LockTimer); battle.p1LockTimer = null; }
    if (battle.p2LockTimer) { clearTimeout(battle.p2LockTimer); battle.p2LockTimer = null; }
    if (battle.handicapTimer) { clearTimeout(battle.handicapTimer); battle.handicapTimer = null; }

    if (battle.p1Score >= battle.target || battle.p2Score >= battle.target) {
      finishBattle();
      return;
    }

    if (battle.deck.length === 0) battle.deck = shuffle(getPool(battle.level));
    const item = battle.deck.pop();
    const qType = battle.qtype === 'mean' ? 'mean' : 'read';
    battle.round++;
    battle.current = { item, qType };
    battle.roundOver = false;
    if (Sound && typeof Sound.preload === 'function') Sound.preload(item);
    battle.p1Locked = false;
    battle.p2Locked = false;

    updateBattleScoreUI();
    $('#screen-battle').classList.remove('round-over');
    $('#battle-teach').classList.add('hidden');

    const promptTxt = qType === 'mean' ? 'いみは どれ？' : 'よみかたは？';
    const choices = buildChoices(item, qType, 4);
    battle.lastChoices = choices.map(c => c.text);

    ['p1', 'p2'].forEach(side => {
      $('#b-' + side + '-prompt').textContent = promptTxt;
      const kEl = $('#b-' + side + '-kanji');
      kEl.textContent = item.k;
      kEl.classList.toggle('long-word', item.k.length >= 3);

      const msgEl = $('#b-' + side + '-msg');
      msgEl.classList.add('hidden');
      msgEl.className = 'battle-flash-msg hidden';

      const grid = $('#b-' + side + '-choices');
      grid.classList.toggle('mean-layout', qType === 'mean');
      grid.innerHTML = choices.map(c => (
        '<button type="button" class="choice-btn" data-side="' + side + '" data-ok="' + (c.correct ? '1' : '0') + '">' +
          esc(c.text) +
        '</button>'
      )).join('');
    });

    // 親子ハンデ適用（指定サイドだけ 0.8秒待ってから解禁）
    if (battle.handicap === 'p1' || battle.handicap === 'p2') {
      const hSide = battle.handicap;
      battle[hSide + 'Locked'] = true;
      $$('#b-' + hSide + '-choices .choice-btn').forEach(b => { b.disabled = true; });
      const msgEl = $('#b-' + hSide + '-msg');
      msgEl.textContent = '⏳ ハンデ待機中…';
      msgEl.className = 'battle-flash-msg handicap';
      battle.handicapTimer = setTimeout(() => {
        if (battle.roundOver) return;
        battle[hSide + 'Locked'] = false;
        $$('#b-' + hSide + '-choices .choice-btn').forEach(b => { b.disabled = false; });
        msgEl.classList.add('hidden');
      }, 800);
    }
  }

  function handleBattleTap(btn) {
    if (battle.roundOver || !battle.current) return;
    const side = btn.dataset.side;
    if (battle[side + 'Locked']) return;

    const isOk = btn.dataset.ok === '1';
    const item = battle.current.item;

    if (isOk) {
      battle.roundOver = true;
      if (battle.p1LockTimer) { clearTimeout(battle.p1LockTimer); battle.p1LockTimer = null; }
      if (battle.p2LockTimer) { clearTimeout(battle.p2LockTimer); battle.p2LockTimer = null; }
      if (battle.handicapTimer) { clearTimeout(battle.handicapTimer); battle.handicapTimer = null; }

      if (side === 'p1') battle.p1Score++; else battle.p2Score++;
      updateBattleScoreUI();
      recordResult(item.id, true);

      const other = side === 'p1' ? 'p2' : 'p1';
      $$('#screen-battle .battle-choices .choice-btn').forEach(b => {
        b.disabled = true;
        if (b.dataset.ok === '1') b.classList.add('correct');
        else b.classList.add('dim');
      });

      const winMsg = $('#b-' + side + '-msg');
      winMsg.textContent = '◎ +1点！ナイス早押し！';
      winMsg.className = 'battle-flash-msg win-pt';

      const loseMsg = $('#b-' + other + '-msg');
      loseMsg.textContent = 'おしい！ ' + item.r;
      loseMsg.className = 'battle-flash-msg';

      showBattleTeach(item);

      battle.history.push({ item, missed: false });
      Sound.stamp();
      Sound.speak(item, { delay: 0.12 });
    } else {
      // おてつき：そのサイドだけ 1.2秒ロック（相手は横取りチャンス！）
      battle[side + 'Locked'] = true;
      btn.classList.add('wrong');
      $$('#b-' + side + '-choices .choice-btn').forEach(b => { b.disabled = true; });

      const msgEl = $('#b-' + side + '-msg');
      msgEl.textContent = '✕ おてつき！';
      msgEl.className = 'battle-flash-msg';
      Sound.wrong();

      // 両者ともおてつきした場合は答えを見せて次へ（デッドロック防止）
      if (battle.p1Locked && battle.p2Locked) {
        battle.roundOver = true;
        if (battle.p1LockTimer) { clearTimeout(battle.p1LockTimer); battle.p1LockTimer = null; }
        if (battle.p2LockTimer) { clearTimeout(battle.p2LockTimer); battle.p2LockTimer = null; }
        if (battle.handicapTimer) { clearTimeout(battle.handicapTimer); battle.handicapTimer = null; }

        $$('#screen-battle .battle-choices .choice-btn').forEach(b => {
          b.disabled = true;
          if (b.dataset.ok === '1') b.classList.add('correct');
          else if (!b.classList.contains('wrong')) b.classList.add('dim');
        });

        recordResult(item.id, false);
        battle.history.push({ item, missed: true });
        showBattleTeach(item);
        Sound.speak(item, { delay: 0.12 });
        return;
      }

      battle[side + 'LockTimer'] = setTimeout(() => {
        if (battle.roundOver) return;
        battle[side + 'Locked'] = false;
        msgEl.classList.add('hidden');
        $$('#b-' + side + '-choices .choice-btn').forEach(b => {
          if (!b.classList.contains('wrong')) b.disabled = false;
        });
      }, 1200);
    }
  }

  function finishBattle() {
    const p1Win = battle.p1Score >= battle.target;
    const seal = $('#battle-win-seal');
    seal.textContent = p1Win ? '朱' : '藍';
    seal.style.borderColor = p1Win ? 'var(--shu)' : 'var(--ai)';
    seal.style.color = p1Win ? 'var(--shu)' : 'var(--ai)';
    seal.style.background = p1Win ? 'var(--shu-bg)' : 'var(--ai-bg)';

    $('#battle-win-title').textContent = p1Win ? '🎉 朱チームの勝利！' : '🎉 藍チームの勝利！';
    $('#battle-win-score').textContent = '朱 ' + battle.p1Score + ' － ' + battle.p2Score + ' 藍';
    renderRecapList($('#battle-recap-list'), battle.history);
    $('#battle-result-modal').classList.remove('hidden');
    Sound.fanfare();
  }

  // ================= 家族リレー協力 =================
  const relay = {
    members: [],
    qtype: 'read',    // 'read'（読みリレー） | 'mean'（意味クイズ別モード）
    burst: 2,
    runnerIdx: 0,
    leftInTurn: 2,
    hearts: 3,
    score: 0,
    combo: 0,
    maxCombo: 0,
    turnNum: 0,
    current: null,
    answered: false,
    usedIds: new Set(),
    history: [],
    autoTimer: null
  };

  function openRelaySetup() {
    $$('#relay-count-chips .chip-opt').forEach(b => b.classList.toggle('active', Number(b.dataset.val) === state.relayCount));
    $$('#relay-qtype-chips .chip-opt').forEach(b => b.classList.toggle('active', b.dataset.val === relay.qtype));
    $$('#relay-burst-chips .chip-opt').forEach(b => b.classList.toggle('active', Number(b.dataset.val) === state.relayBurst));
    renderRelayMemberInputs();
    showScreen('relay-setup');
  }

  function renderRelayMemberInputs() {
    while (state.relayMembers.length < state.relayCount) {
      const idx = state.relayMembers.length;
      state.relayMembers.push(Object.assign({}, DEFAULT_MEMBERS[idx] || { name: 'メンバー' + (idx + 1), level: 'g34' }));
    }
    const list = $('#relay-members-list');
    let html = '';
    for (let i = 0; i < state.relayCount; i++) {
      const m = state.relayMembers[i];
      const opts = LEVELS.map(lv => (
        '<option value="' + lv.id + '"' + (lv.id === m.level ? ' selected' : '') + '>' + lv.badge + ' ' + esc(lv.short) + '</option>'
      )).join('');
      html += '<div class="member-row" data-midx="' + i + '">' +
        '<span class="member-num">' + (i + 1) + '</span>' +
        '<input type="text" class="member-name-input" maxlength="10" value="' + esc(m.name) + '" placeholder="なまえ" />' +
        '<select class="member-level-select" aria-label="レベル">' + opts + '</select>' +
      '</div>';
    }
    list.innerHTML = html;
  }

  function collectRelayMembers() {
    $$('#relay-members-list .member-row').forEach(row => {
      const idx = Number(row.dataset.midx);
      const name = (row.querySelector('.member-name-input').value || '').trim() || ('メンバー' + (idx + 1));
      const level = row.querySelector('.member-level-select').value || 'g12';
      state.relayMembers[idx] = { name, level };
    });
    saveState();
  }

  function startRelay() {
    collectRelayMembers();
    relay.members = state.relayMembers.slice(0, state.relayCount).map(m => ({
      name: m.name,
      level: m.level,
      ok: 0,
      tried: 0
    }));
    relay.burst = state.relayBurst;
    relay.runnerIdx = 0;
    relay.hearts = 3;
    relay.score = 0;
    relay.combo = 0;
    relay.maxCombo = 0;
    relay.turnNum = 0;
    relay.usedIds = new Set();
    relay.history = [];

    showScreen('relay');
    Sound.start();
    showRelayHandoff();
  }

  function updateRelayHud() {
    const h = '❤️'.repeat(relay.hearts) + '🤍'.repeat(Math.max(0, 3 - relay.hearts));
    $('#relay-hearts').textContent = h;
    $('#relay-combo').textContent = '🔥 ' + relay.combo + '連続';
    $('#relay-score').textContent = '⭐ ' + relay.score + '問';
  }

  function showRelayHandoff() {
    if (relay.autoTimer) { clearTimeout(relay.autoTimer); relay.autoTimer = null; }
    if (relay.hearts <= 0) {
      finishRelay();
      return;
    }
    updateRelayHud();
    relay.turnNum++;
    relay.leftInTurn = relay.burst;
    const runner = relay.members[relay.runnerIdx];
    const lv = levelMeta(runner.level);

    $('#relay-handoff').classList.remove('hidden');
    $('#relay-play').classList.add('hidden');
    $('#relay-result').classList.add('hidden');

    $('#relay-turn-num').textContent = '第' + relay.turnNum + '走者';
    $('#relay-next-name').textContent = runner.name + ' のばん！';
    $('#relay-next-meta').textContent = 'レベル：' + lv.badge + ' ' + lv.name + ' ｜ ' + relay.burst + '問チャレンジ';
    const cheers = [
      'スマホをわたしたらスタートを押してね！',
      'チームのみんなで応援しよう！',
      '連続コンボをつなげるチャンス！',
      '落ち着いて読めばだいじょうぶ！'
    ];
    $('#relay-cheer').textContent = cheers[(relay.turnNum - 1) % cheers.length];
  }

  function startRelayTurn() {
    Sound.tap();
    $('#relay-handoff').classList.add('hidden');
    $('#relay-play').classList.remove('hidden');
    nextRelayQuestion();
  }

  function pickRelayItem(cat) {
    const pool = getPool(cat);
    const unused = pool.filter(it => !relay.usedIds.has(it.id));
    const src = unused.length > 0 ? unused : pool;
    const it = src[Math.floor(Math.random() * src.length)];
    relay.usedIds.add(it.id);
    return it;
  }

  function nextRelayQuestion() {
    if (relay.autoTimer) { clearTimeout(relay.autoTimer); relay.autoTimer = null; }
    if (Sound && typeof Sound.stopSpeak === 'function') Sound.stopSpeak();
    if (relay.hearts <= 0) {
      finishRelay();
      return;
    }
    if (relay.leftInTurn <= 0) {
      relay.runnerIdx = (relay.runnerIdx + 1) % relay.members.length;
      showRelayHandoff();
      return;
    }

    const runner = relay.members[relay.runnerIdx];
    const item = pickRelayItem(runner.level);
    const qType = relay.qtype === 'mean' ? 'mean' : 'read';
    relay.current = { item, qType };
    relay.answered = false;
    if (Sound && typeof Sound.preload === 'function') Sound.preload(item);

    updateRelayHud();
    $('#relay-cur-name').textContent = '🏃 ' + runner.name;
    $('#relay-turn-left').textContent = 'このターン のこり ' + relay.leftInTurn + '問';

    const lv = levelMeta(item.cat);
    $('#relay-cat-tag').textContent = lv.badge + ' ' + lv.short;
    const pt = $('#relay-prompt-tag');
    pt.textContent = qType === 'mean' ? 'いみは どれ？' : 'よみかたは？';
    pt.classList.toggle('mean-mode', qType === 'mean');

    const kEl = $('#relay-kanji');
    kEl.textContent = item.k;
    kEl.classList.toggle('long-word', item.k.length >= 3);

    $('#relay-ribbon').classList.add('hidden');
    $('#btn-relay-next').classList.add('hidden');

    const choices = buildChoices(item, qType, 4);
    relay.lastChoices = choices.map(c => c.text);
    const grid = $('#relay-choices');
    grid.classList.remove('hidden');
    grid.classList.toggle('mean-layout', qType === 'mean');
    grid.innerHTML = choices.map(c => (
      '<button type="button" class="choice-btn" data-ok="' + (c.correct ? '1' : '0') + '">' +
        esc(c.text) +
      '</button>'
    )).join('');
  }

  function answerRelay(btn) {
    if (relay.answered || !relay.current) return;
    relay.answered = true;
    const isOk = btn.dataset.ok === '1';
    const item = relay.current.item;
    const runner = relay.members[relay.runnerIdx];
    runner.tried++;
    relay.leftInTurn--;

    $('#relay-choices').classList.add('hidden');

    recordResult(item.id, isOk);

    if (isOk) {
      runner.ok++;
      relay.score++;
      relay.combo++;
      if (relay.combo > relay.maxCombo) relay.maxCombo = relay.combo;
      Sound.correct(relay.combo);
      Sound.speak(item, { delay: 0.13 });
    } else {
      relay.combo = 0;
      relay.hearts = Math.max(0, relay.hearts - 1);
      Sound.wrong();
      Sound.speak(item, { delay: 0.13 });
    }

    relay.history.push({ item, missed: !isOk });
    updateRelayHud();

    const rib = $('#relay-ribbon');
    rib.classList.remove('hidden', 'is-wrong');
    if (!isOk) rib.classList.add('is-wrong');
    $('#relay-judge').textContent = isOk ? '◎ ナイス！バトンをつないだ！' : '✕ おしい！（ハート -1）';
    $('#relay-ans-read').textContent = item.r;
    $('#relay-ans-sub').textContent = item.sub;
    $('#relay-ans-mean').textContent = item.m;
    $('#relay-ans-hint').textContent = item.e;
    renderSynonyms($('#relay-syn-row'), $('#relay-ans-syn'), item);

    const nextBtn = $('#btn-relay-next');
    nextBtn.classList.remove('hidden');
    if (relay.hearts <= 0) {
      nextBtn.textContent = '結果を見る ▶';
    } else if (relay.leftInTurn <= 0) {
      const nextRunner = relay.members[(relay.runnerIdx + 1) % relay.members.length];
      nextBtn.textContent = 'つぎの走者（' + nextRunner.name + '）へバトンタッチ ▶';
    } else {
      nextBtn.textContent = 'つぎへ ▶';
    }
  }

  function finishRelay() {
    $('#relay-handoff').classList.add('hidden');
    $('#relay-play').classList.add('hidden');
    $('#relay-result').classList.remove('hidden');

    let isNewBest = false;
    if (relay.score > state.familyBestScore) {
      state.familyBestScore = relay.score;
      isNewBest = true;
    }
    if (relay.maxCombo > state.familyBestCombo) {
      state.familyBestCombo = relay.maxCombo;
    }
    touchStreakAndDaily({ setDone: true });
    saveState();

    let seal = '絆', title = 'なかよし漢字ファミリー！';
    if (relay.score >= 20) { seal = '神'; title = '伝説の漢字ファミリー！'; }
    else if (relay.score >= 12) { seal = '極'; title = '漢字マスター一家！'; }
    else if (relay.score >= 6) { seal = '和'; title = 'ナイスチームワーク！'; }

    $('#relay-res-seal').textContent = seal;
    $('#relay-res-title').textContent = title;
    $('#relay-res-sub').textContent = isNewBest ? '🎊 家族ベスト記録を更新しました！' : 'みんなで力を合わせてよくがんばりました！';
    $('#relay-res-score').textContent = relay.score + '問';
    $('#relay-res-combo').textContent = relay.maxCombo + '連続';
    $('#relay-res-best').textContent = state.familyBestScore + '問';

    $('#relay-contrib-list').innerHTML = relay.members.map(m => {
      const lv = levelMeta(m.level);
      return '<div class="contrib-row">' +
        '<span>' + esc(m.name) + ' <small>(' + lv.badge + lv.short + ')</small></span>' +
        '<strong>' + m.ok + ' / ' + m.tried + ' 正解</strong>' +
      '</div>';
    }).join('');

    renderRecapList($('#relay-recap-list'), relay.history);
    Sound.fanfare();
  }

  // ================= 漢字マスター帳（図鑑） =================
  const zukan = {
    level: 'all',
    status: 'all',
    query: '',
    activeItem: null
  };

  function openZukan() {
    showScreen('zukan');
    const strip = $('#zukan-level-strip');
    const cats = [{ id: 'all', badge: '📚', short: 'すべて' }].concat(LEVELS.filter(l => l.id !== 'mix'));
    strip.innerHTML = cats.map(lv => (
      '<button type="button" class="level-pill' + (lv.id === zukan.level ? ' active' : '') + '" data-zlv="' + lv.id + '">' +
        lv.badge + ' ' + esc(lv.short) +
      '</button>'
    )).join('');
    renderZukan();
  }

  function renderZukan() {
    $('#zukan-count').textContent = countMastered() + ' / ' + ITEMS.length + ' 習得';
    const q = zukan.query.trim().toLowerCase();
    const filtered = ITEMS.filter(it => {
      if (zukan.level !== 'all' && it.cat !== zukan.level) return false;
      const r = state.progress[it.id];
      if (zukan.status === 'master' && !(r && r.m >= 2)) return false;
      if (zukan.status === 'weak' && !(r && r.weak)) return false;
      if (zukan.status === 'new' && r && (r.ok > 0 || r.ng > 0)) return false;
      if (q) {
        const hay = (it.k + ' ' + it.r + ' ' + it.m + ' ' + it.sub + ' ' + (it.syns || []).join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    const grid = $('#zukan-grid');
    if (filtered.length === 0) {
      grid.innerHTML = '<div class="zukan-empty">条件にあう漢字がみつかりませんでした</div>';
      return;
    }

    grid.innerHTML = filtered.map(it => {
      const r = state.progress[it.id];
      let cls = '', mark = '';
      if (r && r.m >= 3) { cls = ' master'; mark = '極'; }
      else if (r && r.m >= 2) { cls = ' master'; mark = '⭕'; }
      else if (r && r.weak) { cls = ' weak'; mark = '🔥'; }
      return '<button type="button" class="zukan-tile' + cls + '" data-kid="' + it.id + '">' +
        (mark ? '<span class="zt-mark">' + mark + '</span>' : '') +
        '<span class="zt-k">' + esc(it.k) + '</span>' +
        '<span class="zt-r">' + esc(it.r) + '</span>' +
      '</button>';
    }).join('');
  }

  function openKanjiDetail(id) {
    const it = BY_ID[id];
    if (!it) return;
    zukan.activeItem = it;
    const lv = levelMeta(it.cat);
    const r = getRec(it.id);

    $('#detail-cat').textContent = lv.badge + ' ' + lv.name;
    $('#detail-kanji').textContent = it.k;
    $('#detail-read').textContent = it.r;
    $('#detail-sub').textContent = it.sub;
    $('#detail-mean').textContent = it.m;
    $('#detail-hint').textContent = it.e;
    renderSynonyms($('#detail-syn-row'), $('#detail-syn'), it, { linkable: true });
    $('#detail-stats').textContent = 'せいかい ' + r.ok + '回 ／ まちがい ' + r.ng + '回' + (r.m >= 3 ? ' ｜ 極マスター！' : '');
    $('#kanji-detail-modal').classList.remove('hidden');
    Sound.tap();
    Sound.speak(it);
  }

  // ================= イベント配線 =================
  $('#btn-home-back').addEventListener('click', () => { Sound.tap(); showScreen('home'); });
  $('#brand-btn').addEventListener('click', () => { Sound.tap(); showScreen('home'); });

  $('#btn-toggle-sfx').addEventListener('click', () => {
    state.sfx = !state.sfx;
    Sound.setSfx(state.sfx);
    saveState();
    renderAudioButtons();
    if (state.sfx) Sound.tap();
    showToast(state.sfx ? '効果音 ON' : '効果音 OFF');
  });

  $('#btn-toggle-speech').addEventListener('click', () => {
    state.speech = !state.speech;
    Sound.setSpeech(state.speech);
    saveState();
    renderAudioButtons();
    Sound.tap();
    showToast(state.speech ? '音声読み上げ ON' : '音声読み上げ OFF');
  });

  $('#btn-open-zukan').addEventListener('click', () => { Sound.tap(); openZukan(); });
  $('#btn-home-zukan').addEventListener('click', () => { Sound.tap(); openZukan(); });

  // ホーム：レベル選択
  $('#home-level-strip').addEventListener('click', e => {
    const btn = e.target.closest('.level-pill');
    if (!btn) return;
    state.level = btn.dataset.lv;
    saveState();
    Sound.tap();
    renderHome();
  });

  // ホーム：モード起動
  $('#btn-mode-solo').addEventListener('click', () => startSolo({ mode: 'read', weakOnly: false }));
  $('#btn-mode-meaning').addEventListener('click', () => startSolo({ mode: 'mean', weakOnly: false }));
  $('#btn-weak-drill').addEventListener('click', () => startSolo({ mode: 'read', weakOnly: true }));
  $('#btn-mode-battle').addEventListener('click', () => { Sound.tap(); openBattleSetup(); });
  $('#btn-mode-relay').addEventListener('click', () => { Sound.tap(); openRelaySetup(); });

  // 1人・読み高速暗記 / 意味クイズ
  $('#solo-style-seg').addEventListener('click', e => {
    const btn = e.target.closest('.seg-btn');
    if (!btn || btn.dataset.style === solo.style || solo.mode === 'mean') return;
    solo.style = btn.dataset.style;
    Sound.tap();
    syncSoloToolbar();
    if (solo.current) {
      solo.answered = false;
      solo.flipped = false;
      solo.qStartAt = performance.now();
      if (solo.style === 'flash') {
        $('#solo-quiz-view').classList.add('hidden');
        $('#solo-flash-view').classList.remove('hidden');
        renderFlashCard();
      } else {
        $('#solo-flash-view').classList.add('hidden');
        $('#solo-quiz-view').classList.remove('hidden');
        renderQuizCard();
      }
    }
  });

  $('#solo-choices').addEventListener('click', e => {
    const btn = e.target.closest('.choice-btn');
    if (btn && !btn.disabled) answerSoloQuiz(btn);
  });

  $('#btn-solo-next').addEventListener('click', () => { Sound.tap(); nextSoloCard(); });

  $('#btn-solo-speak').addEventListener('click', e => {
    e.stopPropagation();
    if (solo.current) Sound.speak(solo.current.item);
  });

  $('#btn-flash-speak').addEventListener('click', e => {
    e.stopPropagation();
    if (solo.current) Sound.speak(solo.current.item);
  });

  $('#flash-card').addEventListener('click', e => {
    if (e.target.closest('.speak-mini')) return;
    flipFlashCard();
  });
  $('#btn-flash-reveal').addEventListener('click', flipFlashCard);
  $('#btn-flash-again').addEventListener('click', () => judgeFlashCard(false));
  $('#btn-flash-know').addEventListener('click', () => judgeFlashCard(true));

  // フラッシュカードのスワイプ操作
  let touchStartX = 0;
  $('#flash-card').addEventListener('touchstart', e => {
    touchStartX = e.changedTouches[0].clientX;
  }, { passive: true });
  $('#flash-card').addEventListener('touchend', e => {
    if (!solo.flipped) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    if (dx > 55) judgeFlashCard(true);
    else if (dx < -55) judgeFlashCard(false);
  }, { passive: true });

  $('#btn-solo-again').addEventListener('click', () => startSolo({ mode: solo.mode, weakOnly: solo.weakOnly }));
  $('#btn-solo-weak').addEventListener('click', () => {
    const missed = solo.recap.filter(r => r.missed).map(r => r.item);
    startSolo({ mode: solo.mode, customPool: missed });
  });
  $('#btn-solo-home').addEventListener('click', () => { Sound.tap(); showScreen('home'); });

  // 2人バトル設定＆本番
  $('#battle-level-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip-opt');
    if (!btn) return;
    battle.level = btn.dataset.val;
    $$('#battle-level-chips .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
  });
  $('#battle-target-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip-opt');
    if (!btn) return;
    battle.target = Number(btn.dataset.val);
    $$('#battle-target-chips .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
  });
  $('#battle-qtype-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip-opt');
    if (!btn) return;
    battle.qtype = btn.dataset.val;
    $$('#battle-qtype-chips .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
  });
  $('#battle-handicap-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip-opt');
    if (!btn) return;
    battle.handicap = btn.dataset.val;
    $$('#battle-handicap-chips .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
  });

  $('#btn-battle-start').addEventListener('click', startBattle);
  $('#btn-battle-exit').addEventListener('click', () => { Sound.tap(); showScreen('home'); });
  $('#btn-battle-speak').addEventListener('click', () => {
    if (battle.current) Sound.speak(battle.current.item);
  });
  $('#btn-battle-next').addEventListener('click', () => { Sound.tap(); nextBattleRound(); });
  $('#b-p1-choices').addEventListener('click', e => {
    const btn = e.target.closest('.choice-btn');
    if (btn && !btn.disabled) handleBattleTap(btn);
  });
  $('#b-p2-choices').addEventListener('click', e => {
    const btn = e.target.closest('.choice-btn');
    if (btn && !btn.disabled) handleBattleTap(btn);
  });
  $('#btn-battle-rematch').addEventListener('click', startBattle);
  $('#btn-battle-home').addEventListener('click', () => {
    $('#battle-result-modal').classList.add('hidden');
    Sound.tap();
    showScreen('home');
  });

  // 家族リレー設定＆本番
  $('#relay-count-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip-opt');
    if (!btn) return;
    collectRelayMembers();
    state.relayCount = Number(btn.dataset.val);
    saveState();
    $$('#relay-count-chips .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
    renderRelayMemberInputs();
    Sound.tap();
  });
  $('#relay-qtype-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip-opt');
    if (!btn) return;
    relay.qtype = btn.dataset.val;
    $$('#relay-qtype-chips .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
  });
  $('#relay-burst-chips').addEventListener('click', e => {
    const btn = e.target.closest('.chip-opt');
    if (!btn) return;
    state.relayBurst = Number(btn.dataset.val);
    saveState();
    $$('#relay-burst-chips .chip-opt').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
  });
  $('#btn-relay-start').addEventListener('click', startRelay);
  $('#btn-relay-go').addEventListener('click', startRelayTurn);
  $('#relay-choices').addEventListener('click', e => {
    const btn = e.target.closest('.choice-btn');
    if (btn && !btn.disabled) answerRelay(btn);
  });
  $('#btn-relay-next').addEventListener('click', () => { Sound.tap(); nextRelayQuestion(); });
  $('#btn-relay-speak').addEventListener('click', () => {
    if (relay.current) Sound.speak(relay.current.item);
  });
  $('#btn-relay-again').addEventListener('click', startRelay);
  $('#btn-relay-home').addEventListener('click', () => { Sound.tap(); showScreen('home'); });

  // 図鑑＆詳細モーダル
  $('#zukan-search').addEventListener('input', e => {
    zukan.query = e.target.value || '';
    renderZukan();
  });
  $('#zukan-level-strip').addEventListener('click', e => {
    const btn = e.target.closest('.level-pill');
    if (!btn) return;
    zukan.level = btn.dataset.zlv;
    $$('#zukan-level-strip .level-pill').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
    renderZukan();
  });
  $('#zukan-status-pills').addEventListener('click', e => {
    const btn = e.target.closest('.pill-btn');
    if (!btn) return;
    zukan.status = btn.dataset.st;
    $$('#zukan-status-pills .pill-btn').forEach(b => b.classList.toggle('active', b === btn));
    Sound.tap();
    renderZukan();
  });
  $('#zukan-grid').addEventListener('click', e => {
    const tile = e.target.closest('.zukan-tile');
    if (tile) openKanjiDetail(tile.dataset.kid);
  });
  $('#btn-detail-close').addEventListener('click', () => {
    Sound.tap();
    $('#kanji-detail-modal').classList.add('hidden');
  });
  $('#kanji-detail-modal').addEventListener('click', e => {
    if (e.target === $('#kanji-detail-modal')) $('#kanji-detail-modal').classList.add('hidden');
  });
  $('#btn-detail-speak').addEventListener('click', () => {
    if (zukan.activeItem) Sound.speak(zukan.activeItem);
  });
  $('#detail-syn').addEventListener('click', e => {
    const btn = e.target.closest('[data-detail-id]');
    if (btn) openKanjiDetail(btn.dataset.detailId);
  });

  // おさらいリスト共通タップ読み上げ
  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-speak-id]');
    if (!btn) return;
    const it = BY_ID[btn.dataset.speakId];
    if (it) Sound.speak(it);
  });

  // キーボードショートカット（PC・iPadキーボードでさらに高速暗記！）
  document.addEventListener('keydown', e => {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (currentScreen !== 'solo') return;
    if (!$('#solo-result-view').classList.contains('hidden')) return;
    if (solo.style === 'quiz') {
      if (!solo.answered && ['1', '2', '3', '4'].includes(e.key)) {
        const b = $('#solo-choices .choice-btn[data-idx="' + (Number(e.key) - 1) + '"]');
        if (b && !b.disabled) answerSoloQuiz(b);
      } else if (solo.answered && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        nextSoloCard();
      }
    } else if (solo.style === 'flash') {
      if (!solo.flipped && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        flipFlashCard();
      } else if (solo.flipped && (e.key === 'ArrowRight' || e.key === 'Enter')) {
        e.preventDefault();
        judgeFlashCard(true);
      } else if (solo.flipped && (e.key === 'ArrowLeft' || e.key === 'Backspace')) {
        e.preventDefault();
        judgeFlashCard(false);
      }
    }
  });

  // ================= 外部インフラ・開発バー連携ブリッジ =================
  const SCREEN_LABELS = {
    home: '🏠 ホーム画面',
    solo: '⚡ 1人学習画面',
    'battle-setup': '⚔️ バトル設定',
    battle: '⚔️ 2人対面バトル中',
    'relay-setup': '🤝 家族リレー設定',
    relay: '🤝 家族リレー中',
    zukan: '📖 漢字マスター帳'
  };

  function getDiagnosticSnapshot() {
    const lv = levelMeta(state.level);
    let screenLabel = SCREEN_LABELS[currentScreen] || currentScreen;
    let question = '';
    let stage = 'レベル:' + lv.id + '(' + lv.short + ')';
    let currentKanjiItem = null;

    const detailOpen = !$('#kanji-detail-modal').classList.contains('hidden');
    if (detailOpen && zukan.activeItem) {
      const it = zukan.activeItem;
      currentKanjiItem = it;
      screenLabel = '📖 漢字詳細モーダル';
      question = it.id + ' 「' + it.k + '」(' + it.r + ') / Lv:' + it.cat;
    } else if (currentScreen === 'solo') {
      const inResult = !$('#solo-result-view').classList.contains('hidden');
      screenLabel = inResult
        ? '🏆 1人リザルト画面'
        : (solo.mode === 'mean' ? '📘 1人・意味クイズ' : (solo.style === 'flash' ? '🃏 1人・フラッシュめくり' : '⚡ 1人・読み4択'));
      stage = 'mode:' + solo.mode + '/' + solo.style + ' lv:' + state.level +
        (solo.weakOnly ? '(苦手特訓)' : '') + ' ' + solo.doneCount + '/' + solo.totalBase + ' combo:' + solo.combo;
      if (!inResult && solo.current && solo.current.item) {
        const it = solo.current.item;
        currentKanjiItem = it;
        const ch = solo.style === 'quiz' && Array.isArray(solo.lastChoices) && solo.lastChoices.length
          ? ' 選択肢:[' + solo.lastChoices.join(' / ') + ']'
          : '';
        const st = solo.style === 'flash' ? (solo.flipped ? '表裏:裏' : '表裏:表') : (solo.answered ? '解答済' : '回答待ち');
        question = it.id + ' 「' + it.k + '」(' + it.r + ') Lv:' + it.cat + ' ' + st + ch;
      }
    } else if (currentScreen === 'battle') {
      stage = 'mode:' + battle.qtype + ' lv:' + battle.level + ' 朱' + battle.p1Score + '-藍' + battle.p2Score + ' (目標' + battle.target + ')';
      if (battle.current && battle.current.item) {
        const it = battle.current.item;
        currentKanjiItem = it;
        const ch = Array.isArray(battle.lastChoices) && battle.lastChoices.length
          ? ' 選択肢:[' + battle.lastChoices.join(' / ') + ']'
          : '';
        question = it.id + ' 「' + it.k + '」(' + it.r + ') Lv:' + it.cat + (battle.roundOver ? ' 決着済' : ' 対戦中') + ch;
      }
    } else if (currentScreen === 'relay') {
      const runner = relay.members[relay.runnerIdx];
      stage = 'mode:' + relay.qtype + ' score:' + relay.score + ' hearts:' + relay.hearts +
        (runner ? (' 走者:' + runner.level) : '');
      if (relay.current && relay.current.item && !$('#relay-play').classList.contains('hidden')) {
        const it = relay.current.item;
        currentKanjiItem = it;
        const ch = Array.isArray(relay.lastChoices) && relay.lastChoices.length
          ? ' 選択肢:[' + relay.lastChoices.join(' / ') + ']'
          : '';
        question = it.id + ' 「' + it.k + '」(' + it.r + ') Lv:' + it.cat + (relay.answered ? ' 解答済' : ' 回答待ち') + ch;
      }
    } else if (currentScreen === 'zukan') {
      stage = 'filter:' + zukan.level + '/' + zukan.status + (zukan.query ? (' q:' + zukan.query.slice(0, 12)) : '');
    }

    return {
      screen: currentScreen,
      screenLabel,
      level: state.level,
      levelLabel: lv.badge + ' ' + lv.short,
      question,
      currentKanjiItem,
      stage,
      trail: screenTrail.join(' → '),
      audio: 'SE:' + (state.sfx ? 'ON' : 'OFF') + ' / 読み上げ:' + (state.speech ? 'ON' : 'OFF') +
        ' / AudioCtx:' + (typeof Sound.getCtxState === 'function' ? Sound.getCtxState() : 'unknown') +
        (typeof Sound.getSpeechInfo === 'function' ? (' / ' + Sound.getSpeechInfo()) : '')
    };
  }

  function devJumpToKanji(query, mode) {
    const q = String(query || '').trim();
    if (!q) return null;
    let target = BY_ID[q.toLowerCase()];
    if (!target && /^\d+$/.test(q)) {
      target = BY_ID['k' + String(Number(q)).padStart(3, '0')];
    }
    if (!target) {
      target = ITEMS.find(it => it.k === q) || ITEMS.find(it => it.k.includes(q) || it.r === q);
    }
    if (!target) {
      showToast('該当する漢字が見つかりません: ' + q);
      return null;
    }
    const idx = ITEMS.indexOf(target);
    const deck = [];
    for (let i = 0; i < 10 && i < ITEMS.length; i++) {
      deck.push(ITEMS[(idx + i) % ITEMS.length]);
    }
    startSolo({ mode: mode === 'mean' ? 'mean' : 'read', style: 'quiz', exactDeck: deck });
    showToast('🛠️ ' + target.id + '「' + target.k + '」へジャンプしました');
    return target;
  }

  function devPreviewResult() {
    const sample = ITEMS.slice(0, 10).map((it, i) => ({ item: it, missed: i === 2 || i === 7 }));
    solo.mode = 'read';
    solo.style = 'quiz';
    solo.totalBase = sample.length;
    solo.doneCount = sample.length;
    solo.correctFirst = 8;
    solo.maxCombo = 5;
    solo.totalMs = 14200;
    solo.ansCount = 10;
    solo.recap = sample;
    solo.queue = [];
    solo.current = null;
    showScreen('solo');
    syncSoloToolbar();
    updateSoloHud();
    showSoloResult(true);
    showToast('🛠️ リザルト画面をプレビュー中');
  }

  window.KF_APP = {
    STORAGE_KEY,
    getState: () => state,
    saveState,
    getSummary: () => ({
      mastered: countMastered(),
      total: ITEMS.length,
      answered: countTotalAnswered(),
      bestCombo: state.bestCombo,
      familyBestScore: state.familyBestScore,
      streak: getActiveStreak(),
      bestStreak: Math.max(state.bestStreak || 0, getActiveStreak()),
      weakCount: getWeakItems().length,
      level: state.level
    }),
    getDiagnosticSnapshot,
    showToast,
    showScreen,
    renderHome,
    renderAudioButtons,
    openKanjiDetail,
    devJumpToKanji,
    devPreviewResult,
    setAudio(sfx, speech) {
      state.sfx = !!sfx;
      state.speech = !!speech;
      Sound.setSfx(state.sfx);
      Sound.setSpeech(state.speech);
      saveState();
      renderAudioButtons();
    },
    resetProgress() {
      state.progress = {};
      state.bestCombo = 0;
      state.familyBestScore = 0;
      state.familyBestCombo = 0;
      state.streak = 0;
      state.bestStreak = 0;
      state.lastStudyDate = '';
      state.daily = freshDaily();
      saveState();
      renderHome();
      showToast('学習記録をリセットしました');
    }
  };

  // 初期化
  renderAudioButtons();
  renderHome();
  if (window.KF_LOADED) window.KF_LOADED.push('app.js');
})();
