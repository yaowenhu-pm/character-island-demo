/* ===== game-island/js/scheme-d.js =====
   方案 D · 3D 走动岛（LOW-POLY 3D · WALKABLE）

   和方案 A 共用同一份 GI.buildWorld(island) 生成的岛，差别只在“怎么画”：
   A 用 2D 等距贴片，D 把同一张 48×48 高度场当成真的三维地形来渲染 ——
   第三人称跟随相机，可以绕着岛走、盘上高地、看到崖壁的落差。

   零外部依赖是这个仓库的硬约束（双击 HTML 就能开），所以这里没有 three.js，
   而是手写了一个极小的软件 3D 渲染器跑在 canvas 2D 上：
     顶点变换 → lookAt 相机 → 透视投影 → 面法线兰伯特着色 → 画家算法排序 → fill

   这件事本身就是结论的一部分：Web 上的“真 3D”要么自带一套引擎，
   要么像这里一样自己写光栅化。到了 iOS 上对应的是 SceneKit / RealityKit
   或者 Unity as a Library —— 都是另请一套技术栈，不是现有 UIKit 页面加个视图。
   右下角那行帧率就是给这个结论配的数字，页面上不再放任何解释性文字。

   渲染器对角色零特判：三座岛的形状差异全部来自 world.js 的地形模板，
   环礁能看见中间的潟湖水面，尖岩要盘着走上去，台地有一圈崖壁落差。
   岛上的人和草木都走 figure.js 那两个共用绘制器（drawFigure / drawDecor），
   2D 版用的是同一份，所以两版画风必定一致 —— 角色形象是十来个参数，不是美术稿。
*/
(function () {
  var GI = (window.GI = window.GI || {});

  /* ---------- 画面常量：手机固定 390×844 ---------- */
  var VW = 390, VH = 844;
  var HSCALE = 5.5;                                   // 高度场 0..1.25 → 世界高度（格宽记为 1）
  var FOV = 62 * Math.PI / 180;
  var FOCAL = (VW * 0.5) / Math.tan(FOV / 2);         // 焦距，按半屏宽推
  var CX = VW * 0.5, CY = VH * 0.5;
  var NEAR = 0.15;                                    // camZ 小于它的顶点算在相机后方，整面丢弃
  var GRID_R = 22;                                    // 每帧只处理玩家前方这个半径内的面
  var GRID_R2 = GRID_R * GRID_R;
  var LOOK_AHEAD = 7;                                 // 取面的圆心往前推，让视野里的面多一点
  var SPEED = 4.5;                                    // 格 / 秒
  var CAM_H = 6, CAM_D_MIN = 5.5, CAM_D_MAX = 15;
  var FRAME = 1 / 30;                                 // 主动压到 30fps 上限省电
  var DT_MAX = 0.05;
  var NEAR_SPOT = 2.2;                                // 走进这么近才弹交互条
  var NEAR_NPC = 3.0;
  var TAU = Math.PI * 2;
  var H_PLAYER = 2.10;                                // 玩家世界身高（格宽 = 1）
  var H_NPC = 2.35;                                   // 角色世界身高
  var H_DECOR = 1.15;                                 // 装饰物基准世界高度，再乘 d.s
  var DECOR_CULL = 26;                                // 超过这么多格的装饰物直接不画
  var DECOR_CULL2 = DECOR_CULL * DECOR_CULL;
  var STRIDE = 1.15;                                  // 走多远算一个完整步幅
  var FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif';

  /* ---------- 颜色小工具 ---------- */
  function h2r(hex) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixr(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function litr(c, k) { return [c[0] * k, c[1] * k, c[2] * k]; }
  function rgbs(c) {
    var r = c[0] | 0, g = c[1] | 0, b = c[2] | 0;
    return 'rgb(' + (r < 0 ? 0 : r > 255 ? 255 : r) + ',' +
                    (g < 0 ? 0 : g > 255 ? 255 : g) + ',' +
                    (b < 0 ? 0 : b > 255 ? 255 : b) + ')';
  }
  function rgbas(c, a) {
    return 'rgba(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ',' + a + ')';
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  // 按角色 id 播种，保证同一个角色每次进来星空、生物排布一致
  function seeded(str) {
    var s = 0, i;
    for (i = 0; i < str.length; i++) s = (s * 31 + str.charCodeAt(i)) % 2147483647;
    if (s <= 0) s = 12345;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }

  function el(tag, cls, css) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (css) d.style.cssText = css;
    return d;
  }
  function findGame(isl, gid) {
    for (var i = 0; i < isl.games.length; i++) if (isl.games[i].id === gid) return isl.games[i];
    return null;
  }

  /* ================================================================= */
  function mount(root, isl, phone) {
    var w = GI.buildWorld(isl);
    var band = GI.BANDS[isl.band];
    var pal = isl.island.palette;
    var rnd = seeded(isl.id);
    var SEA = w.SEA, SEA_Y = SEA * HSCALE;

    /* ---------- 配色：全部从角色记录推，没有一处写死 ---------- */
    var skyTop = h2r(band.sky[1]);
    var skyHor = h2r(band.sky[0]);
    var waterC = mixr(h2r(pal.water), h2r(band.grad[1]), 0.42);
    var deepC = mixr(h2r(band.grad[1]), [0, 0, 0], 0.30);
    var fogC = mixr(skyHor, waterC, 0.34);
    var sandC = h2r(pal.sand);
    var accC = h2r(pal.accent);
    var warmC = h2r(pal.warm);

    /* 装饰物配色：草木/树皮/石头三色由岛的深度带推出来，
       地形着色也借它的 leaf / stone，这样草地的绿和树的绿是同一支 */
    var dpal = GI.decorPalette(isl, band);
    var leafC = h2r(dpal.leaf);
    var leafHiC = h2r(dpal.leafHi);
    var stoneC = h2r(dpal.stone);
    var wetC = mixr(sandC, waterC, 0.44);                        // 湿沙：潮线以下那圈
    // 高地的石灰白：白天真往白里走，入夜之后往天色里走，
    // 否则午夜岛的台地顶会白得像雪，跟整片深蓝对不上
    var chalkC = mixr(stoneC, mixr([255, 255, 255], skyTop, isl.band === 'sunlit' ? 0.05 : 0.46), 0.55);
    var foamC = mixr(mixr(sandC, [255, 255, 255], 0.82), skyHor, 0.16);   // 浪花

    // 高度色带：湿沙 → 干沙 → 草木绿 → 岩 → 石灰白峰顶。
    // 三段各占一截，海拔层次才出得来，不再只是同一个沙色在明暗上滑
    var RAMP_STOPS = [
      [0.00, wetC],
      [0.07, mixr(sandC, wetC, 0.40)],
      [0.18, sandC],
      [0.32, mixr(sandC, leafHiC, 0.52)],
      [0.48, mixr(leafHiC, leafC, 0.55)],
      [0.64, mixr(leafC, stoneC, 0.34)],
      [0.80, mixr(leafC, stoneC, 0.78)],
      [0.92, mixr(stoneC, chalkC, 0.62)],
      [1.00, mixr(chalkC, warmC, 0.12)]
    ];
    var RAMP = [];
    (function () {
      for (var k = 0; k < 32; k++) {
        var t = k / 31, s = 0;
        while (s < RAMP_STOPS.length - 2 && t > RAMP_STOPS[s + 1][0]) s++;
        var a = RAMP_STOPS[s], b = RAMP_STOPS[s + 1];
        var u = (t - a[0]) / (b[0] - a[0] || 1);
        RAMP.push(mixr(a[1], b[1], clamp(u, 0, 1)));
      }
    })();

    // 地形最高点：三座岛落差不同（尖岩 1.25 / 台地 0.85 / 环礁 0.45），
    // 按各自的最高点归一化，色带才能在每座岛上都铺满
    var maxH = SEA + 0.05;
    for (var hi = 0; hi < w.h.length; hi++) if (w.h[hi] > maxH) maxH = w.h[hi];
    var hSpan = maxH - SEA;

    /* 着色专用的高度：原高度场带一层碎噪声（那是给地形起伏用的），
       直接拿它查色带会花成马赛克，所以先做一次 3×3 加权平滑。
       只算一次，每帧零成本，地形本身的几何一点没动 */
    var hSm = new Float32Array(w.C * w.R);
    (function () {
      var ii, jj, di, dj, s, n2, ww;
      for (jj = 0; jj < w.R; jj++) {
        for (ii = 0; ii < w.C; ii++) {
          s = 0; n2 = 0;
          for (dj = -1; dj <= 1; dj++) for (di = -1; di <= 1; di++) {
            if (ii + di < 0 || jj + dj < 0 || ii + di >= w.C || jj + dj >= w.R) continue;
            ww = (di === 0 && dj === 0) ? 4 : (di === 0 || dj === 0) ? 2 : 1;
            s += w.hIdx(ii + di, jj + dj) * ww; n2 += ww;
          }
          hSm[jj * w.C + ii] = s / n2;
        }
      }
    })();
    function hSmIdx(i, j) {
      if (i < 0 || j < 0 || i >= w.C || j >= w.R) return 0;
      return hSm[j * w.C + i];
    }

    /* ---------- 颜色缓存：把 (高度档, 明暗档, 雾档, 浪花档) 量化后查表，
       省掉每帧几千次字符串拼接。多出来的 wq 就是岸线那圈会呼吸的白边 ---------- */
    var landCache = new Array(32768);
    var waterCache = new Array(1024);
    function landColor(tq, sq, fq, wq) {
      var key = (wq << 13) | (tq << 8) | (sq << 4) | fq;
      var c = landCache[key];
      if (c) return c;
      var base = litr(RAMP[tq], 0.42 + 0.58 * (sq / 15));
      if (wq) base = mixr(base, foamC, (wq / 3) * 0.62);
      c = rgbs(mixr(base, fogC, (fq / 15) * 0.92));
      landCache[key] = c;
      return c;
    }
    function waterColor(sq, fq, wq) {
      var key = (wq << 8) | (sq << 4) | fq;
      var c = waterCache[key];
      if (c) return c;
      var base = mixr(deepC, mixr(waterC, [255, 255, 255], 0.34), sq / 15);
      if (wq) base = mixr(base, foamC, (wq / 3) * 0.70);
      c = rgbs(mixr(base, fogC, (fq / 15) * 0.92));
      waterCache[key] = c;
      return c;
    }

    /* ---------- DOM ---------- */
    var scene = el('div', 'sd-root');
    root.appendChild(scene);

    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var cv = el('canvas', 'sd-cv');
    cv.width = Math.round(VW * dpr);
    cv.height = Math.round(VH * dpr);
    scene.appendChild(cv);
    var g = cv.getContext('2d', { alpha: false });
    g.scale(dpr, dpr);
    g.lineJoin = 'round';
    g.lineWidth = 1;

    /* 顶部导航（复用 base.css 的那一套，不新造） */
    var nav = el('div', 'navbar');
    nav.innerHTML =
      '<div class="nb-back" data-role="back">‹</div>' +
      '<div>' +
        '<div class="nb-title">' + isl.island.name + '</div>' +
        '<div class="nb-sub">' + isl.island.zh + ' · ' + isl.name + '</div>' +
      '</div>' +
      '<div class="nb-right">' +
        '<span class="band-chip band-' + isl.band + '">' + band.name + ' · ' + isl.meters + 'M</span>' +
        '<span class="bub-pill" data-role="wallet">🫧 ' + isl.bubbles + '</span>' +
      '</div>';
    scene.appendChild(nav);
    var wallet = nav.querySelector('[data-role="wallet"]');
    nav.querySelector('[data-role="back"]').onclick = function () {
      GI.toast(phone, '返回 ' + isl.name + ' 的角色页');
    };

    // 天气一行是世界观文案，留着；地形统计那行是说明文字，已删
    var sub = el('div', 'sd-subrow');
    sub.innerHTML = '<span class="sd-weather">' + band.hour + ' · ' + isl.island.weatherNote + '</span>';
    scene.appendChild(sub);

    /* 右上角小地图（下面那行岛名已删，图本身够认） */
    var mapBox = el('div', 'sd-map');
    var mcv = el('canvas');
    mcv.width = Math.round(84 * dpr); mcv.height = Math.round(84 * dpr);
    mapBox.appendChild(mcv);
    scene.appendChild(mapBox);
    var mg = mcv.getContext('2d');
    mg.scale(dpr, dpr);

    /* 角色头顶那句话 */
    var say = el('div', 'sd-say');
    say.innerHTML = '<b>' + isl.name + '</b>' + isl.island.line;
    scene.appendChild(say);

    /* Dive Buddy 一句话：只出现几秒就淡出，操作提示一律不写，让用户自己试 */
    var hint = el('div', 'sd-hint');
    hint.innerHTML =
      '<div class="buddy">' +
        '<div class="buddy-av">🫧</div>' +
        '<div class="buddy-tx"><span class="buddy-tag">DIVE BUDDY</span>' + isl.buddyLine + '</div>' +
      '</div>';
    scene.appendChild(hint);
    var hintTimer = setTimeout(function () { hint.classList.add('sd-out'); }, 5200);

    /* 走近道具才出现的交互条 */
    var act = el('div', 'sd-act');
    act.innerHTML =
      '<div class="sd-act-em" data-role="em"></div>' +
      '<div class="sd-act-tx"><div class="sd-act-t" data-role="t"></div>' +
      '<div class="sd-act-s" data-role="s"></div></div>' +
      '<button class="sd-act-btn" data-role="go"></button>';
    scene.appendChild(act);
    var actEm = act.querySelector('[data-role="em"]');
    var actT = act.querySelector('[data-role="t"]');
    var actS = act.querySelector('[data-role="s"]');
    var actGo = act.querySelector('[data-role="go"]');

    /* 左下角虚拟摇杆 */
    var stick = el('div', 'sd-stick');
    var knob = el('div', 'sd-knob');
    stick.appendChild(knob);
    scene.appendChild(stick);

    /* 右下角读数：这是给产品方看成本的，不是装饰 */
    var perf = el('div', 'sd-perf');
    scene.appendChild(perf);

    /* ---------- 人物：玩家和角色走同一个 GI.drawFigure，画风必定一致 ----------
       角色形象不再是一张写实立绘贴片，而是 avatar 里那十来个参数 */
    var AV = isl.avatar || {};
    var PL = GI.PLAYER || {};
    // 停下来时按手里的道具做个小动作：只给 t 一个相位/速率偏移，figure.js 一行不改
    var propRate = AV.prop === 'mic' ? 1.55 : AV.prop === 'sticks' ? 2.45 : AV.prop === 'coat' ? 0.72 : 1.0;
    var propPhase = AV.prop === 'mic' ? 0.9 : AV.prop === 'sticks' ? 2.1 : AV.prop === 'coat' ? 3.4 : 0;

    /* ---------- 世界里的活物 ---------- */
    var px = w.spawn.x, py = w.spawn.y;                         // 玩家
    var bx = (w.bounds.minI + w.bounds.maxI) / 2;               // 岛心
    var by = (w.bounds.minJ + w.bounds.maxJ) / 2;
    var yaw = Math.atan2(bx - px, by - py);                     // 出生就面朝岛心
    var camDist = 9;
    var pWalk = 0, pFace = 1, pMoving = false, pdx = 0, pdy = 1;

    var nx = w.npc.x, ny = w.npc.y;                             // 角色 NPC，附近 3 格内极慢踱步
    var ntx = nx, nty = ny, nWait = 0;
    var nWalk = 0, nFace = 1, nMoving = false, ndirX = 0, ndirY = 1;

    // 已解锁的图鉴生物：绕着岛在水面上慢慢游
    var lifes = [];
    (function () {
      var rr = Math.max(w.bounds.maxI - w.bounds.minI, w.bounds.maxJ - w.bounds.minJ) * 0.5;
      for (var k = 0; k < isl.creatures.length; k++) {
        var key = isl.creatures[k], cr = GI.CREATURES[key];
        if (!cr) continue;
        lifes.push({
          glyph: cr.glyph,
          a: rnd() * TAU,
          r: rr + 1.6 + rnd() * 5.5,
          sp: (0.035 + rnd() * 0.05) * (rnd() < 0.5 ? -1 : 1),
          ph: rnd() * TAU
        });
      }
    })();

    // 星点（midnight 多，sunlit 没有）：按方位角/仰角挂在天上，随视角一起转
    var stars = [];
    (function () {
      var n = isl.band === 'midnight' ? 46 : isl.band === 'twilight' ? 22 : 0;
      for (var k = 0; k < n; k++) {
        stars.push({ az: rnd() * TAU, el: 0.06 + rnd() * 1.02, s: rnd() < 0.24 ? 1.9 : 1.2 });
      }
    })();
    // 日 / 月：白天那轮压得很低，贴着海平面，才有黄昏前的样子
    // 只有 sunlit 是太阳，入夜之后那轮都按月亮画（冷色、有环形山、没有横向余晖）
    var isMoon = isl.band !== 'sunlit';
    var orbAz = rnd() * TAU;
    var orbEl = isl.band === 'sunlit' ? 0.085 + rnd() * 0.07 : 0.26 + rnd() * 0.20;
    var orbCol = isl.band === 'sunlit' ? '#fff3d2' : isl.band === 'twilight' ? '#eae4ff' : '#dfe6ff';
    var orbRGB = h2r(orbCol);

    // 飞鸟：只在有天光的岛上飞，三段折线，绕着天球慢慢移
    var birds = [];
    (function () {
      var n = isl.band === 'sunlit' ? 3 : isl.band === 'twilight' ? 2 : 0;
      for (var k = 0; k < n; k++) {
        birds.push({
          az: rnd() * TAU, el: 0.20 + rnd() * 0.30,
          sp: (0.020 + rnd() * 0.022) * (rnd() < 0.5 ? -1 : 1),
          ph: rnd() * TAU, s: 0.85 + rnd() * 0.55
        });
      }
    })();

    /* ---------- 小地图底图：陆地剪影只画一次 ---------- */
    var mapBase = document.createElement('canvas');
    mapBase.width = 84; mapBase.height = 84;
    (function () {
      var c = mapBase.getContext('2d');
      var u = 84 / w.C;
      var reachCol = rgbas(mixr(sandC, accC, 0.24), 0.86);
      var isleCol = rgbas(mixr(sandC, [0, 0, 0], 0.42), 0.42);
      for (var j = 0; j < w.R; j++) for (var i = 0; i < w.C; i++) {
        if (!w.land(i, j)) continue;
        c.fillStyle = w.reach[j * w.C + i] ? reachCol : isleCol;
        c.fillRect(i * u, j * u, u + 0.6, u + 0.6);
      }
    })();

    /* ---------- 绘制队列：对象池复用，避免每帧几千个临时对象 ---------- */
    var pool = [], list = [];
    function take() {
      var n = list.length, o = pool[n];
      if (!o) {
        o = { t: 0, z: 0, n: 0, xs: new Float32Array(24), ys: new Float32Array(24),
              c: '', c2: '', lw: 1, dash: 0, doff: 0, sx: 0, sy: 0, sc: 0, d: null, ref: null };
        pool[n] = o;
      }
      // 复用的对象要把上一帧的身份洗掉，否则地形面会继承上一次的投影填色
      o.t = 0; o.n = 0; o.c2 = ''; o.lw = 1; o.dash = 0; o.doff = 0; o.d = null; o.ref = null;
      list.push(o);
      return o;
    }
    function byZ(a, b) { return b.z - a.z; }

    /* ---------- 顶点缓存：网格相邻面共用角点，一个点只投影一次 ---------- */
    var VN = 52 * 52;
    var vsx = new Float32Array(VN), vsy = new Float32Array(VN), vcz = new Float32Array(VN);
    var vok = new Uint8Array(VN);
    var vwy = new Float32Array(VN);

    /* ---------- 相机基向量（每帧重算） ---------- */
    var eyeX = 0, eyeY = 0, eyeZ = 0;
    var fX = 0, fY = 0, fZ = 1, rX = 1, rY = 0, rZ = 0, uX = 0, uY = 1, uZ = 0;
    var pr = [0, 0, 0];
    function project(wx, wy, wz) {
      var ex = wx - eyeX, ey = wy - eyeY, ez = wz - eyeZ;
      var cz = ex * fX + ey * fY + ez * fZ;
      if (cz <= NEAR) return false;
      pr[0] = CX + (ex * rX + ey * rY + ez * rZ) * FOCAL / cz;
      pr[1] = CY - (ex * uX + ey * uY + ez * uZ) * FOCAL / cz;
      pr[2] = cz;
      return true;
    }
    // 地面高度（水面以上钳到海平面，人和道具都贴着它走）
    function groundY(x, y) {
      var hv = w.hAt(x, y);
      return (hv > SEA ? hv : SEA) * HSCALE;
    }

    /* ---------- 光照：固定方向 + 兰伯特，面法线从四角高度算 ---------- */
    var LX = 0.44, LY = 0.79, LZ = -0.43;

    /* ---------- 输入 ---------- */
    var keys = {};
    var active = false;                 // 鼠标在这一栏手机上，键盘才响应，否则三栏一起动
    var stickAct = false, sx0 = 0, sy0 = 0, six = 0, siy = 0, stickId = -1;
    var dragId = -1, dragX = 0;
    var moved = false;

    function onEnter() { active = true; }
    function onLeave() { active = false; keys = {}; }
    phone.addEventListener('pointerenter', onEnter);
    phone.addEventListener('pointerleave', onLeave);

    function onKeyDown(e) {
      if (!active) return;
      var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (KEYSET[k]) { keys[k] = 1; e.preventDefault(); }
    }
    function onKeyUp(e) {
      var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (keys[k]) delete keys[k];
    }
    var KEYSET = {
      w: 1, a: 1, s: 1, d: 1, q: 1, e: 1,
      ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    function localPt(e) {
      var r = cv.getBoundingClientRect();   // .phone-wrap 有 scale(.79)，要按 rect 归一化
      return { x: (e.clientX - r.left) / r.width * VW, y: (e.clientY - r.top) / r.height * VH };
    }

    stick.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      var r = stick.getBoundingClientRect();
      sx0 = r.left + r.width / 2; sy0 = r.top + r.height / 2;
      stickAct = true; stickId = e.pointerId; active = true;
      stick.classList.add('sd-live');
      stick.setPointerCapture(e.pointerId);
      stickMove(e);
    });
    function stickMove(e) {
      if (!stickAct || e.pointerId !== stickId) return;
      var r = stick.getBoundingClientRect();
      var lim = r.width * 0.39;
      var dx = e.clientX - sx0, dy = e.clientY - sy0;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len > lim) { dx = dx / len * lim; dy = dy / len * lim; }
      six = dx / lim; siy = -dy / lim;
      knob.style.transform = 'translate(' + (dx / r.width * 108) + 'px,' + (dy / r.width * 108) + 'px)';
    }
    stick.addEventListener('pointermove', stickMove);
    function stickUp(e) {
      if (e.pointerId !== stickId) return;
      stickAct = false; stickId = -1; six = 0; siy = 0;
      stick.classList.remove('sd-live');
      knob.style.transform = '';
    }
    stick.addEventListener('pointerup', stickUp);
    stick.addEventListener('pointercancel', stickUp);

    // 拖右半屏转相机 —— 3D 版独有的那一下操作
    cv.addEventListener('pointerdown', function (e) {
      var p = localPt(e);
      if (p.x < VW * 0.42) return;              // 左半屏留给摇杆，免得抢
      e.preventDefault();
      active = true;
      dragId = e.pointerId; dragX = e.clientX;
      cv.classList.add('sd-grab');
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener('pointermove', function (e) {
      if (e.pointerId !== dragId) return;
      yaw -= (e.clientX - dragX) * 0.0085;
      dragX = e.clientX;
      hint.classList.add('sd-out');
    });
    function dragUp(e) {
      if (e.pointerId !== dragId) return;
      dragId = -1;
      cv.classList.remove('sd-grab');
    }
    cv.addEventListener('pointerup', dragUp);
    cv.addEventListener('pointercancel', dragUp);

    function onWheel(e) {
      if (!active) return;
      e.preventDefault();
      camDist = clamp(camDist + e.deltaY * 0.012, CAM_D_MIN, CAM_D_MAX);
    }
    cv.addEventListener('wheel', onWheel, { passive: false });

    /* ---------- 交互条 ---------- */
    var curSpot = null;
    function setSpot(sp) {
      if (sp === curSpot) return;
      curSpot = sp;
      if (!sp) { act.classList.remove('sd-on'); return; }
      var gd = sp.game ? findGame(isl, sp.game) : null;
      actEm.textContent = sp.emoji;
      actT.textContent = sp.label + ' · ' + sp.zh;
      actS.textContent = gd ? (gd.zh + ' · ' + gd.min + ' 分钟 · +' + gd.reward + ' 气泡') : (sp.note || '这里今天没有新的动静');
      actGo.textContent = gd ? '开始' : '看看';
      actGo.disabled = !gd;
      actGo.onclick = gd ? function () { GI.play(phone, isl, gd, onDone); }
                         : function () { GI.toast(phone, sp.note || sp.zh); };
      act.classList.add('sd-on');
    }
    function onDone(reward) {
      isl.bubbles += reward;
      wallet.textContent = '🫧 ' + isl.bubbles;
      GI.fx.bubbles(phone, 330, 96, 6);
    }

    /* ================= 每帧：世界推进 ================= */
    function step(dt) {
      /* 输入 → 相对相机的移动向量 */
      var ix = six, iy = siy;
      if (keys.w || keys.ArrowUp) iy += 1;
      if (keys.s || keys.ArrowDown) iy -= 1;
      if (keys.a || keys.ArrowLeft) ix -= 1;
      if (keys.d || keys.ArrowRight) ix += 1;
      if (keys.q) yaw -= 1.9 * dt;
      if (keys.e) yaw += 1.9 * dt;

      var len = Math.sqrt(ix * ix + iy * iy);
      if (len > 1) { ix /= len; iy /= len; len = 1; }
      pMoving = false;
      if (len > 0.06) {
        var sy = Math.sin(yaw), cyw = Math.cos(yaw);
        var mx = sy * iy + cyw * ix;                 // 前 = (sin yaw, cos yaw)，右 = (cos yaw, -sin yaw)
        var my = cyw * iy - sy * ix;
        var stepLen = SPEED * dt;
        var tx = px + mx * stepLen, ty = py + my * stepLen;
        var ox = px, oy = py;
        // 撞墙沿墙滑：先试整体位移，不行再分别只走 x / 只走 y
        if (w.walkable(tx, ty)) { px = tx; py = ty; }
        else {
          if (w.walkable(tx, oy)) px = tx;
          if (w.walkable(ox, ty)) py = ty;
        }
        // 走路相位按真实走过的距离推，撞墙原地不动时腿也就停了
        var gone = Math.sqrt((px - ox) * (px - ox) + (py - oy) * (py - oy));
        if (gone > 1e-4) {
          pWalk = (pWalk + gone / STRIDE) % 1;
          pdx = mx; pdy = my;
          pMoving = true;
        }
        if (!moved) {
          moved = true;
          hint.classList.add('sd-out');
        }
      }

      /* NPC 在待机点附近 3 格内极慢踱步：每 4~7 秒换一个目标 */
      nWait -= dt;
      if (nWait <= 0) {
        var a = Math.random() * TAU, rr = Math.random() * 2.8;
        var cx2 = w.npc.x + Math.cos(a) * rr, cy2 = w.npc.y + Math.sin(a) * rr;
        if (w.walkable(cx2, cy2)) { ntx = cx2; nty = cy2; }
        nWait = 4 + Math.random() * 3;
      }
      var ndx = ntx - nx, ndy = nty - ny, nd = Math.sqrt(ndx * ndx + ndy * ndy);
      nMoving = false;
      if (nd > 0.06) {
        var nsp = Math.min(0.62 * dt, nd);
        nx += ndx / nd * nsp; ny += ndy / nd * nsp;
        nWalk = (nWalk + nsp / STRIDE) % 1;
        ndirX = ndx / nd; ndirY = ndy / nd;
        nMoving = true;
      }

      /* 走进 2.2 格才弹交互条，走远自动收起 */
      var best = null, bestD = NEAR_SPOT * NEAR_SPOT;
      for (var k = 0; k < w.spots.length; k++) {
        var sp = w.spots[k], ddx = sp.x - px, ddy = sp.y - py, dd = ddx * ddx + ddy * ddy;
        if (dd < bestD) { bestD = dd; best = sp; }
      }
      setSpot(best);
    }

    /* ================= 每帧：渲染 ================= */
    var T = 0, faceCount = 0;

    function buildCamera() {
      var pgy = groundY(px, py);
      var tx = px, tyv = pgy + 1.45, tz = py;                    // 看玩家头部
      var sy = Math.sin(yaw), cyw = Math.cos(yaw);
      eyeX = px - sy * camDist;
      eyeZ = py - cyw * camDist;
      eyeY = pgy + CAM_H;
      // 相机别钻进地里：抬到该处地面之上
      var gy = groundY(eyeX, eyeZ) + 1.3;
      if (eyeY < gy) eyeY = gy;
      if (eyeY < SEA_Y + 1.2) eyeY = SEA_Y + 1.2;

      var dx = tx - eyeX, dy = tyv - eyeY, dz = tz - eyeZ;
      var dl = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      fX = dx / dl; fY = dy / dl; fZ = dz / dl;
      // right = normalize(worldUp × forward)
      var rx = fZ, rz = -fX;
      var rl = Math.sqrt(rx * rx + rz * rz) || 1;
      rX = rx / rl; rY = 0; rZ = rz / rl;
      // up = forward × right
      uX = fY * rZ - fZ * rY;
      uY = fZ * rX - fX * rZ;
      uZ = fX * rY - fY * rX;
    }

    // 地平线的屏幕 y：相机没有 roll，所以它就是一条水平线
    function horizonY() {
      var hx = fX, hz = fZ;
      var hl = Math.sqrt(hx * hx + hz * hz) || 1;
      hx /= hl; hz /= hl;
      var cz = hx * fX + hz * fZ;
      var cyv = hx * uX + hz * uZ;
      if (cz <= 0.001) return -200;
      return CY - cyv * FOCAL / cz;
    }

    var skyGrad = null, skyKey = -1;
    function drawSky(hz) {
      var key = Math.round(hz);
      if (key !== skyKey) {
        skyKey = key;
        var top = Math.min(0, hz - VH);
        skyGrad = g.createLinearGradient(0, top, 0, Math.max(hz, 1));
        skyGrad.addColorStop(0, rgbs(skyTop));
        skyGrad.addColorStop(0.62, rgbs(mixr(skyTop, skyHor, 0.45)));
        skyGrad.addColorStop(1, rgbs(skyHor));
      }
      g.fillStyle = skyGrad;
      g.fillRect(0, 0, VW, Math.max(0, Math.min(VH, hz)));

      /* 星点：挂在天球上，转视角时跟着转 */
      var k, s;
      if (stars.length) {
        g.fillStyle = 'rgba(255,255,255,.78)';
        for (k = 0; k < stars.length; k++) {
          s = stars[k];
          var ce = Math.cos(s.el);
          if (!project(eyeX + Math.sin(s.az) * ce * 900,
                       eyeY + Math.sin(s.el) * 900,
                       eyeZ + Math.cos(s.az) * ce * 900)) continue;
          if (pr[1] > hz - 4 || pr[0] < 0 || pr[0] > VW) continue;
          g.globalAlpha = 0.35 + 0.55 * Math.abs(Math.sin(T * 1.4 + k));
          g.fillRect(pr[0], pr[1], s.s, s.s);
        }
        g.globalAlpha = 1;
      }

      /* 飞鸟：三段折线，翅膀按 sin 拍。挂在天球上，所以转视角它也在那 */
      for (k = 0; k < birds.length; k++) {
        var bd = birds[k];
        bd.az += bd.sp * lastDt;
        var bce = Math.cos(bd.el);
        if (!project(eyeX + Math.sin(bd.az) * bce * 700,
                     eyeY + Math.sin(bd.el) * 700,
                     eyeZ + Math.cos(bd.az) * bce * 700)) continue;
        if (pr[1] > hz - 10 || pr[0] < -30 || pr[0] > VW + 30) continue;
        var bw = 7.5 * bd.s, flap = Math.sin(T * 5.2 + bd.ph) * 0.55;
        g.strokeStyle = 'rgba(38,32,44,.44)';
        g.lineWidth = 1.5 * bd.s;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(pr[0] - bw, pr[1] + bw * 0.30 * flap);
        g.lineTo(pr[0] - bw * 0.28, pr[1] - bw * 0.34 * flap);
        g.lineTo(pr[0] + bw * 0.28, pr[1] - bw * 0.34 * flap);
        g.lineTo(pr[0] + bw, pr[1] + bw * 0.30 * flap);
        g.stroke();
        g.lineWidth = 1;
      }

      /* 日 / 月：低悬 + 一圈光晕。月亮多两道冷色环形山 */
      var orbX = -999, orbY = -999;
      var oce = Math.cos(orbEl);
      if (project(eyeX + Math.sin(orbAz) * oce * 900, eyeY + Math.sin(orbEl) * 900,
                  eyeZ + Math.cos(orbAz) * oce * 900)) {
        orbX = pr[0]; orbY = pr[1];
        if (orbY < hz + 26) {
          var halo = isMoon ? 86 : 132, disc = isMoon ? 13 : 19;
          var gr = g.createRadialGradient(orbX, orbY, 2, orbX, orbY, halo);
          gr.addColorStop(0, orbCol);
          gr.addColorStop(0.13, orbCol);
          gr.addColorStop(1, 'rgba(255,255,255,0)');
          g.globalAlpha = isMoon ? 0.34 : 0.55;
          g.fillStyle = gr;
          g.beginPath(); g.arc(orbX, orbY, halo, 0, TAU); g.fill();
          g.globalAlpha = 1;
          g.fillStyle = orbCol;
          g.beginPath(); g.arc(orbX, orbY, disc, 0, TAU); g.fill();
          if (isMoon) {
            g.fillStyle = rgbas(mixr(orbRGB, skyTop, 0.42), 0.55);
            g.beginPath(); g.arc(orbX - disc * 0.30, orbY - disc * 0.22, disc * 0.26, 0, TAU); g.fill();
            g.beginPath(); g.arc(orbX + disc * 0.34, orbY + disc * 0.30, disc * 0.18, 0, TAU); g.fill();
            g.beginPath(); g.arc(orbX + disc * 0.08, orbY - disc * 0.46, disc * 0.13, 0, TAU); g.fill();
          } else {
            // 贴着日面的一道横向余晖，黄昏味道全在这一笔
            g.globalAlpha = 0.30;
            g.fillStyle = orbCol;
            g.beginPath(); g.ellipse(orbX, orbY, halo * 1.5, disc * 0.52, 0, 0, TAU); g.fill();
            g.globalAlpha = 1;
          }
        }
      }

      /* 海：网格之外没有面，用一层背景把地平线以下铺满，
         远处的地形会被雾混成同一个颜色，接得上 */
      if (hz < VH) {
        var y0 = Math.max(0, hz);
        var sg = g.createLinearGradient(0, y0, 0, VH);
        sg.addColorStop(0, rgbs(fogC));                                   // 远处海面渐隐到天色
        sg.addColorStop(0.13, rgbs(mixr(fogC, waterC, 0.52)));
        sg.addColorStop(0.30, rgbs(mixr(fogC, waterC, 0.82)));
        sg.addColorStop(1, rgbs(mixr(waterC, deepC, 0.55)));
        g.fillStyle = sg;
        g.fillRect(0, y0, VW, VH - y0);

        /* 沿光照方向的一条高光带：从日/月正下方铺开的碎光路。
           底子是一个软的径向辉光（不裁剪，边缘才不会切出硬三角），
           上面再叠一排随时间漂移的窄椭圆当法线扰动，代价几乎为零 */
        if (orbX > -400 && orbX < VW + 400) {
          var glowR = (VH - y0) * 1.30;
          var gl = g.createRadialGradient(orbX, y0, 4, orbX, y0, glowR);
          gl.addColorStop(0, rgbas(orbRGB, isMoon ? 0.20 : 0.26));
          gl.addColorStop(0.45, rgbas(orbRGB, isMoon ? 0.07 : 0.09));
          gl.addColorStop(1, rgbas(orbRGB, 0));
          g.fillStyle = gl;
          g.fillRect(0, y0, VW, VH - y0);

          g.save();
          g.beginPath();
          g.moveTo(orbX - 7, y0);
          g.lineTo(orbX + 7, y0);
          g.lineTo(orbX + 175, VH);
          g.lineTo(orbX - 175, VH);
          g.closePath();
          g.clip();
          g.fillStyle = rgbas(orbRGB, isMoon ? 0.13 : 0.18);
          for (k = 0; k < 11; k++) {
            var fr = ((T * 0.10 + k * 0.0909) % 1);
            var yy = y0 + fr * fr * (VH - y0);
            var ww = 10 + fr * 130;
            g.globalAlpha = (1 - fr) * (0.45 + 0.40 * Math.sin(T * 2.1 + k * 1.7));
            g.beginPath();
            g.ellipse(orbX + Math.sin(T * 0.7 + k * 2.3) * ww * 0.22, yy, ww, 1.6 + fr * 2.6, 0, 0, TAU);
            g.fill();
          }
          g.globalAlpha = 1;
          g.restore();
        }
      }

      /* 地平线雾带 */
      var fg = g.createLinearGradient(0, hz - 34, 0, hz + 26);
      fg.addColorStop(0, rgbas(fogC, 0));
      fg.addColorStop(0.55, rgbas(fogC, 0.72));
      fg.addColorStop(1, rgbas(fogC, 0));
      g.fillStyle = fg;
      g.fillRect(0, hz - 34, VW, 60);
    }

    /* ---------- 地形网格 ---------- */
    function buildTerrain() {
      var fcx = px + Math.sin(yaw) * LOOK_AHEAD;
      var fcy = py + Math.cos(yaw) * LOOK_AHEAD;
      var i0 = Math.max(0, Math.floor(fcx - GRID_R));
      var i1 = Math.min(w.C - 1, Math.ceil(fcx + GRID_R));
      var j0 = Math.max(0, Math.floor(fcy - GRID_R));
      var j1 = Math.min(w.R - 1, Math.ceil(fcy + GRID_R));
      var span = i1 - i0 + 1;
      var i, j, vi, hv, wy;

      /* 1) 角点：一个点只投影一次，四个面共用 */
      for (j = j0; j <= j1; j++) {
        for (i = i0; i <= i1; i++) {
          vi = (j - j0) * span + (i - i0);
          hv = w.hIdx(i, j);
          if (hv > SEA) wy = hv * HSCALE;
          else {
            // 水面：钳到海平面，再加一点随时间变化的起伏
            wy = SEA_Y + (Math.sin(T * 1.7 + i * 0.58 + j * 0.41) * 0.020 +
                          Math.sin(T * 1.1 - i * 0.33 + j * 0.66) * 0.014) * HSCALE;
          }
          vwy[vi] = wy;
          if (project(i, wy, j)) {
            vsx[vi] = pr[0]; vsy[vi] = pr[1]; vcz[vi] = pr[2]; vok[vi] = 1;
          } else vok[vi] = 0;
        }
      }

      /* 2) 面 */
      var n = 0;
      for (j = j0; j < j1; j++) {
        for (i = i0; i < i1; i++) {
          var ddx = i + 0.5 - fcx, ddy = j + 0.5 - fcy;
          if (ddx * ddx + ddy * ddy > GRID_R2) continue;
          var a = (j - j0) * span + (i - i0), b = a + 1, c = b + span, d = a + span;
          if (!(vok[a] && vok[b] && vok[c] && vok[d])) continue;   // 有角点在相机后方就整面丢弃

          var ax = vsx[a], ay = vsy[a], bx2 = vsx[b], by2 = vsy[b];
          var cx2 = vsx[c], cy2 = vsy[c], dx2 = vsx[d], dy2 = vsy[d];
          var mnx = ax < bx2 ? ax : bx2; if (cx2 < mnx) mnx = cx2; if (dx2 < mnx) mnx = dx2;
          if (mnx > VW + 30) continue;
          var mxx = ax > bx2 ? ax : bx2; if (cx2 > mxx) mxx = cx2; if (dx2 > mxx) mxx = dx2;
          if (mxx < -30) continue;
          var mny = ay < by2 ? ay : by2; if (cy2 < mny) mny = cy2; if (dy2 < mny) mny = dy2;
          if (mny > VH + 30) continue;
          var mxy = ay > by2 ? ay : by2; if (cy2 > mxy) mxy = cy2; if (dy2 > mxy) mxy = dy2;
          if (mxy < -30) continue;

          var cz = (vcz[a] + vcz[b] + vcz[c] + vcz[d]) * 0.25;
          var h00 = w.hIdx(i, j), h10 = w.hIdx(i + 1, j), h11 = w.hIdx(i + 1, j + 1), h01 = w.hIdx(i, j + 1);
          var isWater = h00 <= SEA && h10 <= SEA && h11 <= SEA && h01 <= SEA;
          // 远处的水不用画，前面那层海背景已经铺满了
          if (isWater && cz > 16) continue;

          // 面法线：用钳过海平面的高度算，水面因此带上了波纹的明暗
          var y00 = vwy[a], y10 = vwy[b], y11 = vwy[c], y01 = vwy[d];
          var nX = y00 - y10, nY = 1, nZ = y00 - y01;
          var nl = Math.sqrt(nX * nX + 1 + nZ * nZ);
          var lam = (nX * LX + nY * LY + nZ * LZ) / nl;
          if (lam < 0) lam = 0;

          var fq = ((cz - 9) / 22) * 15;
          fq = fq < 0 ? 0 : fq > 15 ? 15 : fq | 0;

          var o = take();
          o.t = 0; o.z = cz; o.n = 4;
          o.xs[0] = ax; o.ys[0] = ay;
          o.xs[1] = bx2; o.ys[1] = by2;
          o.xs[2] = cx2; o.ys[2] = cy2;
          o.xs[3] = dx2; o.ys[3] = dy2;

          /* 岸线浪花：海陆交界那一圈，陆地这侧看最低角、水这侧看最高角，
             两边各铺一格，再乘一个随时间起伏的系数 —— 一条会呼吸的浅色带 */
          var mnC = h00 < h10 ? h00 : h10; if (h11 < mnC) mnC = h11; if (h01 < mnC) mnC = h01;
          var mxC = h00 > h10 ? h00 : h10; if (h11 > mxC) mxC = h11; if (h01 > mxC) mxC = h01;
          var surf = 0;
          if (isWater) { if (mxC > SEA - 0.055) surf = (mxC - (SEA - 0.055)) / 0.055; }
          else if (mnC < SEA + 0.048) surf = 1 - (mnC - SEA) / 0.048;
          if (surf > 0) {
            if (surf > 1) surf = 1;
            surf *= 0.52 + 0.48 * Math.sin(T * 1.25 + i * 0.42 + j * 0.31);
          }
          var wq = surf > 0 ? (surf * 3.99) | 0 : 0;
          if (wq < 0) wq = 0; else if (wq > 3) wq = 3;

          if (isWater) {
            // 水：兰伯特之外再叠一道真高光 —— 半程向量点法线的八次方。
            // 波纹已经把法线扰乱了，亮的地方会沿光照方向连成一条带，
            // 比原来那个按格子取 sin 的做法少一层棋盘感
            var vx = eyeX - (i + 0.5);
            var vy = eyeY - (y00 + y10 + y11 + y01) * 0.25;
            var vz = eyeZ - (j + 0.5);
            var vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
            var hxv = LX + vx / vl, hyv = LY + vy / vl, hzv = LZ + vz / vl;
            var hlv = Math.sqrt(hxv * hxv + hyv * hyv + hzv * hzv) || 1;
            var spc = (nX * hxv + nY * hyv + nZ * hzv) / (nl * hlv);
            if (spc < 0) spc = 0;
            spc *= spc; spc *= spc; spc *= spc;                  // ^8，收成一条窄带
            var sq = lam * 7.5 + spc * 12;
            sq = sq < 0 ? 0 : sq > 15 ? 15 : sq | 0;
            o.c = waterColor(sq, fq, wq);
          } else {
            var t = ((hSmIdx(i, j) + hSmIdx(i + 1, j) + hSmIdx(i + 1, j + 1) + hSmIdx(i, j + 1)) * 0.25 - SEA) / hSpan;
            var tq = (t * 31) | 0; tq = tq < 0 ? 0 : tq > 31 ? 31 : tq;
            var sq2 = lam * 15;
            sq2 = sq2 < 0 ? 0 : sq2 > 15 ? 15 : sq2 | 0;
            o.c = landColor(tq, sq2, fq, wq);
          }
          n++;
        }
      }
      faceCount = n;
    }

    /* ---------- 贴地的环 / 影：跟着地形起伏画成一圈多边形 ---------- */
    function groundLoop(o, cxw, cyw2, rad, lift, seg) {
      var ok = 0;
      o.n = 0;
      for (var k = 0; k < seg; k++) {
        var a = k / seg * TAU;
        var wx = cxw + Math.cos(a) * rad, wz = cyw2 + Math.sin(a) * rad;
        if (!project(wx, groundY(wx, wz) + lift, wz)) return false;
        o.xs[o.n] = pr[0]; o.ys[o.n] = pr[1]; o.n++;
        ok += pr[2];
      }
      o.z = ok / seg;
      return true;
    }

    /* ---------- billboard：贴片，用 camZ 参与同一个排序，所以会被地形正确遮挡 ---------- */
    function pushBill(wx, wy, wz, drawFn, ref, zBias) {
      if (!project(wx, wy, wz)) return null;
      var o = take();
      o.t = 2; o.z = pr[2] + (zBias || 0);
      o.sx = pr[0]; o.sy = pr[1]; o.sc = FOCAL / pr[2];
      o.d = drawFn; o.ref = ref;
      return o;
    }

    var accLit = rgbs(mixr(accC, [255, 255, 255], 0.42));
    var warmS = rgbs(warmC);

    /* 世界方向落在屏幕上是往左还是往右：right 向量点一下就知道 */
    function faceOf(dx, dz, old) {
      var s = dx * rX + dz * rZ;
      if (s > 0.03) return 1;
      if (s < -0.03) return -1;
      return old;
    }

    // 玩家：潜水头罩 + 面镜 + 气泡尾迹，参数全在 GI.PLAYER 里
    var figPlayer = {
      skin: PL.skin, hair: PL.hair, hairHi: PL.hairHi,
      suit: PL.suit, suitHi: PL.suitHi, accent: PL.accent,
      hairStyle: PL.hairStyle || 'hood', prop: PL.prop || 'none',
      face: 1, walk: 0, moving: false, t: 0
    };
    // 角色：Vio 紫挑染刺头拿麦 / Nyx 马尾拿鼓槌 / Kai 金发长外套，都只是参数
    var figNpc = {
      skin: AV.skin, hair: AV.hair, hairHi: AV.hairHi,
      suit: AV.suit, suitHi: AV.suitHi, accent: AV.accent,
      hairStyle: AV.hairStyle || 'short', prop: AV.prop || 'none',
      face: 1, walk: 0, moving: false, t: 0
    };

    function drawPlayer(o) {
      var hpx = H_PLAYER * o.sc;
      if (hpx < 7) return;
      figPlayer.face = pFace;
      figPlayer.walk = pWalk;
      figPlayer.moving = pMoving;
      figPlayer.t = T;
      figPlayer.outline = hpx > 16;
      GI.drawFigure(g, o.sx, o.sy, hpx, figPlayer);
    }

    function drawNpc(o) {
      var hpx = H_NPC * o.sc;
      if (hpx < 7) return;
      figNpc.face = nFace;
      figNpc.walk = nWalk;
      figNpc.moving = nMoving;
      // 停下来时按手里的道具换一个呼吸节奏：拿麦的晃得快，穿长外套的最沉
      figNpc.t = nMoving ? T : T * propRate + propPhase;
      figNpc.outline = hpx > 16;
      GI.drawFigure(g, o.sx, o.sy, hpx, figNpc);
    }

    /* 装饰物贴片：跟人物同一个绘制器家族，画风一致。
       远的往天色里退（靠整体透明度混进已经上过雾的背景），不糊成黑点 */
    function drawDecorBill(o) {
      var d = o.ref;
      var hpx = H_DECOR * d.s * o.sc;
      if (hpx < 4) return;
      var fog = (o.z - 8) / 24;
      fog = fog < 0 ? 0 : fog > 1 ? 1 : fog;
      g.save();
      g.globalAlpha = 1 - fog * 0.78;
      GI.figureShadow(g, o.sx, o.sy, hpx * 0.17, 0.20 * (1 - fog));
      if (d.f < 0) {
        g.translate(o.sx, o.sy);
        g.scale(-1, 1);
        GI.drawDecor(g, 0, 0, hpx, d.t, dpal, T, d.k);
      } else {
        GI.drawDecor(g, o.sx, o.sy, hpx, d.t, dpal, T, d.k);
      }
      g.restore();
    }

    function drawSpot(o) {
      var s = o.sc, x = o.sx, y = o.sy;
      var sp = o.ref;
      var fs = clamp(0.95 * s, 11, 44);
      var bob = Math.sin(T * 1.5 + sp.x) * fs * 0.10;
      g.fillStyle = '#ffffff';
      g.font = fs + 'px ' + FONT;
      g.textAlign = 'center';
      g.textBaseline = 'alphabetic';
      g.fillText(sp.emoji, x, y + bob);
      if (s > 16) {
        var ls = clamp(0.20 * s, 8, 12);
        g.font = '800 ' + ls + 'px ' + FONT;
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.fillText(sp.label, x + 1, y + bob + ls + 6);
        g.fillStyle = 'rgba(255,255,255,.90)';
        g.fillText(sp.label, x, y + bob + ls + 5);
      }
      g.textAlign = 'left';
    }

    function drawLife(o) {
      var s = o.sc;
      var fs = clamp(0.85 * s, 8, 30);
      g.globalAlpha = 0.52;
      g.font = fs + 'px ' + FONT;
      g.textAlign = 'center';
      g.fillText(o.ref.glyph, o.sx, o.sy);
      g.textAlign = 'left';
      g.globalAlpha = 1;
    }

    function buildActors() {
      var k, o, sp;

      /* 装饰物：先按距离剔除再进排序，90~104 个贴片跟地形面一起排，
         树才会正确遮挡人、也被前面的山挡住 */
      for (k = 0; k < w.decor.length; k++) {
        var d = w.decor[k];
        var dcx = d.x - px, dcy = d.y - py;
        if (dcx * dcx + dcy * dcy > DECOR_CULL2) continue;
        var o2 = pushBill(d.x, groundY(d.x, d.y), d.y, drawDecorBill, d, 0);
        // 投影出屏就撤掉，别让它进排序
        if (o2 && (o2.sx < -140 || o2.sx > VW + 140 || o2.sy < -80 || o2.sy > VH + 260)) list.pop();
      }

      /* 道具：贴地椭圆环 + 一圈缓慢旋转的刻度 + 浮在上方的 emoji 与标签 */
      for (k = 0; k < w.spots.length; k++) {
        sp = w.spots[k];
        var ddx = sp.x - px, ddy = sp.y - py;
        if (ddx * ddx + ddy * ddy > 900) continue;
        var live = !!sp.game;                               // 有玩法的用 accent 脉冲
        var pulse = 0.5 + 0.5 * Math.sin(T * 2.1 + k * 1.3);
        var gy = groundY(sp.x, sp.y);
        var ring = take();
        if (groundLoop(ring, sp.x, sp.y, 0.92 + (live ? pulse * 0.10 : 0.04), 0.05, 18)) {
          ring.t = 1;
          ring.z -= 0.12;
          ring.c = live
            ? rgbas(accC, sp === curSpot ? 0.95 : 0.42 + pulse * 0.34)
            : rgbas(warmC, sp === curSpot ? 0.80 : 0.34);
          ring.lw = clamp(0.075 * FOCAL / ring.z, 1.2, 5);
        } else list.pop();
        // 外圈刻度：同一条环用虚线画，偏移量随时间走就是在转
        var tick = take();
        if (groundLoop(tick, sp.x, sp.y, 1.42, 0.05, 22)) {
          tick.t = 1;
          tick.z -= 0.11;
          tick.c = rgbas(live ? accC : warmC, sp === curSpot ? 0.62 : 0.30);
          tick.lw = clamp(0.055 * FOCAL / tick.z, 1, 3.4);
          tick.dash = clamp(0.10 * FOCAL / tick.z, 2, 9);
          tick.doff = -T * 9;
        } else list.pop();
        pushBill(sp.x, gy + 1.35, sp.y, drawSpot, sp, -0.2);
      }

      /* 图鉴生物：岛外的水面上慢慢游 */
      for (k = 0; k < lifes.length; k++) {
        var lf = lifes[k];
        lf.a += lf.sp * lastDt;
        var lx = bx + Math.cos(lf.a) * lf.r;
        var lz = by + Math.sin(lf.a) * lf.r;
        var ldx = lx - px, ldz = lz - py;
        if (ldx * ldx + ldz * ldz > 1000) continue;
        pushBill(lx, SEA_Y + 0.22 + Math.sin(T * 1.2 + lf.ph) * 0.10, lz, drawLife, lf, -0.1);
      }

      /* 角色 NPC：共用绘制器画的矢量人 + 脚下投影。
         朝向要跟相机 yaw 一起算 —— 屏幕上往左走就翻过去 */
      if (nMoving) nFace = faceOf(ndirX, ndirY, nFace);
      var ngy = groundY(nx, ny);
      var nshadow = take();
      if (groundLoop(nshadow, nx, ny, 0.42, 0.03, 10)) {
        nshadow.t = 0; nshadow.c = ''; nshadow.c2 = 'rgba(0,0,0,.30)'; nshadow.z -= 0.2;
      } else list.pop();
      pushBill(nx, ngy, ny, drawNpc, null, -0.45);

      /* 玩家：同一个绘制器，只是参数换成 GI.PLAYER。脚下投影跟着地形高度走 */
      if (pMoving) pFace = faceOf(pdx, pdy, pFace);
      var pshadow = take();
      if (groundLoop(pshadow, px, py, 0.40, 0.03, 10)) {
        pshadow.t = 0; pshadow.c = ''; pshadow.c2 = 'rgba(0,0,0,.32)'; pshadow.z -= 0.2;
      } else list.pop();
      pushBill(px, groundY(px, py), py, drawPlayer, null, -0.45);
    }

    /* ---------- 排序后一次性画完 ---------- */
    function paint() {
      list.sort(byZ);
      var i, o, k;
      for (i = 0; i < list.length; i++) {
        o = list[i];
        if (o.t === 2) { o.d(o); continue; }
        g.beginPath();
        g.moveTo(o.xs[0], o.ys[0]);
        for (k = 1; k < o.n; k++) g.lineTo(o.xs[k], o.ys[k]);
        g.closePath();
        if (o.t === 1) {
          g.strokeStyle = o.c; g.lineWidth = o.lw;
          if (o.dash) { g.setLineDash([o.dash, o.dash * 1.7]); g.lineDashOffset = o.doff; }
          g.stroke();
          if (o.dash) { g.setLineDash([]); g.lineDashOffset = 0; }
          g.lineWidth = 1;
        } else if (o.c2) {
          g.fillStyle = o.c2; g.fill();
        } else {
          // 面与面之间描一圈同色，把浮点缝隙糊掉
          g.fillStyle = o.c; g.strokeStyle = o.c;
          g.fill(); g.stroke();
        }
      }
    }

    /* ---------- 小地图 ---------- */
    function drawMap() {
      var u = 84 / w.C;
      mg.clearRect(0, 0, 84, 84);
      mg.drawImage(mapBase, 0, 0, 84, 84);
      var k, sp;
      for (k = 0; k < w.spots.length; k++) {
        sp = w.spots[k];
        mg.fillStyle = sp === curSpot ? warmS : rgbas(warmC, 0.55);
        mg.beginPath(); mg.arc(sp.x * u, sp.y * u, sp === curSpot ? 3 : 2, 0, TAU); mg.fill();
      }
      mg.fillStyle = accLit;
      mg.beginPath(); mg.arc(nx * u, ny * u, 2.4, 0, TAU); mg.fill();
      // 朝向扇形
      var mx = px * u, my = py * u;
      mg.fillStyle = 'rgba(255,255,255,.26)';
      mg.beginPath();
      mg.moveTo(mx, my);
      mg.arc(mx, my, 13, Math.PI * 0.5 - yaw - 0.42, Math.PI * 0.5 - yaw + 0.42);
      mg.closePath();
      mg.fill();
      mg.fillStyle = '#ffffff';
      mg.beginPath(); mg.arc(mx, my, 2.6, 0, TAU); mg.fill();
    }

    /* ================= 主循环 ================= */
    var raf = 0, running = true, prev = 0, acc = 0, lastDt = FRAME;
    var fpsBuf = [], perfAt = 0;

    function render() {
      buildCamera();
      var hz = horizonY();
      g.fillStyle = rgbs(skyTop);
      g.fillRect(0, 0, VW, VH);
      drawSky(hz);
      list.length = 0;
      buildTerrain();
      buildActors();
      paint();
      drawMap();

      /* 角色头顶的气泡框：走近 3 格才出现 */
      var ddx = nx - px, ddy = ny - py;
      if (ddx * ddx + ddy * ddy < NEAR_NPC * NEAR_NPC &&
          project(nx, groundY(nx, ny) + 2.75, ny)) {
        say.style.left = clamp(pr[0], 112, VW - 20) + 'px';
        say.style.top = clamp(pr[1], 150, VH - 200) + 'px';
        say.classList.add('sd-on');
      } else say.classList.remove('sd-on');
    }

    function loop(ts) {
      if (!running) return;
      raf = requestAnimationFrame(loop);
      // 不判 document.hidden：页面不可见时浏览器本来就不派发 rAF，
      // 多这一层反而让无头浏览器（评审截图用的那种）永远画不出东西 —— 截图会全黑。
      if (!prev) { prev = ts; return; }
      var dt = (ts - prev) / 1000;
      prev = ts;
      if (dt > DT_MAX) dt = DT_MAX;
      acc += dt;
      // 主动压到 30fps 上限省电。留 2ms 容差：60Hz 下两帧正好差一个浮点尾数，
      // 卡死判等会退化成每三帧才画一次（20fps），这一条是实测踩出来的。
      if (acc + 0.002 < FRAME) return;
      lastDt = acc;
      acc -= FRAME;
      if (acc < 0) acc = 0; else if (acc > FRAME) acc = FRAME;
      T += lastDt;
      step(lastDt);
      render();

      // 帧率留着（软件 3D 的成本就靠它说话），但只写一个数：
      // 面数、耗时、“帧率上限 30”这些解释性文字全撤了，画面上不讲课。
      fpsBuf.push(lastDt); if (fpsBuf.length > 30) fpsBuf.shift();
      if (ts - perfAt > 420) {
        perfAt = ts;
        var s = 0, i;
        for (i = 0; i < fpsBuf.length; i++) s += fpsBuf[i];
        perf.textContent = Math.round(fpsBuf.length / (s || 1)) + ' fps';
      }
    }
    raf = requestAnimationFrame(loop);

    /* ---------- 收摊：外壳切角色 / 关显示时先调这个 ---------- */
    return function dispose() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      phone.removeEventListener('pointerenter', onEnter);
      phone.removeEventListener('pointerleave', onLeave);
      cv.removeEventListener('wheel', onWheel);
      clearTimeout(hintTimer);
      list.length = 0;
      pool.length = 0;
    };
  }

  /* ---------- 注册 ---------- */
  (GI.SCHEMES = GI.SCHEMES || []).push({
    id: 'd',
    kind: 'walk',
    name: '3D 走动岛',
    en: 'LOW-POLY 3D · WALKABLE',
    desc: '真三维地形，第三人称跟随相机，可以绕着岛走上高地。沉浸最强，代价也最实在。',
    entry: '角色页第五态（main / chat / game / skills / island）',
    facts: [
      ['单角色美术', '高 · 模型/贴图/动画，地形可程序生成', 'lo'],
      ['可自动生成度', '中 · 地形自动，道具与角色模型要人做', 'mid'],
      ['iOS 实现', 'SceneKit / RealityKit，或 Unity as a Library', 'lo']
    ],
    mount: mount
  });
})();
