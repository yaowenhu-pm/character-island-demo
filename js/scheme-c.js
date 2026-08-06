/* ===== game-island/js/scheme-c.js =====
   方案 C · 群岛卡片 ARCHIPELAGO

   论点：不渲染世界，岛就只是一条记录的可视化。
   整页由 iOS 原生组件拼成 —— large title / section header / 横滑 row /
   分组列表 / chevron / 四 tab 毛玻璃底栏。每一处视觉都从 data.js 的字段直接推导：
     island.palette   → hero 渐变与全页主色
     island.terrain   → hero 上 6% 透明度的剪影水印
     island.art       → hero 立绘与 Other islands 的圆头像
     GI.CREATURES     → 12 只图鉴，解锁与否只看 island.creatures 里有没有
   所以角色从 3 个变成 3000 个，这一版唯一的变化是 Other islands 那段列表变长。 */
(function () {
  var GI = (window.GI = window.GI || {});

  /* ---------- 小工具 ---------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function el(tag, cls, html) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (html != null) d.innerHTML = html;
    return d;
  }

  /* 图鉴 12 只的固定顺序：与数值体系 v1.4 的命名表同序，不按解锁顺序排 */
  var CODEX_ORDER = [
    'scallop', 'coral', 'seahorse', 'dolphin', 'jellyfish', 'manta',
    'crab', 'squid', 'chimaera', 'lanternfish', 'spermwhale', 'moonpillar'
  ];

  /* 等级门槛梯子：index = 等级。规模化时这是一张全局表，不是一角色一份 */
  var LEVEL_AT = [0, 25, 60, 120, 260, 400, 700, 1100, 1700, 3200, 5200, 8000, 12000];

  function levelProgress(island) {
    var lv = Math.max(1, Math.min(12, island.level || 1));
    var base = LEVEL_AT[lv];
    var next = LEVEL_AT[lv + 1] || (base * 2);
    var pct = (island.meters - base) / (next - base) * 100;
    return {
      lv: lv,
      next: next,
      left: Math.max(0, next - island.meters),
      pct: Math.max(5, Math.min(100, Math.round(pct)))
    };
  }

  /* 一枚 CSS 画的 chevron，列表行右端统一用它 */
  function chev() { return '<i class="sc-chev"></i>'; }

  function lockSvg() {
    return '<span class="sc-lock"><svg viewBox="0 0 12 12">' +
      '<rect x="2.2" y="5.2" width="7.6" height="5.4" rx="1.4"></rect>' +
      '<path d="M4 5.2V3.9a2 2 0 0 1 4 0v1.3"></path></svg></span>';
  }

  /* tab bar 的四枚图标：纯 stroke SVG，不用 emoji */
  var TAB_ICON = {
    home: '<path d="M3 10.6 12 3.2l9 7.4V20a1 1 0 0 1-1 1h-4.6v-6H8.6v6H4a1 1 0 0 1-1-1z"></path>',
    chats: '<path d="M20.5 11.7a7.7 7.7 0 0 1-11.2 6.9L4.2 20l1.5-4.6a7.7 7.7 0 1 1 14.8-3.7z"></path>',
    islands: '<path d="M6.2 14.6C7.5 9.5 9.9 7.2 12 7.2s4.5 2.3 5.8 7.4"></path>' +
             '<path d="M12 7.2V3.6"></path>' +
             '<path d="M2.6 18.1c2.35 0 2.35 2 4.7 2s2.35-2 4.7-2 2.35 2 4.7 2 2.35-2 4.7-2"></path>',
    my: '<circle cx="12" cy="8.2" r="3.9"></circle>' +
        '<path d="M4.3 20.4c0-3.4 3.4-5.3 7.7-5.3s7.7 1.9 7.7 5.3"></path>'
  };

  /* ---------- 注册 ---------- */
  GI.SCHEMES = GI.SCHEMES || [];
  GI.SCHEMES.push({
    id: 'c',
    kind: 'flat',
    name: '群岛卡片',
    en: 'ARCHIPELAGO',
    desc: '不渲染世界，只用 iOS 原生组件排。岛是一张卡，几千座岛也只是一个列表。上线最快，最能规模化。',
    entry: '底部新增第四个 tab：Islands',
    facts: [
      ['单角色美术', '低 · 复用立绘 + 自动取色', 'hi'],
      ['可自动生成度', '极高 · 全字段可脚本产出', 'hi'],
      ['iOS 实现', 'SwiftUI List / 原生控件', 'hi']
    ],

    mount: function (root, island, phone) {
      var pal = island.island.palette;
      var band = GI.BANDS[island.band];
      var terr = GI.TERRAINS[island.island.terrain] || GI.TERRAINS.lagoon;
      var prog = levelProgress(island);

      root.classList.add('sc-root');
      root.style.setProperty('--sc-accent', pal.accent + '4d');

      /* 底色层 */
      root.appendChild(el('div', 'sc-bg'));

      /* ---------- 导航条 ---------- */
      var nav = el('div', 'sc-nav',
        '<div class="sc-nav-t">Islands</div>' +
        '<span class="bub-pill" data-role="wallet">🫧 <b>' + island.bubbles + '</b></span>');
      root.appendChild(nav);
      var walletEl = nav.querySelector('[data-role="wallet"] b');
      nav.querySelector('[data-role="wallet"]').onclick = function () {
        GI.toast(phone, '气泡钱包与聊天页共用同一枚，岛上赚的直接能用');
      };

      /* ---------- 滚动区 ---------- */
      var sc = el('div', 'pg-scroll sc-scroll');
      root.appendChild(sc);

      /* 滚动监听只挂在 .pg-scroll 上，root 一清空就随元素一起走 */
      sc.addEventListener('scroll', function () {
        nav.classList.toggle('on', sc.scrollTop > 42);
      });

      /* ---------- large title ---------- */
      sc.appendChild(el('div', 'sc-large',
        '<h1>Islands</h1>' +
        '<p>' + GI.ISLANDS.length + ' 座已开启 · 同一套引擎，同一份记录结构</p>'));

      /* ---------- 2. Hero 卡 ---------- */
      var hero = el('div', 'sc-hero');
      hero.innerHTML =
        '<div class="sc-hero-bg" style="background:' +
          'linear-gradient(158deg, ' + pal.accent + '66 0%, ' + pal.water + 'e6 52%, rgba(12,12,20,.94) 100%)' +
        '"></div>' +
        '<svg class="sc-hero-terr" viewBox="0 0 300 160" preserveAspectRatio="none">' +
          '<path d="' + terr.silhouette + '"></path></svg>' +
        '<img class="sc-hero-art" src="' + esc(island.art) + '" alt="">' +
        '<div class="sc-hero-in">' +
          '<div class="sc-hero-top">' +
            '<span class="band-chip band-' + island.band + '">' + band.name + '</span>' +
            '<span class="sc-hero-meta">' + island.meters + 'm together</span>' +
          '</div>' +
          '<div class="sc-hero-n">' + esc(island.island.name) + '</div>' +
          '<div class="sc-hero-zh">' + esc(island.island.zh) + ' · ' + esc(band.zh) + ' · ' + esc(band.hour) + '</div>' +
          '<div class="sc-hero-line">' + esc(island.island.line) + '</div>' +
        '</div>' +
        '<div class="sc-prog-row">' +
          '<span class="sc-prog-t">Lv.' + prog.lv + '</span>' +
          '<span class="sc-prog"><i style="width:' + prog.pct + '%"></i></span>' +
          '<span class="sc-prog-t">还差 ' + prog.left + 'm</span>' +
        '</div>';
      hero.onclick = function () {
        GI.toast(phone, esc(island.island.weatherNote));
      };
      sc.appendChild(hero);

      /* Dive Buddy：与 A / B 两版共用同一枚系统条 */
      sc.appendChild(el('div', 'buddy sc-buddy',
        '<div class="buddy-av">🫧</div>' +
        '<div class="buddy-tx"><span class="buddy-tag">DIVE BUDDY</span>' + esc(island.buddyLine) + '</div>'));

      /* ---------- section header 生成器 ---------- */
      function section(title, sub, right, onRight) {
        var s = el('div', 'sc-sec');
        var h = el('div', 'sc-sechead',
          '<span class="sc-sechead-t">' + title + '</span>' +
          (sub ? '<span class="sc-sechead-sub">' + sub + '</span>' : '') +
          (right ? '<button class="sc-seeall">' + right + chev() + '</button>' : ''));
        s.appendChild(h);
        if (right && onRight) h.querySelector('.sc-seeall').onclick = onRight;
        sc.appendChild(s);
        return s;
      }

      /* ---------- 3. Today on the island ---------- */
      var secToday = section('Today on the island', '', 'See all', function () {
        GI.toast(phone, '全部玩法按引擎归类，同一批引擎服务所有角色');
      });
      var hs = el('div', 'sc-hs');
      island.games.forEach(function (g) {
        var eng = GI.ENGINES[g.engine] || { name: g.engine };
        var c = el('div', 'sc-gcard',
          '<span class="sc-eng">' + esc(eng.name) + '</span>' +
          '<div class="sc-gname">' + esc(g.name) + '</div>' +
          '<div class="sc-gzh">' + esc(g.zh) + '</div>' +
          '<div class="sc-gmeta">' + g.min + ' min · +' + g.reward + ' 🫧</div>' +
          '<div class="sc-gblurb">' + esc(g.blurb) + '</div>' +
          '<button class="sc-play">Play</button>');
        c.querySelector('.sc-play').onclick = function () {
          GI.play(phone, island, g, function (reward) {
            island.bubbles += reward;
            walletEl.textContent = island.bubbles;
          });
        };
        hs.appendChild(c);
      });
      secToday.appendChild(hs);

      /* ---------- 4. Codex 图鉴 ---------- */
      var met = {};
      island.creatures.forEach(function (k) { met[k] = true; });
      var secCodex = section('Codex', '图鉴', String(island.creatures.length) + ' / 12', function () {
        GI.toast(phone, '图鉴与下潜系统同一份数据，岛上只是它的陈列面');
      });
      var chs = el('div', 'sc-hs');
      CODEX_ORDER.forEach(function (k) {
        var cr = GI.CREATURES[k];
        if (!cr) return;
        var on = !!met[k];
        var c = el('div', 'sc-cre ' + (on ? 'on' : 'off'),
          '<div class="sc-cre-o"><span class="sc-cre-g">' + cr.glyph + '</span>' +
            (on ? '' : lockSvg()) + '</div>' +
          '<div class="sc-cre-l">' + esc(cr.zh) + '</div>');
        c.onclick = function () {
          GI.toast(phone, on
            ? cr.label + ' · ' + cr.zh + ' 已在 ' + island.island.zh + ' 遇到'
            : cr.zh + ' 还没出现，深度不够');
        };
        chs.appendChild(c);
      });
      secCodex.appendChild(chs);
      secCodex.appendChild(el('div', 'sc-cre-foot',
        '12 只里已经遇到 ' + island.creatures.length + ' 只'));

      /* ---------- 5. Keepsakes ---------- */
      var secKeep = section('Keepsakes', '纪念物', '', null);
      var kg = el('div', 'sc-group');
      island.keepsakes.forEach(function (k) {
        var r = el('div', 'sc-row',
          '<div class="sc-row-g">' + esc(k.glyph) + '</div>' +
          '<div class="sc-row-b"><div class="sc-row-t">' + esc(k.title) + '</div>' +
            '<div class="sc-row-s">来自 ' + esc(island.name) + ' · 可在聊天里再放一次</div></div>' +
          '<span class="sc-row-a">Replay</span>' + chev());
        r.onclick = function () {
          GI.toast(phone, '重放：' + k.title);
        };
        kg.appendChild(r);
      });
      secKeep.appendChild(kg);

      /* ---------- 6. Landmarks 2×2 ---------- */
      var secLm = section('Landmarks', '岛上的四处', '', null);
      var grid = el('div', 'sc-grid');
      island.props.forEach(function (p) {
        var g = null;
        if (p.game) {
          for (var i = 0; i < island.games.length; i++) {
            if (island.games[i].id === p.game) { g = island.games[i]; break; }
          }
        }
        var card = el('div', 'sc-lm' + (g ? '' : ' mute'),
          '<div class="sc-lm-e">' + p.emoji + '</div>' +
          '<div class="sc-lm-t">' + esc(p.label) + '</div>' +
          '<div class="sc-lm-z">' + esc(p.zh) + '</div>' +
          (g
            ? '<div class="sc-lm-p">开始 ' + esc(g.name) + chev() + '</div>'
            : '<div class="sc-lm-n">' + esc(p.note || '今天没什么动静') + '</div>'));
        card.onclick = function () {
          if (!g) { GI.toast(phone, p.note || '这处今天没什么动静'); return; }
          GI.play(phone, island, g, function (reward) {
            island.bubbles += reward;
            walletEl.textContent = island.bubbles;
          });
        };
        grid.appendChild(card);
      });
      secLm.appendChild(grid);

      /* ---------- 7. Other islands：规模化就体现在这一段 ---------- */
      var others = GI.ISLANDS.filter(function (o) { return o.id !== island.id; });
      var secOther = section('Other islands', '你还有 ' + others.length + ' 座', '', null);
      var og = el('div', 'sc-group');
      others.forEach(function (o) {
        var ob = GI.BANDS[o.band];
        var r = el('div', 'sc-row',
          '<span class="sc-av"><img src="' + esc(o.art) + '" alt=""></span>' +
          '<div class="sc-row-b"><div class="sc-row-t">' + esc(o.island.name) + '</div>' +
            '<div class="sc-row-s">' + esc(o.name) + ' · ' + esc(o.role) + ' · ' + esc(o.drama) + '</div></div>' +
          '<span class="band-chip band-' + o.band + '">' + ob.name + '</span>' + chev());
        r.onclick = function () {
          GI.toast(phone, '进入 ' + o.island.zh + '（评审台请用顶部角色切换）');
        };
        og.appendChild(r);
      });
      /* 占位行：同一个列表，角色再多也只是行数变化 */
      og.appendChild(el('div', 'sc-row mute sc-ghost',
        '<span class="sc-ghost-o"><i></i></span>' +
        '<div class="sc-row-b"><div class="sc-row-t">还有 47 座岛正在生成</div>' +
          '<div class="sc-row-s">配色取自立绘，地形套模板，玩法接现成引擎</div></div>'));
      secOther.appendChild(og);

      /* ---------- 8. 四 tab 底栏 ---------- */
      var TABS = [
        { k: 'home', label: 'Home' },
        { k: 'chats', label: 'Chats' },
        { k: 'islands', label: 'Islands', on: true },
        { k: 'my', label: 'My' }
      ];
      var bar = el('div', 'sc-tabbar');
      TABS.forEach(function (t) {
        var b = el('button', 'sc-tab' + (t.on ? ' on' : ''),
          '<svg viewBox="0 0 24 24">' + TAB_ICON[t.k] + '</svg>' +
          '<span>' + t.label + '</span>' +
          (t.on ? '<em class="sc-tab-new">NEW</em>' : ''));
        b.onclick = function () {
          GI.toast(phone, t.on
            ? '你已经在 Islands 里了'
            : '这一版的结构差异就在这里：岛是独立的第三个 tab，' + t.label + ' 保持原样');
        };
        bar.appendChild(b);
      });
      root.appendChild(bar);
    }
  });
})();
