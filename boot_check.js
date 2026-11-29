// File: boot_check.js
// 全スクリプトの読み込み完了を検証し、未読込ファイルがあれば起動エラーを表示する
(function () {
  var files = window.KF_FILES || [];
  var loaded = window.KF_LOADED || [];
  var miss = files.filter(function (f) { return loaded.indexOf(f) < 0; });
  if (miss.length) {
    window.KF_bootErr('読み込めなかったファイル：' + miss.join(', ') + '（通信状況を確認し、再読み込みしてください）');
  }
  document.documentElement.classList.remove('kf-booting');
})();
