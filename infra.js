// File: infra.js
// カンジフロー：クラウド自動ログイン・3重バックアップ・引継ぎ・PWAガイド・更新検知・1タップ報告＆返信・開発デバッグバー
(function () {
  'use strict';

  const APP_ID = 'kanji-flow';
  const WORKER_BASE = (window.KF_WORKER_BASE || 'https://antflow.hiroshi-artcast.workers.dev').replace(/\/$/, '');
  const SAVE_KEY = (window.KF_APP && window.KF_APP.STORAGE_KEY) || 'kanji_flow_v1';
  const SEEN_VER_KEY = 'kanji-flow-seen-ver';
  const CLOUD_ACC_KEY = 'kanji-flow-cloud-acc-v1';
  const CLOUD_SYNC_META_KEY = 'kanji-flow-cloud-sync-meta-v1';
  const FB_TOKENS_KEY = 'kanji-flow-fb-tokens-v1';
  const FB_SENT_KEY = 'kanji-flow-fb-sent-v1';
  const FB_NICK_KEY = 'kanji-flow-fb-nick-v1';
  const FB_READ_KEY = 'kanji-flow-fb-replies-read-v1';
  const DEV_MODE_KEY = 'kanji-flow-dev-v1';
  const IDB_NAME = 'kanji-flow-vault-v1';
  const IDB_STORE = 'kv';

  const TRANSFER_KEYS = [
    SAVE_KEY,
    FB_TOKENS_KEY,
    FB_SENT_KEY,
    FB_NICK_KEY,
    FB_READ_KEY,
    SEEN_VER_KEY
  ];
  const ALLOW_SET = new Set(TRANSFER_KEYS);

  const $ = s => document.querySelector(s);
  const Sound = window.Sound;
  const App = window.KF_APP;
  const KD = window.KanjiData;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg) {
    if (App && typeof App.showToast === 'function') App.showToast(msg);
  }

  function tap() {
    if (Sound && typeof Sound.tap === 'function') Sound.tap();
  }

  function openModal(id) {
    const el = $('#' + id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = $('#' + id);
    if (el) el.classList.add('hidden');
  }

  function wireBackdropClose(id) {
    const el = $('#' + id);
    if (!el) return;
    el.addEventListener('click', e => {
      if (e.target === el) {
        tap();
        closeModal(id);
      }
    });
  }

  // ドットバッジ（更新あり or 未読返信あり）の一元管理
  const dotFlags = { update: false, reply: false };
  function syncBadges() {
    const setDot = $('#settings-dot');
    if (setDot) setDot.classList.toggle('on', dotFlags.update || dotFlags.reply);
    const fbDot = $('#qfb-dot');
    if (fbDot) fbDot.classList.toggle('on', dotFlags.reply);
    const setUpdBtn = $('#btn-set-update');
    if (setUpdBtn && !updState.busy) {
      setUpdBtn.textContent = dotFlags.update
        ? '🔴 NEW! アプリを最新に更新（新機能あり）'
        : '🔄 アプリの更新を確認・再読み込み';
    }
    const setFbBtn = $('#btn-set-feedback');
    if (setFbBtn) {
      setFbBtn.textContent = dotFlags.reply
        ? '📬 要望・不具合ポスト（開発者から返信あり！）'
        : '💬 要望・不具合を送る／返信を見る';
    }
  }

  // =========================================================================
  // 1. アプリ内アップデート検知＆更新履歴（version.json 連動）
  // =========================================================================
  const updState = {
    checked: false,
    hasUpdate: false,
    justUpdated: false,
    openHist: false,
    showAllHist: false,
    busy: false,
    lastCheck: 0,
    data: null
  };

  async function execAppUpdateNow() {
    if (updState.busy) return;
    updState.busy = true;
    const bt = $('#btn-upd-now');
    const bs = $('#btn-set-update');
    if (bt) { bt.disabled = true; bt.textContent = '🔄 更新中…'; }
    if (bs) { bs.disabled = true; bs.textContent = '🔄 更新中…'; }
    toast('🔄 最新版を取得しています…');
    const files = [
      location.pathname,
      'index.html',
      'version.json',
      'style.css',
      'boot.js',
      'boot_check.js',
      ...(window.KF_FILES || [])
    ];
    await Promise.all(files.map(f => fetch(f, { cache: 'reload' }).catch(() => {})));
    const u = new URL(location.href);
    u.searchParams.set('u', String(Date.now()));
    location.replace(u.toString());
  }

  function renderUpdateBox() {
    const box = $('#home-update-box');
    dotFlags.update = updState.hasUpdate;
    syncBadges();
    if (!box) return;

    const d = updState.data;
    const curVer = window.KF_APP_VER || '';
    const shortDate = d && d.date ? String(d.date).replace(/^\d{4}\//, '') : '';
    const verLabel = [shortDate, d && d.time ? d.time : ''].filter(Boolean).join(' ');
    box.classList.toggle('has-new', updState.hasUpdate);

    let html = '<div class="upd-top"><div class="upd-left">';
    if (updState.hasUpdate) {
      html += '<span class="upd-badge new">🔴 NEW! 更新あり</span>';
      if (verLabel) html += '<span class="upd-date">' + esc(verLabel) + '</span>';
      html += '</div><button type="button" class="upd-now-btn" id="btn-upd-now">🔄 今すぐ更新！</button></div>';
    } else if (updState.checked && d) {
      html += '<span class="upd-badge">✨ 最新版' + (verLabel ? ' ' + esc(verLabel) : '') + '</span>';
      html += '</div><div class="upd-btns">' +
        '<button type="button" class="upd-mini-btn" data-upd="recheck">🔄 確認</button>' +
        '<button type="button" class="upd-mini-btn" data-upd="hist">📜 履歴 ' + (updState.openHist ? '▲' : '▼') + '</button>' +
        '</div></div>';
    } else {
      html += '<span class="upd-badge">✨ v' + esc(curVer || '-') + '</span></div>' +
        '<div class="upd-btns"><button type="button" class="upd-mini-btn" data-upd="recheck">🔄 更新確認</button></div></div>';
    }

    if (updState.hasUpdate && d) {
      const notes = Array.isArray(d.notes) ? d.notes : [];
      html += '<div class="upd-notes">';
      if (d.headline) html += '<div class="upd-hl">' + esc(d.headline) + '</div>';
      if (notes.length) html += '<ul class="upd-ul">' + notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>';
      html += '<div class="upd-sub">※「今すぐ更新！」で最新版になります（学習記録は消えません）</div></div>';
    } else if (d && (updState.justUpdated || updState.openHist)) {
      html += '<div class="upd-notes">';
      if (updState.justUpdated && !updState.openHist) {
        const notes = Array.isArray(d.notes) ? d.notes : [];
        html += '<div class="upd-hl-row"><span>🎉 最新版（' + esc(verLabel || curVer) + '）に更新しました！</span>' +
          '<button type="button" class="upd-ok-btn" data-upd="ok">OK</button></div>';
        if (notes.length) html += '<ul class="upd-ul">' + notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>';
      } else {
        const hist = Array.isArray(d.history) && d.history.length
          ? d.history
          : [{ version: d.version, date: shortDate, time: d.time, title: d.headline || 'アップデート', notes: d.notes || [] }];
        const shown = updState.showAllHist ? hist : hist.slice(0, 5);
        html += '<div class="upd-hl">📜 アップデート履歴</div>';
        html += shown.map(h => {
          const tag = [h.date, h.time].filter(Boolean).join(' ');
          return '<div class="upd-hitem"><b>' + (tag ? '[' + esc(tag) + '] ' : '') + esc(h.title || '') + '</b>' +
            (Array.isArray(h.notes) && h.notes.length ? '<ul class="upd-ul">' + h.notes.map(n => '<li>' + esc(n) + '</li>').join('') + '</ul>' : '') +
            '</div>';
        }).join('');
        if (hist.length > 5) {
          html += '<div class="upd-more-wrap"><button type="button" class="upd-mini-btn" data-upd="more">' +
            (updState.showAllHist ? '▲ 最新5件だけ表示' : 'すべて見る（あと' + (hist.length - 5) + '件）') + '</button></div>';
        }
      }
      html += '</div>';
    }
    box.innerHTML = html;
  }

  async function checkAppUpdate(force) {
    const now = Date.now();
    if (!force && now - updState.lastCheck < 60000) return updState.hasUpdate;
    updState.lastCheck = now;
    try {
      const res = await fetch('version.json?_=' + now, { cache: 'no-store' });
      if (!res.ok) { renderUpdateBox(); return false; }
      const data = await res.json();
      if (!data || !data.version) { renderUpdateBox(); return false; }
      updState.data = data;
      updState.checked = true;
      const curVer = window.KF_APP_VER || '';
      updState.hasUpdate = !curVer || data.version !== curVer;
      if (!updState.hasUpdate && curVer) {
        let seen = '';
        try { seen = localStorage.getItem(SEEN_VER_KEY) || ''; } catch (e) {}
        if (seen && seen !== curVer) updState.justUpdated = true;
        else if (!seen) { try { localStorage.setItem(SEEN_VER_KEY, curVer); } catch (e) {} }
      }
      renderUpdateBox();
      return updState.hasUpdate;
    } catch (e) {
      renderUpdateBox();
      return false;
    }
  }

  const homeUpdEl = $('#home-update-box');
  if (homeUpdEl) {
    homeUpdEl.addEventListener('click', async e => {
      const nowBtn = e.target.closest('#btn-upd-now');
      if (nowBtn) {
        tap();
        if (confirm('最新バージョンを取得してアプリを再読み込みしますか？（学習記録はそのまま残ります）')) {
          execAppUpdateNow();
        }
        return;
      }
      const act = e.target.closest('[data-upd]');
      if (!act) return;
      tap();
      const kind = act.dataset.upd;
      if (kind === 'hist') {
        if (updState.justUpdated) {
          updState.justUpdated = false;
          try { if (window.KF_APP_VER) localStorage.setItem(SEEN_VER_KEY, window.KF_APP_VER); } catch (er) {}
        }
        updState.openHist = !updState.openHist;
        renderUpdateBox();
      } else if (kind === 'more') {
        updState.showAllHist = !updState.showAllHist;
        renderUpdateBox();
      } else if (kind === 'ok') {
        updState.justUpdated = false;
        try { if (window.KF_APP_VER) localStorage.setItem(SEEN_VER_KEY, window.KF_APP_VER); } catch (er) {}
        renderUpdateBox();
      } else if (kind === 'recheck') {
        act.disabled = true;
        const has = await checkAppUpdate(true);
        toast(has ? '🔴 新しいバージョンがあります！' : '✨ 最新バージョンです');
      }
    });
  }

  renderUpdateBox();
  setTimeout(() => checkAppUpdate(false), 900);

  // =========================================================================
  // 2. 自動クラウドログイン＆3重バックアップ＋ワンタイム引継ぎコード
  // =========================================================================
  function openVaultDb() {
    return new Promise(resolve => {
      try {
        if (!window.indexedDB) { resolve(null); return; }
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (e) { resolve(null); }
    });
  }

  async function vaultGet(key) {
    const db = await openVaultDb();
    if (!db) return null;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => { db.close(); resolve(req.result || null); };
        req.onerror = () => { db.close(); resolve(null); };
      } catch (e) { try { db.close(); } catch (_) {} resolve(null); }
    });
  }

  async function vaultSet(key, val) {
    const db = await openVaultDb();
    if (!db) return false;
    return new Promise(resolve => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = () => { db.close(); resolve(true); };
        tx.onerror = () => { db.close(); resolve(false); };
      } catch (e) { try { db.close(); } catch (_) {} resolve(false); }
    });
  }

  function randStr(len) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const b = new Uint8Array(len);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < len; i++) b[i] = Math.floor(Math.random() * 256);
    let out = '';
    for (let i = 0; i < len; i++) out += chars[b[i] % chars.length];
    return out;
  }

  function shortPlayerId(uid) {
    const clean = String(uid || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return 'KF-' + (clean.slice(0, 4) || '0000') + '-' + (clean.slice(-4) || '0000');
  }

  function collectTransferData() {
    const data = Object.create(null);
    for (const k of TRANSFER_KEYS) {
      try {
        const v = localStorage.getItem(k);
        if (v !== null) data[k] = v;
      } catch (e) {}
    }
    return data;
  }

  function extractMetaFromData(data) {
    let mastered = 0, answered = 0, bestCombo = 0, streak = 0;
    try {
      const raw = data && data[SAVE_KEY] ? JSON.parse(data[SAVE_KEY]) : null;
      if (raw && typeof raw === 'object') {
        if (raw.progress && typeof raw.progress === 'object') {
          for (const k of Object.keys(raw.progress)) {
            const r = raw.progress[k];
            if (!r) continue;
            if (Number(r.m) >= 2) mastered++;
            answered += (Number(r.ok) || 0) + (Number(r.ng) || 0);
          }
        }
        bestCombo = Math.max(0, Math.floor(Number(raw.bestCombo) || 0));
        streak = Math.max(0, Math.floor(Number(raw.streak) || 0));
      }
    } catch (e) {}
    return { mastered, answered, bestCombo, streak };
  }

  function applyRestoredData(data) {
    let applied = 0;
    for (const [k, v] of Object.entries(data || {})) {
      if (ALLOW_SET.has(k) && typeof v === 'string') {
        try { localStorage.setItem(k, v); applied++; } catch (e) {}
      }
    }
    return applied;
  }

  let cloudAcc = null;
  const cloudState = {
    persisted: false,
    lastSyncAt: 0,
    syncing: false,
    dirty: false,
    conflict: null
  };
  try {
    const m = JSON.parse(localStorage.getItem(CLOUD_SYNC_META_KEY) || '{}');
    if (m && m.lastSyncAt) cloudState.lastSyncAt = Number(m.lastSyncAt) || 0;
  } catch (e) {}

  function saveCloudAccLocal(acc) {
    cloudAcc = acc;
    try { localStorage.setItem(CLOUD_ACC_KEY, JSON.stringify(acc)); } catch (e) {}
    vaultSet('account', acc);
  }

  function readCloudAccLS() {
    try {
      const a = JSON.parse(localStorage.getItem(CLOUD_ACC_KEY) || 'null');
      if (a && typeof a.uid === 'string' && a.uid.length >= 12 && typeof a.token === 'string' && a.token.length >= 24) return a;
    } catch (e) {}
    return null;
  }

  async function ensureCloudAccount() {
    let acc = readCloudAccLS();
    const idbAcc = await vaultGet('account');
    if (!acc && idbAcc && idbAcc.uid && idbAcc.token) {
      acc = idbAcc;
      try { localStorage.setItem(CLOUD_ACC_KEY, JSON.stringify(acc)); } catch (e) {}
    } else if (acc && (!idbAcc || idbAcc.uid !== acc.uid)) {
      vaultSet('account', acc);
    }
    if (!acc) {
      acc = { uid: 'kf_' + randStr(18), token: randStr(36), createdAt: Date.now() };
      saveCloudAccLocal(acc);
    }
    cloudAcc = acc;
    return acc;
  }

  // 控えめな自動ログイン状態ピルバナー
  const loginBanner = document.createElement('button');
  loginBanner.type = 'button';
  loginBanner.id = 'kfLoginBanner';
  loginBanner.className = 'kf-login-banner';
  loginBanner.innerHTML =
    '<span class="klb-ico" aria-hidden="true">☁️</span>' +
    '<span class="klb-tx"><b id="klbTitle">自動ログイン完了</b><small id="klbSub">クラウド保護ON</small></span>';
  document.body.appendChild(loginBanner);

  let bannerTimer = 0;
  function showLoginBanner(icon, title, sub, ms) {
    const ic = loginBanner.querySelector('.klb-ico');
    if (ic) ic.textContent = icon || '☁️';
    $('#klbTitle').textContent = title;
    $('#klbSub').textContent = sub || '';
    loginBanner.classList.add('on');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => loginBanner.classList.remove('on'), ms || 1900);
  }
  loginBanner.addEventListener('click', () => {
    loginBanner.classList.remove('on');
    tap();
    openCloudModal();
  });

  // クラウド＆引継ぎモーダル
  const cloudModal = document.createElement('div');
  cloudModal.className = 'modal-backdrop hidden';
  cloudModal.id = 'kf-cloud-modal';
  cloudModal.innerHTML =
    '<div class="modal-card infra-card">' +
      '<button type="button" class="modal-close" id="btn-cloud-close" aria-label="とじる">✕</button>' +
      '<h2 class="infra-title">☁️ 自動クラウド保存・引継ぎ</h2>' +
      '<p class="infra-sub" id="kf-cloud-sum"></p>' +
      '<div id="kf-conflict-box" class="infra-alert hidden">' +
        '<div class="infra-alert-hd">⚠️ クラウドにより進んだデータがあります</div>' +
        '<p id="kf-conflict-desc"></p>' +
        '<div class="infra-btn-row">' +
          '<button type="button" class="infra-btn primary" id="btn-conflict-restore">☁️ クラウドから復元</button>' +
          '<button type="button" class="infra-btn danger" id="btn-conflict-force">⬆️ この端末で上書き</button>' +
        '</div>' +
      '</div>' +
      '<div class="infra-box green">' +
        '<div class="infra-box-hd"><span>☁️ 登録不要の自動ログイン・3重保護</span><span class="infra-pill" id="kf-cloud-pill">保護ON</span></div>' +
        '<p class="infra-stat" id="kf-cloud-stat"></p>' +
        '<div class="infra-btn-row">' +
          '<button type="button" class="infra-btn green" id="btn-cloud-sync-now">☁️ いまクラウド保存</button>' +
          '<button type="button" class="infra-btn" id="btn-cloud-copy-key">🔑 永久復元キー</button>' +
        '</div>' +
        '<details class="infra-det"><summary>🔑 永久復元キーからクラウド再ログインする</summary>' +
          '<div class="infra-det-body">' +
            '<input id="kf-cloud-key-in" class="infra-input mono" type="text" maxlength="140" placeholder="KF1.から始まる復元キーを貼り付け" />' +
            '<button type="button" class="infra-btn primary full" id="btn-cloud-restore-key">☁️ このアカウントで復元・ログイン</button>' +
          '</div>' +
        '</details>' +
        '<p class="infra-note">※ 端末ストレージ＋IndexedDB＋クラウドの3重保存で、全465語の習得履歴・連続日数を自動で守ります。</p>' +
      '</div>' +
      '<div class="infra-box shu">' +
        '<div class="infra-box-hd"><span>① ワンタイム引継ぎコード発行（24時間有効）</span></div>' +
        '<p class="infra-note">機種変更や、iPhone「ホーム画面に追加」後の移行用です（1回使うと無効／1日1回まで発行可）。</p>' +
        '<button type="button" class="infra-btn green full" id="btn-tr-create">🎫 引継ぎコードを発行する</button>' +
        '<div id="kf-tr-out" class="tr-code-box hidden">' +
          '<small>このコードを移動先で入力してください（24時間有効）</small>' +
          '<div id="kf-tr-code" class="tr-code-val"></div>' +
        '</div>' +
      '</div>' +
      '<div class="infra-box ai">' +
        '<div class="infra-box-hd"><span>② 引継ぎコードで復元する</span></div>' +
        '<input id="kf-tr-in" class="infra-input mono center" type="text" maxlength="16" placeholder="例：ABCD-EFGH" />' +
        '<button type="button" class="infra-btn primary full" id="btn-tr-claim">📥 このコードで復元する</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(cloudModal);
  wireBackdropClose('kf-cloud-modal');

  function fmtSyncTime(ts) {
    if (!ts) return '未同期（学習時に自動保存）';
    const d = new Date(ts), p = n => String(n).padStart(2, '0');
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function renderCloudStatus() {
    const sumEl = $('#kf-cloud-sum');
    const statEl = $('#kf-cloud-stat');
    const pillEl = $('#kf-cloud-pill');
    const cBox = $('#kf-conflict-box');
    const cDesc = $('#kf-conflict-desc');
    const s = App ? App.getSummary() : { mastered: 0, total: 465, bestCombo: 0, streak: 0 };
    if (sumEl) {
      sumEl.textContent = '現在の記録：習得 ' + s.mastered + ' / ' + s.total + '語 · 最高コンボ ' + s.bestCombo + ' · 連続 ' + s.streak + '日';
    }
    if (statEl) {
      const idTxt = cloudAcc ? shortPlayerId(cloudAcc.uid) : '準備中…';
      const permTxt = cloudState.persisted ? '永続ストレージ＋IndexedDB＋クラウド' : '端末＋IndexedDB＋クラウド';
      statEl.innerHTML =
        'ID: <code>' + esc(idTxt) + '</code><br>' +
        '保護構成：<b>' + permTxt + '</b><br>' +
        '最終クラウド保存：<b>' + esc(fmtSyncTime(cloudState.lastSyncAt)) + '</b>';
    }
    if (pillEl) {
      pillEl.textContent = cloudState.conflict ? '⚠️ 確認が必要' : (cloudState.lastSyncAt ? '同期済み ✓' : '保護ON');
    }
    if (cBox && cDesc) {
      if (cloudState.conflict) {
        const cm = cloudState.conflict.cloudMeta || {};
        cDesc.textContent = 'クラウド側（習得 ' + (cm.mastered || 0) + '語・回答 ' + (cm.answered || 0) + '回）を誤上書きしないよう自動同期を保留しています。';
        cBox.classList.remove('hidden');
      } else {
        cBox.classList.add('hidden');
      }
    }
  }

  async function syncCloudNow(opts) {
    opts = opts || {};
    if (!cloudAcc) await ensureCloudAccount();
    if (!cloudAcc || cloudState.syncing) return { ok: false, busy: true };
    const data = collectTransferData();
    if (!data[SAVE_KEY]) return { ok: false, empty: true };
    const meta = extractMetaFromData(data);
    vaultSet('backup', { d: data, meta, updatedAt: Date.now() });
    cloudState.syncing = true;
    try {
      const res = await fetch(WORKER_BASE + '/cloud/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: APP_ID,
          uid: cloudAcc.uid,
          token: cloudAcc.token,
          data,
          meta,
          force: !!opts.force
        })
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d && d.ok) {
        if (d.conflict) {
          cloudState.conflict = { cloudMeta: d.cloudMeta || {}, updatedAt: d.updatedAt || 0 };
          renderCloudStatus();
          return { ok: true, conflict: true, cloudMeta: d.cloudMeta };
        }
        cloudState.conflict = null;
        cloudState.lastSyncAt = d.updatedAt || Date.now();
        cloudState.dirty = false;
        try { localStorage.setItem(CLOUD_SYNC_META_KEY, JSON.stringify({ lastSyncAt: cloudState.lastSyncAt })); } catch (e) {}
        renderCloudStatus();
        return { ok: true, updatedAt: cloudState.lastSyncAt };
      }
      return { ok: false, error: (d && d.error) || '同期エラー' };
    } catch (e) {
      return { ok: false, error: '通信エラー' };
    } finally {
      cloudState.syncing = false;
    }
  }

  async function restoreFromCloud(acc) {
    try {
      const res = await fetch(WORKER_BASE + '/cloud/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app: APP_ID, uid: acc.uid, token: acc.token })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d || !d.ok) return { ok: false, error: (d && d.error) || '復元に失敗しました' };
      return d;
    } catch (e) {
      return { ok: false, error: '通信エラー' };
    }
  }

  function openCloudModal() {
    renderCloudStatus();
    openModal('kf-cloud-modal');
  }

  // セーブ更新時の自動3重バックアップフック
  let syncTimer = 0;
  window.KF_onSavePersist = function () {
    const data = collectTransferData();
    const meta = extractMetaFromData(data);
    vaultSet('backup', { d: data, meta, updatedAt: Date.now() });
    cloudState.dirty = true;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      if (cloudState.dirty) syncCloudNow();
    }, 15000);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && cloudState.dirty && cloudAcc) syncCloudNow();
  });

  // 起動時：永続ストレージ要求 → 自動ログイン → 消失時3重自動復元 → 控えめバナー表示
  (async function bootAutoCloudLogin() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        cloudState.persisted = !!(await navigator.storage.persist().catch(() => false));
      }
    } catch (e) {}
    const acc = await ensureCloudAccount();
    const localData = collectTransferData();
    const localMeta = extractMetaFromData(localData);
    const looksFresh = localMeta.mastered === 0 && localMeta.answered === 0;
    let restored = false;

    if (looksFresh && !sessionStorage.getItem('kf-auto-restored')) {
      const idbBak = await vaultGet('backup');
      if (idbBak && idbBak.d && idbBak.meta && (idbBak.meta.mastered > 0 || idbBak.meta.answered > 0)) {
        if (applyRestoredData(idbBak.d) > 0) {
          sessionStorage.setItem('kf-auto-restored', 'idb');
          restored = true;
          toast('☁️ 端末バックアップから学習記録を自動復元しました！');
          setTimeout(() => location.reload(), 500);
          return;
        }
      }
      const cr = await restoreFromCloud(acc);
      if (cr && cr.ok && cr.found && cr.data && cr.meta && (cr.meta.mastered > 0 || cr.meta.answered > 0)) {
        if (applyRestoredData(cr.data) > 0) {
          sessionStorage.setItem('kf-auto-restored', 'cloud');
          restored = true;
          toast('☁️ クラウドから学習記録を自動復元しました！');
          setTimeout(() => location.reload(), 500);
          return;
        }
      }
    }

    if (!restored) {
      const restFlag = sessionStorage.getItem('kf-auto-restored');
      setTimeout(() => {
        if (restFlag) {
          showLoginBanner('☁️', '学習記録を自動復元しました！', 'ID: ' + shortPlayerId(acc.uid) + ' · 3重保護ON', 2100);
        } else {
          showLoginBanner('☁️', '自動ログイン完了 · クラウド保護ON', 'ID: ' + shortPlayerId(acc.uid) + ' · 習得履歴を自動保護中', 1800);
        }
      }, 650);
      if ((localMeta.mastered > 0 || localMeta.answered > 0) && Date.now() - cloudState.lastSyncAt > 60000) {
        setTimeout(() => syncCloudNow(), 2000);
      } else {
        vaultSet('backup', { d: localData, meta: localMeta, updatedAt: Date.now() });
      }
    }
  })();

  $('#btn-cloud-close').addEventListener('click', () => { tap(); closeModal('kf-cloud-modal'); });
  $('#btn-home-cloud').addEventListener('click', () => { tap(); openCloudModal(); });

  $('#btn-cloud-sync-now').addEventListener('click', async () => {
    tap();
    const btn = $('#btn-cloud-sync-now');
    btn.disabled = true; btn.textContent = '保存中…';
    if (!localStorage.getItem(SAVE_KEY) && App) App.saveState();
    const r = await syncCloudNow({ force: false });
    btn.disabled = false; btn.textContent = '☁️ いまクラウド保存';
    if (r.ok && r.conflict) {
      toast('⚠️ クラウドにより進んだ記録があります。上のボタンから選んでください');
    } else if (r.ok) {
      toast('☁️ クラウドへ保存しました！（365日間自動延長）');
    } else {
      toast('⚠️ ' + (r.error || 'クラウド保存に失敗しました'));
    }
  });

  $('#btn-conflict-restore').addEventListener('click', async () => {
    tap();
    if (!cloudAcc) return;
    const r = await restoreFromCloud(cloudAcc);
    if (!r || !r.ok || !r.found || !r.data) {
      toast('⚠️ クラウド復元に失敗しました');
      return;
    }
    applyRestoredData(r.data);
    await vaultSet('backup', { d: r.data, meta: r.meta || extractMetaFromData(r.data), updatedAt: Date.now() });
    sessionStorage.setItem('kf-auto-restored', 'cloud-conflict');
    toast('✅ クラウドのデータで復元しました！再読み込みします…');
    setTimeout(() => location.reload(), 600);
  });

  $('#btn-conflict-force').addEventListener('click', async () => {
    tap();
    if (!confirm('クラウドの記録をこの端末の現在の記録で上書きしますか？')) return;
    const r = await syncCloudNow({ force: true });
    toast(r.ok ? '☁️ この端末の記録でクラウドを更新しました' : ('⚠️ ' + (r.error || '保存に失敗しました')));
  });

  $('#btn-cloud-copy-key').addEventListener('click', async () => {
    tap();
    const acc = await ensureCloudAccount();
    const keyStr = 'KF1.' + acc.uid + '.' + acc.token;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(keyStr).then(
        () => toast('🔑 永久復元キーをコピーしました！メモ帳に控えると安心です'),
        () => prompt('この永久復元キーをコピーして控えてください：', keyStr)
      );
    } else {
      prompt('この永久復元キーをコピーして控えてください：', keyStr);
    }
  });

  $('#btn-cloud-restore-key').addEventListener('click', async () => {
    tap();
    const raw = ($('#kf-cloud-key-in').value || '').trim();
    const parts = raw.split('.');
    if (parts.length !== 3 || parts[0] !== 'KF1' || !/^[A-Za-z0-9_-]{12,32}$/.test(parts[1]) || parts[2].length < 24) {
      toast('⚠️ KF1. から始まる正しい永久復元キーを入力してください');
      return;
    }
    if (!confirm('このクラウドアカウントで再ログインし、学習記録を復元しますか？')) return;
    const btn = $('#btn-cloud-restore-key');
    btn.disabled = true; btn.textContent = '復元中…';
    const targetAcc = { uid: parts[1], token: parts[2], restoredAt: Date.now() };
    const r = await restoreFromCloud(targetAcc);
    btn.disabled = false; btn.textContent = '☁️ このアカウントで復元・ログイン';
    if (!r || !r.ok) { toast('⚠️ ' + ((r && r.error) || '復元に失敗しました')); return; }
    if (!r.found || !r.data) { toast('⚠️ このキーのクラウドデータが見つかりませんでした'); return; }
    saveCloudAccLocal(targetAcc);
    applyRestoredData(r.data);
    await vaultSet('backup', { d: r.data, meta: r.meta || extractMetaFromData(r.data), updatedAt: Date.now() });
    sessionStorage.setItem('kf-auto-restored', 'cloud-key');
    toast('✅ クラウドアカウントへ再ログインしました！再読み込みします…');
    setTimeout(() => location.reload(), 650);
  });

  let trBusy = false;
  $('#btn-tr-create').addEventListener('click', async () => {
    if (trBusy) return;
    tap();
    if (!localStorage.getItem(SAVE_KEY) && App) App.saveState();
    const data = collectTransferData();
    const btn = $('#btn-tr-create');
    trBusy = true; btn.disabled = true; btn.textContent = '発行中…';
    try {
      const res = await fetch(WORKER_BASE + '/transfer/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app: APP_ID, data })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok || !d.code) {
        toast('⚠️ ' + (d.error || 'コードの発行に失敗しました'));
        return;
      }
      $('#kf-tr-code').textContent = d.code;
      $('#kf-tr-out').classList.remove('hidden');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(d.code).then(
          () => toast('🎫 引継ぎコード「' + d.code + '」をコピーしました！'),
          () => toast('🎫 引継ぎコード「' + d.code + '」を発行しました！')
        );
      } else {
        toast('🎫 引継ぎコード「' + d.code + '」を発行しました！');
      }
    } catch (e) {
      toast('⚠️ 通信エラー：ネット環境を確認してください');
    } finally {
      trBusy = false; btn.disabled = false; btn.textContent = '🎫 引継ぎコードを発行する';
    }
  });

  $('#btn-tr-claim').addEventListener('click', async () => {
    if (trBusy) return;
    tap();
    const code = ($('#kf-tr-in').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(code)) {
      toast('8文字の引継ぎコードを入力してください');
      return;
    }
    if (!confirm('現在の学習記録を上書きして復元しますか？（コードは1回使うと無効になります）')) return;
    const btn = $('#btn-tr-claim');
    trBusy = true; btn.disabled = true; btn.textContent = '復元中…';
    try {
      const res = await fetch(WORKER_BASE + '/transfer/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app: APP_ID, code })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok || !d.data || typeof d.data !== 'object') {
        toast('⚠️ ' + (d.error || '復元に失敗しました'));
        return;
      }
      applyRestoredData(d.data);
      await vaultSet('backup', { d: d.data, meta: extractMetaFromData(d.data), updatedAt: Date.now() });
      await syncCloudNow({ force: true });
      toast('✅ 復元しました！再読み込みします…');
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      toast('⚠️ 通信エラー：ネット環境を確認してください');
    } finally {
      trBusy = false; btn.disabled = false; btn.textContent = '📥 このコードで復元する';
    }
  });

  // =========================================================================
  // 3. iPhone / Android「ホーム画面に追加（PWA化）」＆引継ぎガイド
  // =========================================================================
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isInApp = /Line\/|Instagram|FBAN|FBAV|Twitter|MicroMessenger/i.test(ua);
  const isStandalone = () =>
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || !!navigator.standalone;

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    refreshA2hsUI();
  });

  const a2hsModal = document.createElement('div');
  a2hsModal.className = 'modal-backdrop hidden';
  a2hsModal.id = 'kf-a2hs-modal';
  a2hsModal.innerHTML =
    '<div class="modal-card infra-card">' +
      '<button type="button" class="modal-close" id="btn-a2hs-close" aria-label="とじる">✕</button>' +
      '<img src="apple-touch-icon.png" alt="カンジフロー" class="a2hs-icon" />' +
      '<h2 class="infra-title">📲 ホーム画面に追加（アプリ化）</h2>' +
      '<p class="infra-sub">ホーム画面に追加すると、全画面のアプリ感覚ですぐ開けます！</p>' +
      '<div id="kf-a2hs-steps" class="infra-box"></div>' +
      '<div class="infra-box shu">' +
        '<div class="infra-box-hd"><span>💾 iPhoneでホーム画面に追加する時の引継ぎガイド</span></div>' +
        '<div id="kf-a2hs-tr-desc" class="infra-note"></div>' +
        '<button type="button" class="infra-btn green full" id="btn-a2hs-to-tr">🎫 引継ぎコードを発行する（データ移行）</button>' +
      '</div>' +
      '<button type="button" class="infra-btn primary full hidden" id="btn-a2hs-install">📲 ワンタップでホーム画面に追加</button>' +
      '<button type="button" class="infra-btn full hidden" id="btn-a2hs-copy">📋 URLをコピーする</button>' +
    '</div>';
  document.body.appendChild(a2hsModal);
  wireBackdropClose('kf-a2hs-modal');

  function renderA2hsBody() {
    const stepsEl = $('#kf-a2hs-steps');
    const trDesc = $('#kf-a2hs-tr-desc');
    const instBtn = $('#btn-a2hs-install');
    const copyBtn = $('#btn-a2hs-copy');
    const s = App ? App.getSummary() : { mastered: 0, answered: 0, streak: 0 };
    const hasProgress = s.mastered > 0 || s.answered > 0;

    if (instBtn) instBtn.classList.toggle('hidden', !deferredPrompt);
    if (copyBtn) copyBtn.classList.toggle('hidden', !isInApp);

    if (trDesc) {
      trDesc.innerHTML =
        '<div>Safariブラウザとホーム画面アプリ（PWA）は保存領域が別々になります。</div>' +
        (hasProgress
          ? '<div class="a2hs-tr-steps">いまの記録（<b>習得 ' + s.mastered + '語・連続 ' + s.streak + '日</b>）を引き継ぐ手順：<br>' +
            '<b>①</b> 下のボタンで<b>引継ぎコード</b>を発行してコピー<br>' +
            '<b>②</b> ホーム画面に追加したアイコンから起動<br>' +
            '<b>③</b> <b>⚙️ 設定 ＞ ☁️ クラウド保存・引継ぎ</b> でコードを入力して復元！</div>'
          : '<div class="a2hs-tr-steps">まだ学習前なら、そのままホーム画面に追加して大丈夫です！</div>');
    }

    if (isInApp) {
      stepsEl.innerHTML =
        '<div class="a2hs-warn">いまアプリ内ブラウザで開いています</div>' +
        (isIOS
          ? '<div><b>①</b> 画面下の「⋯」または共有 ＞ <b>「Safariで開く」</b></div><div><b>②</b> Safariで下の <b>「□↑（共有）」＞「ホーム画面に追加」</b></div>'
          : '<div><b>①</b> 右上「⋮」＞ <b>「Chrome / ブラウザで開く」</b></div><div><b>②</b> ブラウザのメニューから <b>「ホーム画面に追加」</b></div>');
    } else if (isIOS) {
      stepsEl.innerHTML =
        '<div><b>①</b> Safari画面下の共有ボタン <b>「□↑」</b> をタップ</div>' +
        '<div><b>②</b> 下へスクロールして <b>「ホーム画面に追加」</b> をタップ</div>' +
        '<div><b>③</b> 右上の <b>「追加」</b> を押すと「漢」アイコンがホームに並びます！</div>';
    } else if (isAndroid) {
      stepsEl.innerHTML = deferredPrompt
        ? '<div>下の <b>「📲 ワンタップでホーム画面に追加」</b> を押すだけで追加できます！</div>'
        : '<div><b>①</b> Chrome右上の <b>「⋮」</b> メニューをタップ</div><div><b>②</b> <b>「ホーム画面に追加」</b>（またはアプリをインストール）をタップ</div>';
    } else {
      stepsEl.innerHTML =
        '<div>スマホの Safari / Chrome で <b>https://hirocast.github.io/kanji-flow/</b> を開き、「ホーム画面に追加」するとアプリのように使えます！</div>';
    }
  }

  function refreshA2hsUI() {
    const homeBtn = $('#btn-home-a2hs');
    if (homeBtn) homeBtn.classList.toggle('hidden', isStandalone());
  }

  function openA2hsModal() {
    renderA2hsBody();
    openModal('kf-a2hs-modal');
  }

  $('#btn-home-a2hs').addEventListener('click', () => { tap(); openA2hsModal(); });
  $('#btn-a2hs-close').addEventListener('click', () => { tap(); closeModal('kf-a2hs-modal'); });
  $('#btn-a2hs-to-tr').addEventListener('click', () => {
    tap();
    closeModal('kf-a2hs-modal');
    openCloudModal();
  });
  $('#btn-a2hs-copy').addEventListener('click', () => {
    tap();
    const url = 'https://hirocast.github.io/kanji-flow/';
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => toast('URLをコピーしました！Safari/Chromeに貼り付けて開いてください')).catch(() => prompt('URLをコピー：', url));
    } else {
      prompt('URLをコピー：', url);
    }
  });
  $('#btn-a2hs-install').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    tap();
    deferredPrompt.prompt();
    const res = await deferredPrompt.userChoice;
    deferredPrompt = null;
    refreshA2hsUI();
    if (res && res.outcome === 'accepted') {
      toast('ホーム画面に追加しました！');
      closeModal('kf-a2hs-modal');
    } else {
      renderA2hsBody();
    }
  });
  refreshA2hsUI();

  // =========================================================================
  // 4. 全画面1タップ「! 報告（要望・不具合ポスト）」＆自動診断＆開発者返信
  // =========================================================================
  const FB_CATS = [
    ['kanji', '📖 漢字・読み・例文'],
    ['bug', '🐛 不具合・崩れ'],
    ['idea', '💡 新機能アイデア'],
    ['other', '💌 感想・応援']
  ];
  const KANJI_SYMS = [
    ['wrong_read', '誤字・読みが違う'],
    ['example', '例文が不自然'],
    ['choice', '選択肢が紛らわしい'],
    ['level', 'レベル分けの提案']
  ];
  const BUG_SYMS = [
    ['layout', '🖼️ 画面の崩れ・切れ'],
    ['tap', '👆 押せない・無反応'],
    ['audio', '🔇 音・読み上げ不具合'],
    ['save', '💾 記録・同期の異常']
  ];

  // 直近の操作ログ（ボタンID等の技術タグのみ・個人情報は一切含めない）
  const ACT_LOG = [];
  function pushAct(tag) {
    if (!tag) return;
    const now = Date.now();
    const last = ACT_LOG[ACT_LOG.length - 1];
    if (last && last.tag === tag && now - last.t < 700) return;
    ACT_LOG.push({ t: now, tag: String(tag).slice(0, 32) });
    if (ACT_LOG.length > 12) ACT_LOG.shift();
  }
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest ? e.target.closest('button,[data-lv],[data-st],[data-style]') : null;
    if (!el || el.id === 'bQuickFb' || el.closest('#kf-feedback-modal')) return;
    const tag = el.id ? ('#' + el.id)
      : el.dataset.lv ? ('lv:' + el.dataset.lv)
      : el.dataset.style ? ('style:' + el.dataset.style)
      : (el.className && typeof el.className === 'string' ? ('.' + el.className.trim().split(/\s+/)[0].slice(0, 20)) : 'btn');
    pushAct(tag);
  }, { capture: true, passive: true });

  // 常設1タップ「! 報告」ボタン
  const qfb = document.createElement('button');
  qfb.type = 'button';
  qfb.id = 'bQuickFb';
  qfb.className = 'kf-quick-fb';
  qfb.setAttribute('aria-label', '要望・不具合報告');
  qfb.innerHTML = '<b>!</b><span>報告</span><i class="dot-badge" id="qfb-dot"></i>';
  document.body.appendChild(qfb);

  const fbModal = document.createElement('div');
  fbModal.className = 'modal-backdrop hidden';
  fbModal.id = 'kf-feedback-modal';
  fbModal.innerHTML =
    '<div class="modal-card infra-card fb-card">' +
      '<button type="button" class="modal-close" id="btn-fb-close" aria-label="とじる">✕</button>' +
      '<h2 class="infra-title">💬 要望・不具合ポスト</h2>' +
      '<div id="fb-replies-box" class="fb-replies-box hidden"></div>' +
      '<div id="fb-reply-banner" class="infra-alert hidden"></div>' +
      '<div id="fb-ctx-badge" class="fb-ctx-badge hidden"></div>' +
      '<div id="fb-cats-wrap">' +
        '<div class="fb-lbl">カテゴリー</div>' +
        '<div class="fb-cats" id="fb-cats">' +
          FB_CATS.map(([k, l]) => '<button type="button" class="fb-cat" data-cat="' + k + '">' + esc(l) + '</button>').join('') +
        '</div>' +
      '</div>' +
      '<div id="fb-sym-wrap" class="fb-sym-wrap hidden">' +
        '<div class="fb-lbl" id="fb-sym-lbl">当てはまる項目（1タップ複数選択OK）</div>' +
        '<div class="fb-chips" id="fb-syms"></div>' +
      '</div>' +
      '<textarea id="fb-text" class="fb-ta" maxlength="500" placeholder="気になった漢字・読み・不具合や「こうなったら嬉しい！」を自由に書いてください"></textarea>' +
      '<div class="fb-cnt-row"><span><span id="fb-cnt">0</span> / 500</span><span class="fb-ver-tag">v' + esc(window.KF_APP_VER || '') + '</span></div>' +
      '<input type="file" id="fb-file" accept="image/*" class="hidden" />' +
      '<div class="fb-img-row">' +
        '<button type="button" class="infra-btn" id="btn-fb-pick">📷 スクショを添付（任意）</button>' +
      '</div>' +
      '<div id="fb-prev" class="fb-prev hidden">' +
        '<img id="fb-prev-img" alt="添付画像プレビュー" />' +
        '<div class="fb-prev-meta"><b id="fb-prev-name">スクショ添付済み</b><small id="fb-prev-info"></small></div>' +
        '<button type="button" class="fb-del-btn" id="btn-fb-del">✕ 外す</button>' +
      '</div>' +
      '<input id="fb-nick" class="infra-input" type="text" maxlength="16" placeholder="ニックネーム（空欄でもOK）" />' +
      '<details class="infra-det"><summary>🔍 自動添付される診断スナップショットを確認</summary>' +
        '<pre id="fb-diag-preview" class="fb-diag-pre"></pre>' +
      '</details>' +
      '<button type="button" class="primary-btn" id="btn-fb-send">📮 送る！</button>' +
      '<p class="infra-note">※ 内容は開発者のみ閲覧できる非公開管理ページに届きます。返信があるとこの画面＆右上の通知ドットでお知らせします。</p>' +
    '</div>';
  document.body.appendChild(fbModal);
  wireBackdropClose('kf-feedback-modal');

  let fbCat = 'idea';
  const fbSyms = new Set();
  let fbImg = null;
  let fbSnap = null;
  let fbSending = false;
  let fbReplyTarget = null;
  let fbCachedReplies = [];

  function parseUaEnv() {
    const s = navigator.userAgent || '';
    let os = 'PC';
    const mAnd = s.match(/Android\s*([0-9.]+)/i);
    const mIos = s.match(/(?:iPhone OS|CPU OS)\s*([0-9_]+)/i);
    if (mAnd) os = 'Android ' + mAnd[1];
    else if (mIos) os = 'iOS ' + mIos[1].replace(/_/g, '.');
    else if (/iPad|iPhone|iPod/i.test(s)) os = 'iOS';
    else if (/Windows NT/i.test(s)) os = 'Windows';
    else if (/Mac OS X/i.test(s)) os = 'macOS';

    let br = 'Browser';
    const mLine = s.match(/Line\/([0-9.]+)/i);
    const mEdg = s.match(/EdgA?\/([0-9.]+)/i);
    const mFx = s.match(/(?:Firefox|FxiOS)\/([0-9.]+)/i);
    const mCr = s.match(/(?:Chrome|CriOS)\/([0-9.]+)/i);
    const mSf = s.match(/Version\/([0-9.]+).*Safari/i);
    if (mLine) br = 'LINE ' + mLine[1] + ' (アプリ内)';
    else if (/Instagram/i.test(s)) br = 'Instagram (アプリ内)';
    else if (mEdg) br = 'Edge ' + mEdg[1];
    else if (mFx) br = 'Firefox ' + mFx[1];
    else if (mCr) br = 'Chrome ' + mCr[1];
    else if (mSf) br = 'Safari ' + mSf[1];

    let model = '';
    if (mAnd) {
      const mm = s.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
      if (mm && mm[1] && !/^(?:K|wv|Mobile|Linux|U)$/i.test(mm[1].trim())) model = mm[1].trim().slice(0, 40);
    }
    return { os, br, model };
  }

  function buildFullDiag(snap) {
    const { os, br, model } = parseUaEnv();
    const orient = innerWidth > innerHeight ? '横' : '縦';
    const display = innerWidth + 'x' + innerHeight + ' (DPR ' + (window.devicePixelRatio || 1).toFixed(1) + ' / ' + orient + ' / ' + (isStandalone() ? 'PWA' : 'ブラウザ') + ')';
    const hwParts = [];
    if (navigator.hardwareConcurrency) hwParts.push('CPU:' + navigator.hardwareConcurrency + 'コア');
    if (navigator.deviceMemory) hwParts.push('RAM:' + navigator.deviceMemory + 'GB');
    if (navigator.onLine === false) hwParts.push('オフライン');
    else if (navigator.connection && navigator.connection.effectiveType) hwParts.push('ネット:' + navigator.connection.effectiveType);

    const loaded = (window.KF_LOADED ? window.KF_LOADED.length : 0) + '/' + (window.KF_FILES ? window.KF_FILES.length : 0);
    const miss = (window.KF_FILES || []).filter(f => (window.KF_LOADED || []).indexOf(f) < 0);
    let lsInfo = 'OK';
    try {
      const raw = localStorage.getItem(SAVE_KEY) || '';
      lsInfo = 'OK (' + Math.max(1, Math.round(raw.length / 1024)) + 'KB)';
    } catch (e) { lsInfo = '利用不可'; }

    const now = Date.now();
    const errors = (window.KF_ERR_LOG || []).slice(-6).map(x => {
      const ago = Math.max(0, Math.round((now - (x.t || now)) / 1000));
      return '[-' + ago + 's] ' + x.m;
    });
    const actions = ACT_LOG.slice(-10).map(x => {
      const ago = Math.max(0, Math.round((now - x.t) / 1000));
      return x.tag + '(-' + ago + 's)';
    }).join(' → ');

    return {
      origin: snap ? snap.screenLabel : 'unknown',
      question: snap && snap.question ? snap.question : '',
      env: os + ' / ' + br,
      model,
      display,
      hw: hwParts.join(' / '),
      stage: snap ? snap.stage : '',
      audio: snap ? snap.audio : '',
      health: 'JS:' + loaded + (miss.length ? ' (欠損:' + miss.join(',') + ')' : '') + ' / 保存:' + lsInfo,
      trail: snap ? snap.trail : '',
      actions,
      errors
    };
  }

  function loadFbTokens() {
    try {
      const a = JSON.parse(localStorage.getItem(FB_TOKENS_KEY) || '[]');
      return Array.isArray(a) ? a.filter(x => x && x.number && x.token) : [];
    } catch (e) { return []; }
  }
  function saveFbToken(number, token, title) {
    if (!number || !token) return;
    const arr = loadFbTokens().filter(x => Number(x.number) !== Number(number));
    arr.unshift({ number: Number(number), token, title: String(title || '').slice(0, 40), at: Date.now() });
    try { localStorage.setItem(FB_TOKENS_KEY, JSON.stringify(arr.slice(0, 20))); } catch (e) {}
    if (typeof window.KF_onSavePersist === 'function') window.KF_onSavePersist();
  }
  function loadReadReplies() {
    try {
      const a = JSON.parse(localStorage.getItem(FB_READ_KEY) || '[]');
      return new Set(Array.isArray(a) ? a.map(Number) : []);
    } catch (e) { return new Set(); }
  }
  function markRepliesRead(ids) {
    const s = loadReadReplies();
    ids.forEach(id => s.add(Number(id)));
    try { localStorage.setItem(FB_READ_KEY, JSON.stringify([...s].slice(-100))); } catch (e) {}
    dotFlags.reply = false;
    syncBadges();
  }

  function renderFbRepliesBox() {
    const box = $('#fb-replies-box');
    if (!box) return;
    if (!fbCachedReplies.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const readSet = loadReadReplies();
    box.classList.remove('hidden');
    box.innerHTML =
      '<div class="fb-rep-hd">📬 開発者からの返信（' + fbCachedReplies.length + '件）</div>' +
      fbCachedReplies.map(r => {
        const isUnread = !readSet.has(Number(r.commentId));
        return '<div class="fb-rep-item' + (isUnread ? ' unread' : '') + '">' +
          '<div class="fb-rep-meta"><span>受付 #' + esc(r.issue) + (isUnread ? ' <b>NEW</b>' : '') + '</span>' +
          '<button type="button" class="fb-rep-btn" data-reply-issue="' + esc(r.issue) + '">💬 返信する</button></div>' +
          '<div class="fb-rep-body">' + esc(r.body) + '</div>' +
        '</div>';
      }).join('');
  }

  async function checkFeedbackReplies() {
    const tokens = loadFbTokens();
    if (!tokens.length) return;
    try {
      const res = await fetch(WORKER_BASE + '/feedback/replies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: APP_ID,
          items: tokens.slice(0, 15).map(x => ({ number: x.number, token: x.token }))
        })
      });
      if (!res.ok) return;
      const d = await res.json().catch(() => ({}));
      if (!d || !d.ok || !Array.isArray(d.replies)) return;
      fbCachedReplies = d.replies;
      const readSet = loadReadReplies();
      const unread = d.replies.filter(r => !readSet.has(Number(r.commentId)));
      dotFlags.reply = unread.length > 0;
      syncBadges();
      renderFbRepliesBox();
    } catch (e) {}
  }

  function renderFbFormUI() {
    const isReply = !!fbReplyTarget;
    $('#fb-cats-wrap').classList.toggle('hidden', isReply);
    $('#fb-nick').classList.toggle('hidden', isReply);
    const rb = $('#fb-reply-banner');
    if (isReply) {
      rb.classList.remove('hidden');
      rb.innerHTML =
        '<div class="infra-alert-hd">💬 受付 #' + esc(fbReplyTarget.number) + ' への追加返信モード</div>' +
        '<button type="button" class="upd-mini-btn" id="btn-fb-cancel-reply">通常の新規報告に戻す</button>';
    } else {
      rb.classList.add('hidden');
    }

    $('#fb-cats').querySelectorAll('.fb-cat').forEach(b => b.classList.toggle('on', b.dataset.cat === fbCat));
    const symWrap = $('#fb-sym-wrap');
    const symList = $('#fb-syms');
    if (!isReply && (fbCat === 'kanji' || fbCat === 'bug')) {
      const src = fbCat === 'kanji' ? KANJI_SYMS : BUG_SYMS;
      symWrap.classList.remove('hidden');
      symList.innerHTML = src.map(([k, lbl]) =>
        '<button type="button" class="fb-chip' + (fbSyms.has(lbl) ? ' on' : '') + '" data-sym="' + esc(lbl) + '">' + esc(lbl) + '</button>'
      ).join('');
    } else {
      symWrap.classList.add('hidden');
    }

    const ta = $('#fb-text');
    if (ta) {
      ta.placeholder = isReply
        ? '開発者からの返信に対するお返事・詳しい状況を書いてください（スクショ添付もOK）'
        : (fbCat === 'kanji'
          ? '例：この漢字の読みや例文・選択肢について気になった点（上の項目を選べば短文でも送信OK）'
          : fbCat === 'bug'
            ? '起きた状況があればひとこと（上の項目を選べば空欄でも自動診断つきで送れます）'
            : '「こんな機能がほしい」「ここが良かった！」など自由に書いてください');
    }
  }

  function clearFbImage() {
    fbImg = null;
    $('#fb-file').value = '';
    $('#fb-prev').classList.add('hidden');
    $('#fb-prev-img').removeAttribute('src');
    $('#btn-fb-pick').textContent = '📷 スクショを添付（任意）';
  }

  function compressFeedbackImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || (file.type && !file.type.startsWith('image/'))) {
        reject(new Error('画像ファイルを選んでください'));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('画像の読み込みに失敗しました'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('この画像は読み込めませんでした（PNG/JPEGでお試しください）'));
        img.onload = () => {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) { reject(new Error('画像サイズ取得エラー')); return; }
          const cv = document.createElement('canvas');
          const ctx = cv.getContext('2d');
          const attempts = [[720, 0.72], [720, 0.58], [600, 0.55], [480, 0.50], [360, 0.44]];
          for (const [maxSide, q] of attempts) {
            const scale = Math.min(1, maxSide / Math.max(w, h));
            const nw = Math.max(1, Math.round(w * scale));
            const nh = Math.max(1, Math.round(h * scale));
            cv.width = nw; cv.height = nh;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, nw, nh);
            ctx.drawImage(img, 0, 0, nw, nh);
            const dataUrl = cv.toDataURL('image/jpeg', q);
            if (dataUrl && dataUrl.length <= 48000) {
              const kb = Math.max(1, Math.round(dataUrl.length * 0.75 / 1024));
              resolve({ dataUrl, info: nw + 'x' + nh + ' / 約' + kb + 'KB' });
              return;
            }
          }
          reject(new Error('画像サイズが大きすぎます。別の画像でお試しください'));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function openFeedbackModal() {
    fbSnap = App ? App.getDiagnosticSnapshot() : null;
    fbReplyTarget = null;
    fbSyms.clear();
    fbCat = (fbSnap && fbSnap.currentKanjiItem) ? 'kanji' : 'idea';

    try {
      const savedNick = localStorage.getItem(FB_NICK_KEY) || '';
      if (savedNick && !$('#fb-nick').value) $('#fb-nick').value = savedNick;
    } catch (e) {}

    const ctxBadge = $('#fb-ctx-badge');
    if (fbSnap && fbSnap.currentKanjiItem) {
      const it = fbSnap.currentKanjiItem;
      ctxBadge.textContent = '📍 自動診断スナップショット：' + it.id + '「' + it.k + '」(' + it.r + ') ｜ ' + fbSnap.screenLabel;
      ctxBadge.classList.remove('hidden');
    } else if (fbSnap) {
      ctxBadge.textContent = '📍 報告元の画面：' + fbSnap.screenLabel + '（' + fbSnap.levelLabel + '）';
      ctxBadge.classList.remove('hidden');
    } else {
      ctxBadge.classList.add('hidden');
    }

    const diag = buildFullDiag(fbSnap);
    $('#fb-diag-preview').textContent =
      'アプリ版: v' + (window.KF_APP_VER || '-') + '\n' +
      '画面: ' + diag.origin + '\n' +
      (diag.question ? '問題: ' + diag.question + '\n' : '') +
      '状態: ' + diag.stage + '\n' +
      '環境: ' + diag.env + ' / ' + diag.display + '\n' +
      '構成: ' + diag.health + '\n' +
      'エラー: ' + (diag.errors.length ? diag.errors.join(' | ') : 'なし');

    renderFbFormUI();
    renderFbRepliesBox();
    if (fbCachedReplies.length) {
      markRepliesRead(fbCachedReplies.map(r => r.commentId));
    }
    openModal('kf-feedback-modal');
    checkFeedbackReplies();
  }

  qfb.addEventListener('click', () => { tap(); openFeedbackModal(); });
  $('#btn-fb-close').addEventListener('click', () => { tap(); closeModal('kf-feedback-modal'); });

  $('#fb-cats').addEventListener('click', e => {
    const b = e.target.closest('.fb-cat');
    if (!b) return;
    tap();
    fbCat = b.dataset.cat;
    fbSyms.clear();
    renderFbFormUI();
  });

  $('#fb-syms').addEventListener('click', e => {
    const b = e.target.closest('.fb-chip');
    if (!b) return;
    tap();
    const s = b.dataset.sym;
    if (fbSyms.has(s)) fbSyms.delete(s);
    else fbSyms.add(s);
    b.classList.toggle('on', fbSyms.has(s));
  });

  $('#fb-text').addEventListener('input', e => {
    $('#fb-cnt').textContent = String((e.target.value || '').length);
  });

  $('#btn-fb-pick').addEventListener('click', () => { tap(); $('#fb-file').click(); });
  $('#fb-file').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const res = await compressFeedbackImage(file);
      fbImg = res;
      $('#fb-prev-img').src = res.dataUrl;
      $('#fb-prev-name').textContent = file.name ? file.name.slice(0, 24) : 'スクショ添付済み';
      $('#fb-prev-info').textContent = res.info + '（自動圧縮）';
      $('#fb-prev').classList.remove('hidden');
      $('#btn-fb-pick').textContent = '📷 別の画像に変更';
    } catch (err) {
      toast('⚠️ ' + (err.message || '画像の添付に失敗しました'));
      clearFbImage();
    }
  });
  $('#btn-fb-del').addEventListener('click', () => { tap(); clearFbImage(); });

  $('#fb-replies-box').addEventListener('click', e => {
    const b = e.target.closest('[data-reply-issue]');
    if (!b) return;
    tap();
    const num = Number(b.dataset.replyIssue);
    const tok = loadFbTokens().find(x => Number(x.number) === num);
    if (!tok) { toast('返信用の受付トークンが見つかりません'); return; }
    fbReplyTarget = tok;
    renderFbFormUI();
    $('#fb-text').focus();
  });

  $('#fb-reply-banner').addEventListener('click', e => {
    if (e.target.closest('#btn-fb-cancel-reply')) {
      tap();
      fbReplyTarget = null;
      renderFbFormUI();
    }
  });

  $('#btn-fb-send').addEventListener('click', async () => {
    if (fbSending) return;
    tap();
    const msg = ($('#fb-text').value || '').trim();
    const syms = [...fbSyms];
    const canSkip = !fbReplyTarget && (fbCat === 'bug' || fbCat === 'kanji') && syms.length > 0;
    if (!canSkip && msg.length < 2) {
      toast('内容を2文字以上で入力してください');
      return;
    }

    const btn = $('#btn-fb-send');
    fbSending = true; btn.disabled = true; btn.textContent = '送信中…';
    try {
      if (fbReplyTarget) {
        const res = await fetch(WORKER_BASE + '/feedback/reply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            app: APP_ID,
            number: fbReplyTarget.number,
            token: fbReplyTarget.token,
            message: msg,
            version: window.KF_APP_VER || 'unknown',
            image: fbImg ? fbImg.dataUrl : '',
            imageInfo: fbImg ? fbImg.info : ''
          })
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) {
          toast('⚠️ ' + (d.error || '返信の送信に失敗しました'));
          return;
        }
        $('#fb-text').value = '';
        $('#fb-cnt').textContent = '0';
        clearFbImage();
        fbReplyTarget = null;
        renderFbFormUI();
        toast('📮 開発者へ追加のお返事を送りました！');
        closeModal('kf-feedback-modal');
        return;
      }

      const nick = ($('#fb-nick').value || '').trim().slice(0, 16);
      try { if (nick) localStorage.setItem(FB_NICK_KEY, nick); } catch (e) {}

      const diag = buildFullDiag(fbSnap);
      const sum = App ? App.getSummary() : { mastered: 0, total: 465, streak: 0, bestCombo: 0 };
      const res = await fetch(WORKER_BASE + '/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app: APP_ID,
          category: fbCat,
          symptoms: syms,
          scene: diag.origin,
          message: msg,
          nick,
          version: window.KF_APP_VER || 'unknown',
          device: diag.env + ' / ' + diag.display,
          progress: '習得' + sum.mastered + '/' + sum.total + ' 連続' + sum.streak + '日 最大コンボ' + sum.bestCombo,
          image: fbImg ? fbImg.dataUrl : '',
          imageInfo: fbImg ? fbImg.info : '',
          diag
        })
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.ok) {
        toast('⚠️ ' + (d.error || '送信に失敗しました'));
        return;
      }
      if (d.number && d.fbToken) {
        saveFbToken(d.number, d.fbToken, msg.slice(0, 32) || (fbSnap && fbSnap.question) || '報告');
      }
      $('#fb-text').value = '';
      $('#fb-cnt').textContent = '0';
      fbSyms.clear();
      clearFbImage();
      toast('📮 報告を受け付けました（#' + (d.number || '') + '）！ありがとうございます');
      closeModal('kf-feedback-modal');
    } catch (e) {
      toast('⚠️ 通信エラー：ネット環境を確認してください');
    } finally {
      fbSending = false; btn.disabled = false; btn.textContent = '📮 送る！';
    }
  });

  setTimeout(checkFeedbackReplies, 2200);

  // =========================================================================
  // 5. 設定ハブモーダル（⚙️）
  // =========================================================================
  const settingsModal = document.createElement('div');
  settingsModal.className = 'modal-backdrop hidden';
  settingsModal.id = 'kf-settings-modal';
  settingsModal.innerHTML =
    '<div class="modal-card infra-card">' +
      '<button type="button" class="modal-close" id="btn-set-close" aria-label="とじる">✕</button>' +
      '<h2 class="infra-title">⚙️ 設定・バックアップ</h2>' +
      '<div class="set-list">' +
        '<label class="set-toggle"><span>🔊 効果音</span><input type="checkbox" id="chk-set-sfx" /></label>' +
        '<label class="set-toggle"><span>🗣️ 音声読み上げ</span><input type="checkbox" id="chk-set-speech" /></label>' +
        '<label class="set-toggle"><span>🛠️ 開発デバッグバー</span><input type="checkbox" id="chk-set-dev" /></label>' +
      '</div>' +
      '<div class="set-actions">' +
        '<button type="button" class="infra-btn green full" id="btn-set-cloud">☁️ 自動ログイン・クラウド保存・引継ぎ</button>' +
        '<button type="button" class="infra-btn full" id="btn-set-a2hs">📲 ホーム画面に追加（iPhone引継ぎガイド）</button>' +
        '<button type="button" class="infra-btn full" id="btn-set-feedback">💬 要望・不具合を送る／返信を見る</button>' +
        '<button type="button" class="infra-btn full" id="btn-set-update">🔄 アプリの更新を確認・再読み込み</button>' +
      '</div>' +
      '<div class="set-foot">' +
        '<span class="set-ver">カンジフロー v' + esc(window.KF_APP_VER || '-') + '（全' + (KD ? KD.ITEMS.length : 465) + '語）</span>' +
        '<button type="button" class="link-danger" id="btn-set-reset">学習記録をリセット</button>' +
      '</div>' +
      '<div class="set-credit">音声：VOICEVOX Nemo（標準アクセント対応）</div>' +
    '</div>';
  document.body.appendChild(settingsModal);
  wireBackdropClose('kf-settings-modal');

  function openSettingsModal() {
    const st = App ? App.getState() : { sfx: true, speech: true };
    $('#chk-set-sfx').checked = !!st.sfx;
    $('#chk-set-speech').checked = !!st.speech;
    $('#chk-set-dev').checked = isDevEnabled();
    syncBadges();
    openModal('kf-settings-modal');
  }

  $('#btn-open-settings').addEventListener('click', () => { tap(); openSettingsModal(); });
  $('#btn-set-close').addEventListener('click', () => { tap(); closeModal('kf-settings-modal'); });
  $('#chk-set-sfx').addEventListener('change', e => {
    if (App) App.setAudio(e.target.checked, App.getState().speech);
    if (e.target.checked) tap();
  });
  $('#chk-set-speech').addEventListener('change', e => {
    if (App) App.setAudio(App.getState().sfx, e.target.checked);
    tap();
  });
  $('#chk-set-dev').addEventListener('change', e => {
    tap();
    setDevEnabled(e.target.checked);
  });
  $('#btn-set-cloud').addEventListener('click', () => { tap(); closeModal('kf-settings-modal'); openCloudModal(); });
  $('#btn-set-a2hs').addEventListener('click', () => { tap(); closeModal('kf-settings-modal'); openA2hsModal(); });
  $('#btn-set-feedback').addEventListener('click', () => { tap(); closeModal('kf-settings-modal'); openFeedbackModal(); });
  $('#btn-set-update').addEventListener('click', async () => {
    tap();
    const has = await checkAppUpdate(true);
    if (has) {
      if (confirm('新しいバージョンが見つかりました！最新データを取得して再読み込みしますか？（学習記録は残ります）')) {
        execAppUpdateNow();
      }
    } else if (confirm('すでに最新版（v' + (window.KF_APP_VER || '') + '）です。キャッシュを破棄して強制再読み込みしますか？')) {
      execAppUpdateNow();
    }
  });
  $('#btn-set-reset').addEventListener('click', () => {
    tap();
    if (!confirm('習得履歴・最高コンボ・連続学習日数をすべてリセットしますか？')) return;
    if (!confirm('本当によろしいですか？（元に戻せません）')) return;
    if (App) App.resetProgress();
    closeModal('kf-settings-modal');
  });

  // =========================================================================
  // 6. 開発者専用デバッグバー（?dev=1 で有効化）
  // =========================================================================
  function initDevFlagFromUrl() {
    try {
      const sp = new URLSearchParams(location.search);
      if (sp.get('dev') === '1') localStorage.setItem(DEV_MODE_KEY, '1');
      else if (sp.get('dev') === '0') localStorage.removeItem(DEV_MODE_KEY);
    } catch (e) {}
  }
  initDevFlagFromUrl();

  function isDevEnabled() {
    try {
      const sp = new URLSearchParams(location.search);
      if (sp.get('dev') === '1') return true;
      if (sp.get('dev') === '0') return false;
      return localStorage.getItem(DEV_MODE_KEY) === '1';
    } catch (e) { return false; }
  }

  const devBar = document.createElement('div');
  devBar.id = 'kf-dev-bar';
  devBar.className = 'kf-dev-bar hidden';
  devBar.innerHTML =
    '<span class="dev-tag">🛠️ DEV</span>' +
    '<input id="dev-jump-in" class="dev-in" type="text" placeholder="ID/漢字 (例:k136, 向日葵)" />' +
    '<select id="dev-jump-mode" class="dev-sel" aria-label="モード">' +
      '<option value="read">読み</option>' +
      '<option value="mean">意味</option>' +
    '</select>' +
    '<button type="button" class="dev-btn" id="btn-dev-jump">▶ 出題</button>' +
    '<button type="button" class="dev-btn" id="btn-dev-result">🏆 リザルト</button>' +
    '<button type="button" class="dev-btn" id="btn-dev-all">📋 全465語</button>' +
    '<button type="button" class="dev-btn close" id="btn-dev-hide" aria-label="開発バーを閉じる">✕</button>';
  document.body.appendChild(devBar);

  const devListModal = document.createElement('div');
  devListModal.className = 'modal-backdrop hidden';
  devListModal.id = 'kf-dev-list-modal';
  devListModal.innerHTML =
    '<div class="modal-card infra-card dev-list-card">' +
      '<button type="button" class="modal-close" id="btn-dev-list-close" aria-label="とじる">✕</button>' +
      '<h2 class="infra-title">📋 全465語・誤読選択肢一覧チェック</h2>' +
      '<div class="dev-list-controls">' +
        '<input id="dev-list-q" class="infra-input" type="search" placeholder="ID・漢字・読み・誤読で検索…" />' +
        '<select id="dev-list-lv" class="infra-input dev-lv-sel" aria-label="レベル絞り込み"></select>' +
      '</div>' +
      '<div id="dev-list-count" class="infra-sub"></div>' +
      '<div id="dev-list-body" class="dev-list-body"></div>' +
    '</div>';
  document.body.appendChild(devListModal);
  wireBackdropClose('kf-dev-list-modal');

  function setDevEnabled(on) {
    try {
      if (on) localStorage.setItem(DEV_MODE_KEY, '1');
      else localStorage.removeItem(DEV_MODE_KEY);
    } catch (e) {}
    devBar.classList.toggle('hidden', !on);
    document.body.classList.toggle('dev-bar-on', !!on);
  }

  function renderDevList() {
    if (!KD) return;
    const q = ($('#dev-list-q').value || '').trim().toLowerCase();
    const lvFilter = $('#dev-list-lv').value || 'all';
    const items = KD.ITEMS.filter(it => {
      if (lvFilter !== 'all' && it.cat !== lvFilter) return false;
      if (!q) return true;
      const hay = (it.id + ' ' + it.k + ' ' + it.r + ' ' + (it.wrongs || []).join(' ') + ' ' + (it.syns || []).join(' ') + ' ' + it.m).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    $('#dev-list-count').textContent = '表示中：' + items.length + ' / ' + KD.ITEMS.length + ' 語（緑＝正答、赤＝誤読選択肢）';
    const lvMap = Object.create(null);
    KD.LEVELS.forEach(l => { lvMap[l.id] = l; });

    $('#dev-list-body').innerHTML = items.map(it => {
      const lv = lvMap[it.cat] || { badge: '', short: it.cat };
      const wrongs = Array.isArray(it.wrongs) ? it.wrongs : [];
      const syns = Array.isArray(it.syns) ? it.syns : [];
      const pitchTxt = typeof KD.formatPitch === 'function' ? KD.formatPitch(it) : it.r;
      return '<div class="dev-row">' +
        '<div class="dev-row-top">' +
          '<span class="dev-id">' + esc(it.id) + '</span>' +
          '<span class="dev-cat">' + lv.badge + ' ' + esc(lv.short) + '</span>' +
          '<strong class="dev-k">' + esc(it.k) + '</strong>' +
          '<span class="dev-acc">🎵 ' + esc(pitchTxt) + '</span>' +
          '<span class="dev-row-actions">' +
            '<button type="button" class="dev-speak-mini" data-speak-id="' + esc(it.id) + '" aria-label="音声を試聴">🔊</button>' +
            '<button type="button" class="dev-jump-mini" data-dev-jump="' + esc(it.id) + '">▶ 出題</button>' +
          '</span>' +
        '</div>' +
        '<div class="dev-choices">' +
          '<span class="dev-ch ok">◎ ' + esc(it.r) + '</span>' +
          wrongs.map(w => '<span class="dev-ch ng">✕ ' + esc(w) + '</span>').join('') +
        '</div>' +
        '<div class="dev-meta"><b>意味:</b> ' + esc(it.m) +
          (syns.length ? (' ／ <b>類語:</b> ' + esc(syns.join('・'))) : '') +
          ' ／ <b>例文:</b> ' + esc(it.e) + '</div>' +
      '</div>';
    }).join('');
  }

  function openDevListModal() {
    if (KD) {
      const sel = $('#dev-list-lv');
      if (sel && !sel.options.length) {
        const opts = [{ id: 'all', badge: '📚', short: '全レベル' }].concat(KD.LEVELS.filter(l => l.id !== 'mix'));
        sel.innerHTML = opts.map(l => '<option value="' + esc(l.id) + '">' + l.badge + ' ' + esc(l.short) + '</option>').join('');
      }
    }
    renderDevList();
    openModal('kf-dev-list-modal');
  }

  $('#btn-dev-jump').addEventListener('click', () => {
    tap();
    const q = ($('#dev-jump-in').value || '').trim();
    const mode = $('#dev-jump-mode').value || 'read';
    if (App) App.devJumpToKanji(q, mode);
  });
  $('#dev-jump-in').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('#btn-dev-jump').click();
    }
  });
  $('#btn-dev-result').addEventListener('click', () => {
    tap();
    if (App) App.devPreviewResult();
  });
  $('#btn-dev-all').addEventListener('click', () => {
    tap();
    openDevListModal();
  });
  $('#btn-dev-hide').addEventListener('click', () => {
    tap();
    setDevEnabled(false);
    toast('開発デバッグバーを非表示にしました');
  });
  $('#btn-dev-list-close').addEventListener('click', () => { tap(); closeModal('kf-dev-list-modal'); });
  $('#dev-list-q').addEventListener('input', renderDevList);
  $('#dev-list-lv').addEventListener('change', renderDevList);
  $('#dev-list-body').addEventListener('click', e => {
    const b = e.target.closest('[data-dev-jump]');
    if (!b) return;
    tap();
    closeModal('kf-dev-list-modal');
    if (App) App.devJumpToKanji(b.dataset.devJump, $('#dev-jump-mode').value || 'read');
  });

  if (isDevEnabled()) {
    devBar.classList.remove('hidden');
    document.body.classList.add('dev-bar-on');
  }

  window.KF_INFRA = {
    openCloudModal,
    openA2hsModal,
    openFeedbackModal,
    openSettingsModal,
    openDevListModal,
    checkAppUpdate,
    syncCloudNow,
    setDevEnabled
  };

  if (window.KF_LOADED) window.KF_LOADED.push('infra.js');
})();
