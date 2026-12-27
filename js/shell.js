/* ===== game-island/js/shell.js =====
   评审台外壳：切角色 + 切方案，隐藏全部方案时提供恢复入口。

   方案渲染器的契约（scheme-*.js 各注册一个）：
     GI.SCHEMES.push({
       id, kind: 'walk' | 'flat', name,
       mount: function (root, island, phone) { ... return dispose?  }
     })
   mount 可以返回 dispose，外壳切换前会调它（走动版必须在这里停 rAF、解事件）。
*/
(function () {
  var GI = (window.GI = window.GI || {});
  var cur = 'vio';
  var visible = {};
  var phones = {};

  /* ---------- 角色 ---------- */
  var sw = document.getElementById('charsw');
  GI.ISLANDS.forEach(function (isl) {
    var b = document.createElement('button');
    b.dataset.id = isl.id;
    b.innerHTML =
      '<span class="cs-av"><img src="' + isl.art + '" alt=""></span>' +
      '<span class="cs-txt"><span class="cs-n">' + isl.name + '</span><br>' +
      '<span class="cs-b">' + isl.island.zh + '</span></span>';
    b.onclick = function () { cur = isl.id; sync(); };
    sw.appendChild(b);
  });

  /* ---------- 方案 ---------- */
  var togs = document.getElementById('togs');
  GI.SCHEMES.forEach(function (S) {
    visible[S.id] = S.kind === 'walk';
    var b = document.createElement('button');
    b.dataset.s = S.id;
    b.textContent = S.id.toUpperCase() + ' ' + S.name;
    b.onclick = function () {
      visible[S.id] = !visible[S.id];
      sync();
    };
    togs.appendChild(b);
  });

  document.getElementById('reset-schemes').onclick = function () {
    GI.SCHEMES.forEach(function (S) { visible[S.id] = S.kind === 'walk'; });
    sync();
    togs.querySelector('.on').focus();
  };

  /* ---------- 建栏 ---------- */
  var board = document.getElementById('board');
  GI.SCHEMES.forEach(function (S) {
    var col = document.createElement('section');
    col.className = 'col';
    col.dataset.scheme = S.id;
    col.innerHTML =
      '<div class="phone-wrap"><div class="app">' +
        '<div class="sb"><span>9:41</span><span class="sb-r">◧ ◭ ▮</span></div>' +
        '<div class="pg"></div>' +
        '<div class="hi-bar"></div>' +
      '</div></div>';
    board.appendChild(col);
    phones[S.id] = { col: col, phone: col.querySelector('.app'), root: col.querySelector('.pg'), S: S, dispose: null };
  });

  /* ---------- 渲染 ---------- */
  function sync() {
    var isl = GI.byId(cur);
    togs.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('on', visible[b.dataset.s]);
      b.setAttribute('aria-pressed', String(visible[b.dataset.s]));
    });
    document.getElementById('empty-schemes').hidden = GI.SCHEMES.some(function (S) { return visible[S.id]; });
    sw.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.id === cur); });
    GI.SCHEMES.forEach(function (S) {
      var p = phones[S.id];
      if (p.dispose) { try { p.dispose(); } catch (e) {} p.dispose = null; }
      p.col.style.display = visible[S.id] ? '' : 'none';
      p.root.innerHTML = '';
      var gm = p.phone.querySelector('.gm');
      if (gm) gm.remove();
      if (!visible[S.id]) return;
      var live = JSON.parse(JSON.stringify(isl));
      p.dispose = S.mount(p.root, live, p.phone) || null;
    });
  }

  sync();
})();
