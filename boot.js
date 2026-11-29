// File: boot.js
// カンジフロー：起動時エラー捕捉＆ファイル読み込みチェッカー
window.KF_APP_VER = '20261129b';
window.KF_LOADED = [];
window.KF_ERR_LOG = [];
window.KF_FILES = ['kanji_data.js', 'sound.js', 'app.js', 'infra.js'];

window.KF_pushErr = function (msg) {
  try {
    var s = String(msg || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (!s) return;
    if (window.KF_ERR_LOG.length && window.KF_ERR_LOG[window.KF_ERR_LOG.length - 1].m === s) return;
    window.KF_ERR_LOG.push({ t: Date.now(), m: s });
    if (window.KF_ERR_LOG.length > 12) window.KF_ERR_LOG.shift();
  } catch (e) {}
};

window.KF_bootErr = function (msg) {
  window.KF_pushErr(msg);
  try {
    document.documentElement.classList.remove('kf-booting');
    var box = document.getElementById('kf-boot-err');
    if (!box) {
      box = document.createElement('div');
      box.id = 'kf-boot-err';
      box.className = 'kf-boot-err';
      box.setAttribute('role', 'alert');
      var host = document.getElementById('app') || document.body;
      if (host) host.insertBefore(box, host.firstChild);
    }
    if (box && box.querySelectorAll('p').length < 4) {
      var p = document.createElement('p');
      p.textContent = msg;
      box.appendChild(p);
    }
  } catch (e) {}
};

window.addEventListener('error', function (e) {
  var msg = (e && e.message) || '不明なエラー';
  if (/^Script error\.?$/i.test(msg)) {
    window.KF_bootErr('エラー：スクリプトの読み込みに失敗しました。通信状況を確認して再読み込みしてください。');
    return;
  }
  var file = e && e.filename ? e.filename.split('/').pop().split('?')[0] : '';
  var where = file ? '（' + file + ' の ' + e.lineno + '行目）' : '';
  window.KF_bootErr('エラー：' + msg + where);
});

window.addEventListener('unhandledrejection', function (e) {
  var r = e && e.reason;
  var msg = (r && r.message) ? r.message : String(r || 'Promise rejection');
  window.KF_pushErr('Promiseエラー：' + msg);
});
