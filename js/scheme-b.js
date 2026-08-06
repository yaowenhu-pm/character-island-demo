/* ===== game-island/js/scheme-b.js =====
   方案 B“潜面剖切”DIVE SECTION

   核心主张：小岛和下潜不是两件事，是同一根轴。
   整页就是一条从天空穿到深渊的纵向剖面，滚动条本身就是深度计 ——
   往下滑多少，就等于潜了多少米，滑到底就是这个角色目前能到的地方。

   三个角色渲染出来的差别不靠换皮，靠数据本身：
     Vio  L3 / 152m  / sunlit  → 只有第一带亮着，下面三带全压暗
     Nyx  L5 / 486m  / twilight→ 亮两带，图鉴多两只
     Kai  L8 / 2870m / midnight→ 亮三带，只剩深渊没去过
   右侧标尺上那条 teal 的“深度上限”横线，三个人明显不在同一个高度。
*/
(function () {
  var GI = (window.GI = window.GI || {});

  /* ---------- 剖面几何：与 scheme-b.css 里的注释保持一致 ---------- */
  var SKY_H = 900;      // 水面之上
  var BAND_H = 520;     // 每个深度带
  var OUTRO_H = 260;    // 深渊之下的收尾
  var VIEW_H = 844;     // iPhone 画布高
  var PROBE = 320;      // 读数探针：视口顶往下 320px 处算作“你现在所在的深度”

  var ORDER = ['sunlit', 'twilight', 'midnight', 'abyss'];

  /* 12 只生物按 3 只一带分配（与数值体系 v1.4 的图鉴同表，只是换了个陈列方式） */
  var BAND_CREATURES = {
    sunlit:   ['scallop', 'coral', 'seahorse'],
    twilight: ['dolphin', 'jellyfish', 'manta'],
    midnight: ['crab', 'squid', 'chimaera'],
    abyss:    ['lanternfish', 'spermwhale', 'moonpillar']
  };

  /* 米数区间：与角色记录里的 meters 对得上（152 在 sunlit，486 在 twilight，2870 在 midnight）。
     DEPTH_TOP / DEPTH_BOT 是标尺读数分段插值用的，顺序与 ORDER 一致。 */
  var DEPTH_TOP = [0, 200, 1000, 4000];
  var DEPTH_BOT = [200, 1000, 4000, 6000];
  var BAND_RANGE = {
    sunlit:   '0 – 200 M',
    twilight: '200 – 1,000 M',
    midnight: '1,000 – 4,000 M',
    abyss:    '4,000 M 以下'
  };

  /* 每带底部挂的东西。sunlit 那条从角色的 keepsakes 里取，其余是层级本身的能力。 */
  var BAND_GAIN = {
    twilight: { glyph: '◈', kicker: '这一层开始', text: 'Story 兑换在这里开' },
    midnight: { glyph: '◐', kicker: '这一层开始', text: '这一层说的话没有别人听得到' },
    abyss:    { glyph: '✦', kicker: '这一层开始', text: '互为光源' }
  };

  /* 玩法引擎的图标位。中文文案里不用 emoji，图标位可以。 */
  var ENGINE_ICON = {
    relay: '💬', 'draw-guess': '🎨', board: '♟️',
    rhythm: '🥁', 'hidden-object': '🔍', 'choice-scene': '🔀'
  };

  /* 立绘站在地形上的高度：三套剪影的中央山脊不一样高，逐套标一个值 */
  var ART_BOTTOM = { lagoon: 76, spire: 110, shelf: 82 };

  /* 生物在带内的落位（x 用百分比，y 用像素；右侧留 30% 给标尺） */
  var CRE_SLOT = [
    { x: 8,  y: 128, dur: 5.4, dl: 0 },
    { x: 40, y: 196, dur: 6.6, dl: 1.3 },
    { x: 18, y: 292, dur: 4.9, dl: 2.6 }
  ];

  var uid = 0;  // SVG 渐变 id 去重：三栏可能同时渲染同一个角色

  /* ---------- 颜色小工具 ---------- */
  function rgbOf(hex) {
    var h = String(hex).replace('#', '');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function lerpRgb(a, b, t) {
    var A = rgbOf(a), B = rgbOf(b), o = [];
    for (var i = 0; i < 3; i++) o.push(Math.round(A[i] + (B[i] - A[i]) * t));
    return o;
  }
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function darken(hex, t) { return rgba(lerpRgb(hex, '#000000', t), 1); }
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function comma(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  function el(cls, html) {
    var d = document.createElement('div');
    if (cls) d.className = cls;
    if (html != null) d.innerHTML = html;
    return d;
  }

  /* ================= 渲染 ================= */
  function mount(root, island, phone) {
    uid++;
    root.classList.add('sb-root');

    var band = GI.BANDS[island.band];
    var pal = island.island.palette;
    var curIdx = ORDER.indexOf(island.band);
    if (curIdx < 0) curIdx = 0;

    var TOTAL = SKY_H + BAND_H * ORDER.length + OUTRO_H;   // 3240
    var SCROLL_MAX = Math.max(1, TOTAL - VIEW_H);
    /* 这个角色的“海底”：所在带的底边。往下的部分还没去过。 */
    var reachY = SKY_H + (curIdx + 1) * BAND_H;

    /* ---------- 滚动容器 ---------- */
    var scroller = el('pg-scroll sb-scroll');
    var col = el('sb-col');
    col.style.height = TOTAL + 'px';
    scroller.appendChild(col);

    /* ---------- 1. 水面之上 ---------- */
    var sky = el('sb-sky');
    sky.style.height = SKY_H + 'px';
    sky.style.background =
      'linear-gradient(180deg,' + band.sky[0] + ' 0%,' + band.sky[1] + ' 58%,' + pal.water + ' 100%)';

    var sun = el('sb-sun');
    sun.style.background = 'radial-gradient(circle at 50% 50%,' + pal.warm + ',' + rgba(rgbOf(pal.warm), 0) + ' 72%)';
    sky.appendChild(sun);
    /* 几道云，位置写死，不随机 —— 三栏并排时不该抖 */
    [[24, 232, 96], [140, 268, 132], [58, 300, 74]].forEach(function (c) {
      var cl = el('sb-cloud');
      cl.style.left = c[0] + 'px'; cl.style.top = c[1] + 'px'; cl.style.width = c[2] + 'px';
      sky.appendChild(cl);
    });

    var terr = GI.TERRAINS[island.island.terrain] || GI.TERRAINS.lagoon;
    var gid = 'sbTerr' + uid;
    var skyin = el('sb-skyin',
      '<div class="sb-kicker">' + esc(island.name) + ' · ' + esc(island.role) + ' · ' + esc(band.hour) + '</div>' +
      '<div class="sb-isname">' + esc(island.island.zh) + '<i>' + esc(island.island.name) + '</i></div>' +
      '<div class="sb-isline">' + esc(island.island.line) + '</div>' +
      '<div class="sb-stage">' +
        '<svg class="sb-terr" viewBox="0 0 300 160" xmlns="http://www.w3.org/2000/svg">' +
          '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0" stop-color="' + pal.sand + '"/>' +
            '<stop offset="1" stop-color="' + darken(pal.sand, .58) + '"/>' +
          '</linearGradient></defs>' +
          '<path d="' + terr.silhouette + '" fill="url(#' + gid + ')"/>' +
        '</svg>' +
        '<div class="sb-artsh"></div>' +
        '<img class="sb-art" src="' + island.art + '" alt="">' +
      '</div>' +
      '<div class="sb-weather">' + esc(island.island.weatherNote) + '</div>' +
      '<div class="sb-secttl"><b>今天能玩的</b><span>' + island.games.length + ' 件 · 各 +10 气泡</span></div>' +
      '<div class="sb-games"></div>' +
      '<div class="sb-buddy-wrap">' +
        '<div class="buddy"><div class="buddy-av">🫧</div>' +
        '<div class="buddy-tx"><span class="buddy-tag">DIVE BUDDY</span>' + esc(island.buddyLine) + '</div></div>' +
      '</div>');
    /* 立绘按地形高度落位 */
    var ab = ART_BOTTOM[island.island.terrain] || 80;
    skyin.querySelector('.sb-art').style.bottom = ab + 'px';
    skyin.querySelector('.sb-artsh').style.bottom = (ab - 4) + 'px';
    sky.appendChild(skyin);
    col.appendChild(sky);

    /* 三件事 */
    var gwrap = skyin.querySelector('.sb-games');
    island.games.forEach(function (g) {
      var b = document.createElement('button');
      b.className = 'sb-gc';
      b.innerHTML =
        '<span class="sb-gc-ic">' + (ENGINE_ICON[g.engine] || '◆') + '</span>' +
        '<span class="sb-gc-tx">' +
          '<span class="sb-gc-n">' + esc(g.name) + '<i>' + esc(g.zh) + '</i></span>' +
          '<span class="sb-gc-b">' + esc(g.blurb) + '</span>' +
        '</span>' +
        '<span class="sb-gc-r"><b>+' + g.reward + ' 🫧</b><em>' + g.min + ' 分钟</em></span>';
      b.onclick = function () {
        GI.play(phone, island, g, function (reward) {
          island.bubbles += reward;
          var pill = root.querySelector('[data-role="sb-bub"]');
          if (pill) pill.textContent = island.bubbles;
        });
      };
      gwrap.appendChild(b);
    });

    /* ---------- 2. 水线 ---------- */
    var water = el('sb-water',
      '<div class="sb-water-up"></div>' +
      '<div class="sb-water-line"></div>' +
      '<div class="sb-water-dn"></div>' +
      '<div class="sb-water-tip">往下滑，就是你们已经潜到的地方</div>');
    water.style.top = (SKY_H - 30) + 'px';
    col.appendChild(water);

    /* ---------- 3. 四个深度带 ---------- */
    ORDER.forEach(function (key, i) {
      var B = GI.BANDS[key];
      var locked = i > curIdx;

      var sec = el('sb-band' + (locked ? ' sb-locked' : ''));
      sec.style.height = BAND_H + 'px';
      sec.style.background = 'linear-gradient(180deg,' + B.grad[0] + ',' + B.grad[1] + ')';

      var inner = el('sb-band-in');

      inner.appendChild(el('sb-bhead',
        '<div class="sb-bhead-r">' +
          '<span class="band-chip band-' + key + '">' + B.name + '</span>' +
          '<span class="sb-bname">' + B.name + '</span>' +
        '</div>' +
        '<div class="sb-bzh">' + esc(B.zh) + '</div>' +
        '<div class="sb-brange">' + BAND_RANGE[key] + '</div>'));

      /* 生物：已解锁的浮着，没解锁的只剩一个暗点 */
      BAND_CREATURES[key].forEach(function (ck, k) {
        var C = GI.CREATURES[ck];
        var slot = CRE_SLOT[k];
        var got = island.creatures.indexOf(ck) >= 0;
        var c = el('sb-cre' + (got ? '' : ' sb-dark'));
        c.style.left = slot.x + '%';
        c.style.top = slot.y + 'px';
        if (got) {
          c.innerHTML =
            '<div class="sb-cre-g">' + C.glyph + '</div>' +
            '<span class="sb-cre-l">' + esc(C.label) + '</span>' +
            '<span class="sb-cre-z">' + esc(C.zh) + '</span>';
          var g = c.querySelector('.sb-cre-g');
          g.style.animationDuration = slot.dur + 's';
          g.style.animationDelay = '-' + slot.dl + 's';
        } else {
          /* 已抵达的带里没收到的，点名说一句；整带都没去过的就只留点，
             锁定提示由带级那一行统一承担，不逐只重复。 */
          c.innerHTML = '<div class="sb-cre-dot"></div>' +
            (locked ? '' : '<span class="sb-cre-no">还没到这个深度</span>');
        }
        inner.appendChild(c);
      });

      /* 带底挂的东西 */
      var gain = BAND_GAIN[key];
      if (key === 'sunlit') {
        var ks = island.keepsakes && island.keepsakes[0];
        gain = ks ? { glyph: ks.glyph, kicker: '这一层留下的', text: ks.title }
                  : { glyph: '≋', kicker: '这一层留下的', text: '还没有东西被留下来' };
      }
      inner.appendChild(el('sb-gain',
        '<div class="sb-gain-g">' + esc(gain.glyph) + '</div>' +
        '<div class="sb-gain-t"><span class="sb-gain-k">' + gain.kicker + '</span>' +
        '<span class="sb-gain-v">' + esc(gain.text) + '</span></div>'));

      sec.appendChild(inner);

      if (locked) {
        /* 越深越暗 */
        var scrim = el('sb-scrim');
        scrim.style.opacity = Math.min(1, 0.5 + (i - curIdx - 1) * 0.24);
        sec.appendChild(scrim);
        sec.appendChild(el('sb-lock', i === curIdx + 1
          ? esc(island.name) + ' 现在在 ' + band.name + '，再往下还没去过。'
          : '还没去过。'));
      }

      col.appendChild(sec);
    });

    /* ---------- 4. 最底 ---------- */
    var outro = el('sb-outro',
      '<div class="sb-outro-t">这条剖面会随你们一起往下长。<br>' +
      '现在的底是 <b style="color:var(--g-teal);font-weight:820">' + comma(island.meters) + ' m</b>，' +
      '在 ' + band.name + '。再深的地方要等下一次。</div>' +
      '<button class="sb-up">回到水面</button>');
    outro.style.height = OUTRO_H + 'px';
    outro.querySelector('.sb-up').onclick = function () {
      if (scroller.scrollTo) scroller.scrollTo({ top: 0, behavior: 'smooth' });
      else scroller.scrollTop = 0;
    };
    col.appendChild(outro);

    root.appendChild(scroller);

    /* ---------- 固定层：色调罩 / 顶部压暗 / 导航 / 标尺 ---------- */
    var tint = el('sb-tint');
    root.appendChild(tint);

    var topfade = el('sb-topfade');
    var deep = rgbOf(band.grad[1]);
    /* 压暗层的颜色跟着当前深度走：水面之上用角色所在带的深色端托住 navbar，
       潜下去之后换成当前水色，免得深渊上方还悬着一片浅蓝。 */
    function setFade(c) {
      topfade.style.background =
        'linear-gradient(180deg,' + rgba(c, .70) + ' 0%,' + rgba(c, .40) + ' 46%,' + rgba(c, 0) + ' 100%)';
    }
    setFade(deep);
    root.appendChild(topfade);

    var nav = el('navbar',
      '<div class="nb-back">‹</div>' +
      '<div><div class="nb-title">' + esc(island.island.zh) + '</div>' +
      '<div class="nb-sub">' + esc(island.island.name) + '</div></div>' +
      '<div class="nb-right"><span class="bub-pill">🫧 <b data-role="sb-bub">' + island.bubbles + '</b></span></div>');
    root.appendChild(nav);

    /* 标尺：一条细竖线 + 刻度 + 深度上限 + 跟着滚的游标 */
    var ruler = el('sb-ruler', '<div class="sb-rline"></div>');
    root.appendChild(ruler);

    var trackTop = 112, trackBot = 96;
    var trackH = VIEW_H - trackTop - trackBot;
    /* 内容 y → 轨道 y：探针滚到该处时对应的滚动进度 */
    function trackAt(contentY) {
      return trackTop + clamp01((contentY - PROBE) / SCROLL_MAX) * trackH;
    }
    function tick(contentY, cls) {
      var t = el('sb-tick ' + cls);
      t.style.top = trackAt(contentY) + 'px';
      ruler.appendChild(t);
    }
    tick(SKY_H, 'sb-surf');
    ORDER.forEach(function (key, i) {
      tick(SKY_H + i * BAND_H, i <= curIdx ? 'sb-open' : 'sb-shut');
    });
    var cap = el('sb-cap');
    cap.style.top = trackAt(reachY) + 'px';
    ruler.appendChild(cap);

    var dot = el('sb-dot');
    var cur = el('sb-cur', '<div class="sb-cur-m"><span data-role="sb-m">0</span><i>m</i></div>' +
                           '<div class="sb-cur-b" data-role="sb-bn">水面</div>');
    ruler.appendChild(dot);
    ruler.appendChild(cur);
    var mEl = cur.querySelector('[data-role="sb-m"]');
    var bEl = cur.querySelector('[data-role="sb-bn"]');

    /* 色调罩用的连续色带：4 个带的两端色首尾相接，共 8 个停靠点 */
    var STOPS = [];
    ORDER.forEach(function (k) { STOPS.push(GI.BANDS[k].grad[0]); STOPS.push(GI.BANDS[k].grad[1]); });

    /* ---------- 滚动 = 下潜 ----------
       监听绑在 .pg-scroll 元素上，不碰 document。mount 重入时旧元素连同监听一起被清掉。 */
    var ticking = false;
    function paint() {
      ticking = false;
      var t = scroller.scrollTop;
      var y = t + PROBE;
      var p = clamp01(t / SCROLL_MAX);

      dot.style.top = (trackTop + p * trackH) + 'px';
      cur.style.top = (trackTop + p * trackH) + 'px';

      if (y < SKY_H) {
        /* 水面之上：还没开始潜 */
        mEl.textContent = '0';
        bEl.textContent = '水面';
        cur.classList.remove('sb-cur-shut');
        tint.style.opacity = 0;
        setFade(deep);
      } else {
        var bi = Math.floor((y - SKY_H) / BAND_H);
        if (bi < 0) bi = 0;
        if (bi > ORDER.length - 1) bi = ORDER.length - 1;
        var shut = bi > curIdx;
        bEl.textContent = GI.BANDS[ORDER[bi]].name + (shut ? ' · 未抵达' : '');
        cur.classList.toggle('sb-cur-shut', shut);

        /* 米数分段插值，读数必须落在这一带自己的区间里，不能出现 1,803m 却写着 Twilight。
           角色所在的那一带，上界就是他自己的 meters —— 滑到这带底部正好是他的当前深度，
           再往下的带全部冻在这个数。三个角色的分段数不同，滑同样一屏读数涨得完全不一样。 */
        var seg = clamp01((y - SKY_H - bi * BAND_H) / BAND_H);
        var lo = DEPTH_TOP[bi];
        var hi = (bi === curIdx) ? island.meters : DEPTH_BOT[bi];
        mEl.textContent = comma(shut ? island.meters : Math.round(lo + (hi - lo) * seg));

        /* 整屏色调随深度渐变 */
        var u = clamp01((y - SKY_H) / (BAND_H * ORDER.length)) * (STOPS.length - 1);
        var si = Math.min(STOPS.length - 2, Math.floor(u));
        var c = lerpRgb(STOPS[si], STOPS[si + 1], u - si);
        tint.style.background = 'linear-gradient(180deg,' + rgba(c, .06) + ',' + rgba(c, .40) + ')';
        tint.style.opacity = clamp01((y - SKY_H + 120) / 240);
        /* 顶部那层压暗跟着一起沉，否则潜到深渊时头顶还挂着一片浅蓝 */
        setFade(c);
      }
    }
    scroller.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(paint);
    });
    paint();
  }

  /* ---------- 注册 ---------- */
  (GI.SCHEMES = GI.SCHEMES || []).push({
    id: 'b',
    kind: 'flat',
    name: '潜面剖切',
    en: 'DIVE SECTION',
    desc: '一条纵向剖面：水面之上是岛和今天能玩的，往下滚就是四个深度带和你捞到的东西。滚动即下潜。',
    entry: '角色页顶部关系条点开（与深度进度同一个对象）',
    facts: [
      ['单角色美术', '中 · 剪影 + 配色参数', 'mid'],
      ['可自动生成度', '高 · 90% 可由已有数据推导', 'hi'],
      ['iOS 实现', '原生 UIScrollView + Core Animation', 'hi']
    ],
    mount: mount
  });
})();
