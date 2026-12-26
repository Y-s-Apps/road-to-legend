// ほかのページの中（iframe）に入れて開かれたときの備え。だまして押させる使い方（クリックジャッキング）を防ぐ。
// 本来は frame-ancestors というヘッダーで止めるものだが、GitHub Pages ではヘッダーを足せず、meta タグにも書けない。出荷版の boot.js の先頭に入る。
// 印が付いているあいだは、css/fonts.css の次に入る出荷版だけのきまり（deploy/frame.css）が、画面を隠して、押せなくする。
if (window.top !== window.self) document.documentElement.setAttribute('data-framed', '');

// 起動の見張り。電波が弱くて本体を読めなかったときや、ブラウザが古くて動かないときに、「読み込み中…」のまま固まらず、わけと次にすることを出す。
// 本体（js/main.js）が動かないときのためのものなので、モジュールにせず、古い書き方だけで書く。
(function () {
  var SLOW = 20000; // これだけ待っても始まらなければ、読み直しを案内する（ms）。読みこみは続ける
  var root = document.documentElement;
  var shown = false;

  function show(text) {
    var app = document.getElementById('app');
    if (shown || root.getAttribute('data-ready') || !app) return;
    shown = true;
    var box = document.createElement('div');
    box.className = 'boot';
    var p = document.createElement('p');
    p.appendChild(document.createTextNode(text));
    var again = document.createElement('button');
    again.className = 'btn primary';
    again.appendChild(document.createTextNode('読み直す'));
    again.addEventListener('click', function () { location.reload(); });
    box.appendChild(p);
    box.appendChild(again);
    app.textContent = '';
    app.appendChild(box);
  }

  // 本体や、本体が使う部品を1つでも読めないと、script に error が届く（上へは伝わらないので、下りで受ける）。読めても動かせないときは window に届く
  window.addEventListener('error', function (e) {
    if (e.target && e.target.tagName === 'SCRIPT') show('ゲームを読みこめませんでした。電波のよい所で、読み直してください。');
    else if (!e.target || e.target === window) show('このブラウザでは動かせませんでした。iPhone は iOS 16.4 以降で遊べます。新しくしても直らないときは、読み直してください。');
  }, true);
  setTimeout(function () { show('読みこみに時間がかかっています。このまま待つか、電波のよい所で読み直してください。'); }, SLOW);
}());
