/* ===== game-island/js/scheme-a.js =====
   方案 A · 等距走动岛（ISOMETRIC · WALKABLE）

   产品方的反馈很直接：他要的不是一张能点的插画，是一片能走的空间。
   所以这一版把整屏交给一块 canvas，逐格画 2:1 等距瓦片，你操控自己的
   潜水员在岛上走，相机跟着你，岛比屏幕大，道具要走过去才触发。

   一句话讲清成本：地形不是画出来的，是 world.js 用
     地形模板(3 套) × 角色种子(1 个整数) × 立绘取样配色
   跑出来的高度场。这个渲染器对三座岛没有任何特判 —— 环礁、尖岩、台地
   的差异全部来自 h[]，换角色只换参数，不换代码，也不请美术。

   数据来源（没有一处写死角色）：
     地形高度  ← GI.buildWorld(island).h
     可走范围  ← w.walkable(x,y)（从出生点泛洪出来的主岛）
     瓦片配色  ← island.island.palette.sand / water / warm，按高度分档
     天色星空  ← GI.BANDS[band].sky
     道具落位  ← w.spots（props 的相对方位吸附到最近的可走格）
     水里生物  ← island.creatures 已解锁的那些
     岛上植被  ← w.decor（world.js 按地形主题撒的点位）
     人物形象  ← island.avatar / GI.PLAYER，交给 GI.drawFigure 画
                 —— 岛上形象是十来个参数，不是一张立绘，所以画风必定统一
*/
(function () {
  var GI = (window.GI = window.GI || {});

  /* ---------- 等距投影常量 ---------- */
  var TW = 44, TH = 22, ELEV = 52;              // 瓦片宽 / 瓦片高 / 一个高度单位的抬升
  var HW = TW / 2 + 0.6, HH = TH / 2 + 0.35;    // 菱形略微外扩，盖掉相邻瓦片间的抗锯齿缝
  var VW = 390, VH = 844;                       // 手机画布，固定
  var SPD = 4.5;                                // 玩家速度（格/秒）
  var NEAR = 2.2;                               // 走到多近才弹道具交互条
  var TALK = 3.0;                               // 走到多近角色才开口
  var FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif';

  /* ---------- 颜色小工具：全部按 rgb 数组算，最后一次性转字符串 ---------- */
  function rgbOf(hex) {
    var h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mixRgb(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  // amt > 0 提亮，amt < 0 压暗
  function shadeRgb(c, amt) {
    var t = amt < 0 ? 0 : 255, p = Math.abs(amt);
    return [c[0] + (t - c[0]) * p, c[1] + (t - c[1]) * p, c[2] + (t - c[2]) * p];
  }
  function cl(v) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }
  function css(c) { return 'rgb(' + cl(c[0]) + ',' + cl(c[1]) + ',' + cl(c[2]) + ')'; }
  function cssA(c, a) { return 'rgba(' + cl(c[0]) + ',' + cl(c[1]) + ',' + cl(c[2]) + ',' + a + ')'; }

  function el(tag, cls, style) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (style) d.style.cssText = style;
    return d;
  }
  function findGame(isl, gid) {
    for (var i = 0; i < isl.games.length; i++) if (isl.games[i].id === gid) return isl.games[i];
    return null;
  }
  // 按角色 id 播种：星空每次进来位置一致，不会闪
  function seeded(str) {
    var s = 0, i;
    for (i = 0; i < str.length; i++) s = (s * 31 + str.charCodeAt(i)) % 2147483647;
    if (s <= 0) s = 12345;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }

  /* ================================================================= */
  function mount(root, isl, phone) {
    var w = GI.buildWorld(isl);
    var C = w.C, R = w.R, SEA = w.SEA;
    var band = GI.BANDS[isl.band];
    var pal = isl.island.palette;
    var rnd = seeded(isl.id);
    var dpr = Math.min(2, window.devicePixelRatio || 1);

    /* ---------------- DOM ---------------- */
    var scene = el('div', 'sa-root');
    scene.style.cssText = '--sa-accent:' + pal.accent + ';--sa-warm:' + pal.warm + ';';
    root.appendChild(scene);

    var cv = el('canvas', 'sa-cv');
    cv.width = Math.round(VW * dpr);
    cv.height = Math.round(VH * dpr);
    scene.appendChild(cv);
    var ctx = cv.getContext('2d');

    var hud = el('div', 'sa-hud');
    scene.appendChild(hud);

    /* ---------------- 高度场 → 每格颜色（只算一次，逐帧只查表） ---------------- */
    var i, j, k, idx;
    var maxH = SEA + 0.001;
    for (k = 0; k < C * R; k++) if (w.h[k] > maxH) maxH = w.h[k];

    var sandRgb = rgbOf(pal.sand);
    var warmRgb = rgbOf(pal.warm);
    var waterRgb = rgbOf(pal.water);
    var deepRgb = rgbOf(band.grad[1]);
    var accRgb = rgbOf(pal.accent);
    var skyRgb = rgbOf(band.sky[0]);
    var foamRgb = mixRgb(waterRgb, [255, 255, 255], 0.62);

    /* 装饰物配色由岛的 palette 推出来（figure.js 里那份表），
       地面分层也复用它 —— 草地和树叶因此永远是同一族绿，不会脱色。 */
    var dpal = GI.decorPalette(isl, band);
    var leafRgb = rgbOf(dpal.leaf);
    var limeRgb = mixRgb(rgbOf(dpal.stone), [255, 255, 255], 0.46);
    // 沙纹要比沙子略深才看得见 —— 浅色线画在浅色沙上等于没画
    var sandLineCol = cssA(shadeRgb(mixRgb(sandRgb, warmRgb, 0.2), -0.26), 0.22);

    var topCol = new Array(C * R);      // 地表每格一色（曲面连续，所以格与格之间看不出边）
    var wDepth = new Float32Array(C * R); // 水深（连续值，不分档）
    var wShore = new Uint8Array(C * R); // 贴岸的水：位掩码，记下哪几条边挨着陆地
    var wPhase = new Float32Array(C * R); // 波纹相位，避免逐帧重算
    var texKind = new Uint8Array(C * R);  // 沙滩纹理 0 无 / 1 贝壳线 / 2 潮痕
    var texOx = new Float32Array(C * R);  // 纹理在瓦片内的偏移（确定性，不逐帧变）
    var texOy = new Float32Array(C * R);

    /* 水色表：浅（掺白的 palette.water）→ 深（深度带的暗色）。
       档位给到 128 级，而且查表用的是连续水深不是整数档 ——
       上一版 22 档 + 逐格 Math.round 的波纹，相邻两格能差好几档，
       海面就成了一张棋盘格，那是整屏最像素的一块。 */
    var NW = 128, waterPal = [];
    var shallowRgb = mixRgb(waterRgb, [255, 255, 255], 0.34);
    var abyssRgb = shadeRgb(deepRgb, -0.30);
    for (k = 0; k < NW; k++) waterPal.push(css(mixRgb(shallowRgb, abyssRgb, k / (NW - 1))));
    var deepestCol = waterPal[NW - 1];

    /* ---------------- 地表：角点高度网格（不是台阶，是一张连续曲面） ----------------
       上一版按格画平菱形 + 落差处补侧面，那是体素画法，出来必然是方块感。
       现在改成每格画一个四角各自带高度的四边形：相邻格共用角点，
       曲面处处连续 —— 没有台阶，也就没有侧面，那条"百叶窗接缝"的坑连同
       为了绕开它而做的高度量化一起删掉了。

       角点 (ci,cj) 落在格心之间，取周围四格高度的平均；水格按海平面算，
       所以陆地是自然坡下去接住水面，海岸不再是一圈直上直下的墙。
       这一层只管画面，碰撞与相机仍走 world.js 的连续高度。 */
    var relief = maxH - SEA;
    var CW = C + 1;
    var cH = new Float32Array(CW * (R + 1));
    function hLand(ci, cj) {            // 越界与水面都按海平面算
      if (ci < 0 || cj < 0 || ci >= C || cj >= R) return SEA;
      var v = w.h[cj * C + ci];
      return v > SEA ? v : SEA;
    }
    for (j = 0; j <= R; j++) {
      for (i = 0; i <= C; i++) {
        cH[j * CW + i] = (hLand(i - 1, j - 1) + hLand(i, j - 1) +
                          hLand(i - 1, j) + hLand(i, j)) * 0.25;
      }
    }
    // 再抹一遍：海岸线的锯齿是逐格噪声留下的，平滑掉才有软胶模型那种圆边
    var cH2 = new Float32Array(cH.length);
    for (j = 0; j <= R; j++) {
      for (i = 0; i <= C; i++) {
        var acc = 0, cnt = 0;
        for (var sj = -1; sj <= 1; sj++) for (var si = -1; si <= 1; si++) {
          var qi = i + si, qj = j + sj;
          if (qi < 0 || qj < 0 || qi > C || qj > R) continue;
          var wt = (si === 0 && sj === 0) ? 4 : 1;
          acc += cH[qj * CW + qi] * wt; cnt += wt;
        }
        cH2[j * CW + i] = acc / cnt;
      }
    }
    cH = cH2;

    /* 打光专用的第二张、更平的高度场。
       world.js 的小尺度噪声每三格一个起伏，直接拿它算法线，明暗会跟着噪声
       每三格翻一次面 —— 屏幕上就是一条条平行的斜纹。多抹几遍之后
       法线只反映大的地形起伏（沙丘、崖坡），斜纹消失，形体反而更清楚。 */
    var cL = cH;
    for (var lp = 0; lp < 3; lp++) {
      var nx2 = new Float32Array(cL.length);
      for (j = 0; j <= R; j++) for (i = 0; i <= C; i++) {
        var la = 0, ln = 0;
        for (var lj = -1; lj <= 1; lj++) for (var li = -1; li <= 1; li++) {
          var pi = i + li, pj = j + lj;
          if (pi < 0 || pj < 0 || pi > C || pj > R) continue;
          la += cL[pj * CW + pi]; ln++;
        }
        nx2[j * CW + i] = la / ln;
      }
      cL = nx2;
    }

    // 实体站在这张曲面上：角点双线性插值，人才不会陷进地里或浮空
    function hR(x, y) {
      var fx = x + 0.5, fy = y + 0.5;         // 格心 (i,j) 对应角点坐标 (i+.5, j+.5)
      var i0 = Math.floor(fx), j0 = Math.floor(fy);
      if (i0 < 0) i0 = 0; if (j0 < 0) j0 = 0;
      if (i0 > C - 1) i0 = C - 1; if (j0 > R - 1) j0 = R - 1;
      var tx = fx - i0, ty = fy - j0;
      var a = cH[j0 * CW + i0], b = cH[j0 * CW + i0 + 1];
      var c2 = cH[(j0 + 1) * CW + i0], d2 = cH[(j0 + 1) * CW + i0 + 1];
      var v = (a * (1 - tx) + b * tx) * (1 - ty) + (c2 * (1 - tx) + d2 * tx) * ty;
      return v > SEA ? v : SEA;
    }

    /* ---------------- 地表配色 ----------------
       软胶模型的明暗跨度很窄 —— 上一版从 -0.30 压到 +0.32 是"复古游戏"的
       高反差打法，配上橄榄绿土黄就成了像素画。这里把跨度收到三分之一，
       整体往高明度低饱和推，Sunlit 再额外提亮，对齐 Dive Buddy 那种影棚柔光。 */
    var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    var LIFT = isl.band === 'sunlit' ? 0.16 : isl.band === 'twilight' ? 0.02 : isl.band === 'midnight' ? -0.05 : -0.10;
    var DESAT = 0.22;
    function desat(c) {
      var g = c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114;
      return mixRgb(c, [g, g, g], DESAT);
    }
    for (j = 0; j < R; j++) {
      for (i = 0; i < C; i++) {
        idx = j * C + i;
        var hv = w.h[idx];
        // 波纹相位：频率压得很低，一道涌横跨二十来格才有海面的样子。
        // 上一版 0.55/0.42 意味着每格换一个相位，出来的是棋盘不是波
        wPhase[idx] = i * 0.30 + j * 0.23;
        if (hv > SEA) {
          /* 三件事叠出地貌：
             1) 高度分档 —— 浅滩偏湿沙、中段草绿、高处泛石灰白；
             2) 坡向明暗 —— 法线直接从这一格的四个角点算，光从左上来。
                环礁只有 0.2 的落差，全靠这一层才不至于是一张白纸；
             3) 抖动只能用 Bayer 那种极小幅度的，肉眼级的噪声抖动是"每格都看得见"的元凶。 */
          var c00 = cL[j * CW + i], c10 = cL[j * CW + i + 1];
          var c01 = cL[(j + 1) * CW + i], c11 = cL[(j + 1) * CW + i + 1];
          var dhx = ((c10 + c11) - (c00 + c01)) * 0.5;   // 沿 +i（屏幕右下）
          var dhy = ((c01 + c11) - (c00 + c10)) * 0.5;   // 沿 +j（屏幕左下）
          var lit = Math.max(-0.13, Math.min(0.15, (-dhx * 1.0 - dhy * 0.5) * (5.0 / relief)));
          var hRel = (hv - SEA) / relief;
          var base = mixRgb(sandRgb, warmRgb, Math.min(0.30, hRel * 0.30));
          // 中段草地：以 hRel≈0.40 为峰的一条绿带，两头自然收掉
          var gw = (1 - Math.abs(hRel - 0.40) / 0.38) * 0.52;
          if (gw > 0) base = mixRgb(base, leafRgb, gw);
          /* 湿沙滩：越贴海越往浅水色靠，最边上那圈几乎跟水同色。
             陆地和水的边界永远是逐格的锯齿（这是格子地图的本质），
             消不掉，但可以让它两边色差足够小 —— 看得见的就只剩那圈软浪花。 */
          if (hRel < 0.20) {
            var wetT = 1 - hRel / 0.20;
            base = mixRgb(base, foamRgb, 0.34 * wetT);
            base = mixRgb(base, shallowRgb, 0.52 * wetT * wetT);
          }
          if (hRel > 0.60) base = mixRgb(base, limeRgb, (hRel - 0.60) / 0.40 * 0.40); // 高地石灰白
          /* 抖动：明暗跨度收窄之后，整片沙滩的渐变只跨十来个 8bit 色阶，
             相邻格四舍五入到同一个整数，就会显出一圈圈等高线似的色带（马赫带）。
             按 4×4 Bayer 加 ±1.5/255 就能打散，肉眼看不出噪点。 */
          var dth = (BAYER[(j & 3) * 4 + (i & 3)] / 16 - 0.47) * 0.013;
          topCol[idx] = css(shadeRgb(desat(base), -0.10 + hRel * 0.20 + lit + LIFT + dth));
          // 低海拔瓦片撒贝壳线 / 潮痕：用瓦片索引做确定性伪随机，逐帧一致
          if (hRel < 0.30) {
            var hsh = ((i * 73856093) ^ (j * 19349663)) >>> 0;
            if ((hsh >>> 4) % 100 < 26) {
              texKind[idx] = ((hsh >>> 11) % 100) < 52 ? 1 : 2;
              texOx[idx] = (((hsh >>> 17) % 100) / 100 - 0.5) * 16;
              texOy[idx] = (((hsh >>> 24) % 100) / 100 - 0.5) * 7;
            }
          }
        } else {
          wDepth[idx] = ((SEA - hv) / SEA) * (NW - 1) * 0.78;
        }
      }
    }

    /* 水深再抹两遍：海底噪声本身是逐格的，直接拿来上色照样是棋盘。
       抹平之后由浅到深是一条连续的坡，格与格之间差不到一档，网格就消失了。 */
    (function () {
      var tmp = new Float32Array(C * R);
      for (var pass = 0; pass < 2; pass++) {
        for (var jj2 = 0; jj2 < R; jj2++) for (var ii2 = 0; ii2 < C; ii2++) {
          var id4 = jj2 * C + ii2;
          if (w.h[id4] > SEA) { tmp[id4] = wDepth[id4]; continue; }
          var a2 = 0, n2 = 0;
          for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
            var qi = ii2 + di, qj = jj2 + dj;
            if (qi < 0 || qj < 0 || qi >= C || qj >= R) continue;
            if (w.h[qj * C + qi] > SEA) continue;         // 别把陆地拉进平均里
            a2 += wDepth[qj * C + qi]; n2++;
          }
          tmp[id4] = n2 ? a2 / n2 : wDepth[id4];
        }
        wDepth.set(tmp);
      }
    })();

    /* 岸线：贴着陆地的那圈水单独提亮。掩码同时记下是哪几条边挨着陆地，
       画浪花弧的时候只沿这几条边描，水面才不是一块死平的蓝。
       位：1 = +i 边（右下） 2 = -i 边（左上） 4 = +j 边（左下） 8 = -j 边（右上） */
    for (j = 0; j < R; j++) for (i = 0; i < C; i++) {
      idx = j * C + i;
      if (w.h[idx] > SEA) continue;
      var msk = 0;
      if (w.land(i + 1, j)) msk |= 1;
      if (w.land(i - 1, j)) msk |= 2;
      if (w.land(i, j + 1)) msk |= 4;
      if (w.land(i, j - 1)) msk |= 8;
      wShore[idx] = msk;
    }

    /* 浅滩：贴岸提亮不能只提亮"紧挨陆地的那一格"。
       那样得到的是一条一格宽的亮环，环的形状就是逐格的海岸线，
       整圈看过去是一道楼梯 —— 上一版海边最扎眼的地方。
       改成一张连续的近岸场：贴岸=1，往外扩散着衰减，提亮按它的值给，
       浅到深就是一条软过渡，看不出格子。 */
    var wNear = new Float32Array(C * R);
    for (j = 0; j < R; j++) for (i = 0; i < C; i++) {
      idx = j * C + i;
      if (w.h[idx] <= SEA && wShore[idx]) wNear[idx] = 1;
    }
    (function () {
      var tmp = new Float32Array(C * R);
      for (var pass = 0; pass < 4; pass++) {
        for (var jj3 = 0; jj3 < R; jj3++) for (var ii3 = 0; ii3 < C; ii3++) {
          var id5 = jj3 * C + ii3;
          if (w.h[id5] > SEA) { tmp[id5] = 0; continue; }
          var a3 = 0, n3 = 0;
          for (var dj2 = -1; dj2 <= 1; dj2++) for (var di2 = -1; di2 <= 1; di2++) {
            var qi2 = ii3 + di2, qj2 = jj3 + dj2;
            if (qi2 < 0 || qj2 < 0 || qi2 >= C || qj2 >= R) continue;
            if (w.h[qj2 * C + qi2] > SEA) { a3 += 1; n3++; continue; }   // 陆地按 1 算，岸边才不会被拉低
            a3 += wNear[qj2 * C + qi2]; n3++;
          }
          tmp[id5] = n3 ? a3 / n3 : 0;
        }
        wNear.set(tmp);
      }
    })();

    /* ---------------- 玩家 / 相机 / NPC ---------------- */
    // dist 是累计走过的格数，drawFigure 的 walk 相位直接由它推，走多快步频就多快
    var pl = { x: w.spawn.x, y: w.spawn.y, dist: 0, moving: false, face: 1 };
    var cam = { x: w.spawn.x, y: w.spawn.y, h: hR(w.spawn.x, w.spawn.y) };
    var bx0 = w.bounds.minI - 6, bx1 = w.bounds.maxI + 6;
    var by0 = w.bounds.minJ - 6, by1 = w.bounds.maxJ + 6;

    var npc = {
      x: w.npc.x, y: w.npc.y, tx: w.npc.x, ty: w.npc.y,
      wait: 1.5, talk: 0, dist: 0, moving: false, face: -1
    };

    /* 人物一律走 GI.drawFigure：角色的十来个参数来自 island.avatar，
       玩家来自 GI.PLAYER。没有立绘贴片，所以角色和地形必定是同一套画风。 */
    var av = isl.avatar || {};
    var npcOpt = {
      skin: av.skin || '#f0c9a8', hair: av.hair || '#2a2233', hairHi: av.hairHi || null,
      suit: av.suit || '#221d2b', suitHi: av.suitHi || '#3b3350',
      accent: av.accent || pal.accent,
      hairStyle: av.hairStyle || 'short', prop: av.prop || 'none',
      face: 1, walk: 0, moving: false, t: 0
    };
    var PL = GI.PLAYER || {};
    var plOpt = {
      skin: PL.skin || '#f4d2b4', hair: PL.hair || '#1f4a55', hairHi: PL.hairHi || null,
      suit: PL.suit || '#2e8f92', suitHi: PL.suitHi || '#49bdb4',
      accent: PL.accent || '#7FE9D4',
      hairStyle: PL.hairStyle || 'hood', prop: PL.prop || 'none',
      face: 1, walk: 0, moving: false, t: 0
    };
    var PL_H = 46, NPC_H = 52;        // 角色比玩家高一头，远远看一眼就知道谁是谁
    var npcPh = rnd() * 6.283;        // 待机呼吸的相位偏移，三座岛不同步

    var trail = [];    // 氧气泡尾迹
    var ping = null;   // 点地面的落点圈
    var target = null; // 点地面走的目标
    var blocked = 0;

    /* ---------------- 水里的生物：沿圆弧慢慢游 ---------------- */
    var ccx = (w.bounds.minI + w.bounds.maxI) / 2;
    var ccy = (w.bounds.minJ + w.bounds.maxJ) / 2;
    var crad = Math.max(w.bounds.maxI - w.bounds.minI, w.bounds.maxJ - w.bounds.minJ) / 2;
    var swimmers = [];
    isl.creatures.forEach(function (key, n) {
      var def = GI.CREATURES[key];
      if (!def) return;
      swimmers.push({
        glyph: def.glyph,
        r: crad + 3.2 + (n % 4) * 2.4,
        a0: n * 1.73,
        sp: (0.05 + (n % 3) * 0.016) * (n % 2 ? 1 : -1),
        sz: 15 + (n % 3) * 3
      });
    });

    /* ---------------- 岛上的装饰物：world.js 已经撒好点位，这里只管画 ----------------
       w.decor 按 x+y 排过序，逐帧只取相机可见的那一段进实体队列。 */
    var decor = w.decor || [];
    var DECOR_H = 34;                 // 基础像素高度，再乘 d.s

    /* ---------------- 水面反光：几点会呼吸的高光，海面才不是一块塑料布 ---------------- */
    var glints = [];
    for (k = 0; k < 14; k++) {
      for (var gtry = 0; gtry < 24; gtry++) {
        var gx0 = w.bounds.minI - 4 + rnd() * (w.bounds.maxI - w.bounds.minI + 8);
        var gy0 = w.bounds.minJ - 4 + rnd() * (w.bounds.maxJ - w.bounds.minJ + 8);
        if (!w.land(Math.floor(gx0), Math.floor(gy0))) {
          glints.push({ x: gx0, y: gy0, ph: rnd() * 6.283, r: 3.4 + rnd() * 3.6 });
          break;
        }
      }
    }

    /* ---------------- 星点（只在天色暗的带出现） ---------------- */
    var starN = isl.band === 'midnight' ? 46 : isl.band === 'twilight' ? 22 : isl.band === 'abyss' ? 54 : 0;
    var stars = [];
    for (k = 0; k < starN; k++) {
      stars.push({ x: rnd() * VW, y: 26 + rnd() * 150, s: rnd() < 0.24 ? 1.7 : 1.1, a: 0.35 + rnd() * 0.5, ph: rnd() * 6.3 });
    }

    /* ---------------- 飞鸟：三段折线，白天两三只，夜里换成淡剪影 ---------------- */
    var birdN = isl.band === 'sunlit' ? 3 : isl.band === 'abyss' ? 0 : 2;
    var birdCol = isl.band === 'sunlit' ? 'rgba(40,48,72,.40)' : 'rgba(222,230,255,.20)';
    var birds = [];
    for (k = 0; k < birdN; k++) {
      birds.push({
        x: rnd() * VW, y: 46 + rnd() * 116,
        sp: 9 + rnd() * 13, dir: rnd() < 0.5 ? -1 : 1,
        sz: 3.6 + rnd() * 2.4, ph: rnd() * 6.283
      });
    }

    /* ---------------- 缓存的渐变 ---------------- */
    var skyGrad = ctx.createLinearGradient(0, 0, 0, VH);
    skyGrad.addColorStop(0, band.sky[0]);
    skyGrad.addColorStop(1, band.sky[1]);
    var hazeGrad = ctx.createLinearGradient(0, 0, 0, VH * 0.42);
    hazeGrad.addColorStop(0, cssA(skyRgb, 0.88));
    hazeGrad.addColorStop(0.34, cssA(skyRgb, 0.34));
    hazeGrad.addColorStop(1, cssA(skyRgb, 0));
    /* 暗角按深度带给：Sunlit 只压一点点。
       固定 .48 的重暗角是"整座岛看着发闷"的直接原因 —— 影棚柔光的东西
       四周不该是黑的，越靠 Abyss 才越需要这层压迫感。 */
    var vigA = isl.band === 'sunlit' ? 0.13 : isl.band === 'twilight' ? 0.28 : isl.band === 'midnight' ? 0.42 : 0.52;
    var vig = ctx.createRadialGradient(VW / 2, VH * 0.5, VH * 0.28, VW / 2, VH * 0.5, VH * 0.82);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(4,5,14,' + vigA + ')');

    /* ================= HUD ================= */
    var nav = el('div', 'navbar');
    nav.innerHTML =
      '<div class="nb-back" data-role="back">‹</div>' +
      '<div class="sa-title">' +
        '<div class="nb-title">' + isl.island.name + '</div>' +
        '<div class="nb-sub">' + isl.island.zh + ' · ' + isl.name + '</div>' +
      '</div>' +
      '<div class="nb-right">' +
        '<span class="band-chip band-' + isl.band + '">' + band.name + '</span>' +
        '<span class="bub-pill" data-role="wallet">🫧 ' + isl.bubbles + '</span>' +
      '</div>';
    hud.appendChild(nav);
    var wallet = nav.querySelector('[data-role="wallet"]');
    nav.querySelector('[data-role="back"]').onclick = function () {
      GI.toast(phone, '返回 ' + isl.name + ' 的角色页');
    };

    // 顶部只留界面本身：返回 / 岛名 / 深度带 / 气泡 / 小地图。
    // 时辰天气、可走格数、占岛域这类统计文字全部撤掉 —— 产品方要的是 demo，不是说明书。

    // 小地图
    var mini = el('canvas', 'sa-mini');
    mini.width = Math.round(84 * dpr);
    mini.height = Math.round(84 * dpr);
    hud.appendChild(mini);
    var mctx = mini.getContext('2d');

    var readout = el('div', 'sa-readout');
    readout.textContent = '— fps';
    hud.appendChild(readout);

    var joyEl = el('div', 'sa-joy');
    var knob = el('div', 'sa-joy-knob');
    joyEl.appendChild(knob);
    hud.appendChild(joyEl);

    // Dive Buddy 只留角色文案，不带任何操作说明，几秒后自己淡出
    var buddy = el('div', 'sa-buddy buddy');
    buddy.innerHTML =
      '<div class="buddy-av">🫧</div>' +
      '<div class="buddy-tx"><span class="buddy-tag">DIVE BUDDY</span>' + isl.buddyLine + '</div>';
    hud.appendChild(buddy);
    var buddyTimer = setTimeout(function () { buddy.classList.add('off'); }, 4600);

    var bar = el('div', 'sa-bar');
    hud.appendChild(bar);

    function onDone(reward) {
      isl.bubbles += reward;
      wallet.textContent = '🫧 ' + isl.bubbles;
      GI.fx.bubbles(phone, 330, 96, 6);
    }

    /* ================= 小地图静态底图 ================= */
    var uMin = 1e9, uMax = -1e9, vMin = 1e9, vMax = -1e9;
    for (j = 0; j < R; j++) for (i = 0; i < C; i++) {
      if (!w.reach[j * C + i]) continue;
      var uu = i - j, vv = i + j;
      if (uu < uMin) uMin = uu; if (uu > uMax) uMax = uu;
      if (vv < vMin) vMin = vv; if (vv > vMax) vMax = vv;
    }
    if (uMin > uMax) { uMin = -1; uMax = 1; vMin = 0; vMax = 2; }
    var mS = Math.min(72 / (uMax - uMin + 3), 72 / (vMax - vMin + 3));
    var mOx = 42 - (uMin + uMax) / 2 * mS, mOy = 42 - (vMin + vMax) / 2 * mS;
    function mpt(x, y) { return [(x - y) * mS + mOx, (x + y) * mS + mOy]; }

    var miniBg = document.createElement('canvas');
    miniBg.width = mini.width; miniBg.height = mini.height;
    (function () {
      var b = miniBg.getContext('2d');
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      var dot = Math.max(1.3, mS * 1.7);
      for (var jj = 0; jj < R; jj++) for (var ii = 0; ii < C; ii++) {
        var id2 = jj * C + ii;
        if (w.h[id2] <= SEA) continue;
        var reachable = !!w.reach[id2];
        var hr = (w.h[id2] - SEA) / (maxH - SEA);
        b.fillStyle = reachable
          ? cssA(shadeRgb(sandRgb, -0.18 + hr * 0.46), 0.94)
          : cssA(sandRgb, 0.16);
        var p = mpt(ii + 0.5, jj + 0.5);
        b.fillRect(p[0] - dot / 2, p[1] - dot / 2, dot, dot);
      }
    })();

    function drawMini() {
      mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      mctx.clearRect(0, 0, 84, 84);
      mctx.drawImage(miniBg, 0, 0, 84, 84);
      var p;
      // 道具
      for (var n = 0; n < w.spots.length; n++) {
        p = mpt(w.spots[n].x, w.spots[n].y);
        mctx.fillStyle = w.spots[n].game ? cssA(accRgb, 0.95) : 'rgba(255,255,255,.42)';
        mctx.beginPath(); mctx.arc(p[0], p[1], 2.1, 0, 6.284); mctx.fill();
      }
      // 角色
      p = mpt(npc.x, npc.y);
      mctx.fillStyle = css(warmRgb);
      mctx.beginPath(); mctx.arc(p[0], p[1], 2.4, 0, 6.284); mctx.fill();
      // 你
      p = mpt(pl.x, pl.y);
      mctx.strokeStyle = 'rgba(255,255,255,.9)'; mctx.lineWidth = 1.4;
      mctx.beginPath(); mctx.arc(p[0], p[1], 4.2, 0, 6.284); mctx.stroke();
      mctx.fillStyle = '#fff';
      mctx.beginPath(); mctx.arc(p[0], p[1], 2.2, 0, 6.284); mctx.fill();
    }

    /* ================= 输入 ================= */
    var joy = { on: false, dx: 0, dy: 0 };
    var keys = {};
    var hot = false;
    var alive = true;

    function joyUpd(e) {
      var r = joyEl.getBoundingClientRect();
      var dx = e.clientX - (r.left + r.width / 2);
      var dy = e.clientY - (r.top + r.height / 2);
      var rad = r.width / 2;
      var m = Math.sqrt(dx * dx + dy * dy);
      var lim = Math.min(m, rad), kk = m > 0 ? lim / m : 0;
      knob.style.transform = 'translate(' + (dx * kk) + 'px,' + (dy * kk) + 'px)';
      var pw = rad > 0 ? lim / rad : 0;
      if (pw < 0.18 || m === 0) { joy.dx = 0; joy.dy = 0; return; }
      joy.dx = dx / m * pw; joy.dy = dy / m * pw;
    }
    function joyEnd() {
      joy.on = false; joy.dx = 0; joy.dy = 0;
      knob.style.transform = 'translate(0,0)';
      joyEl.classList.remove('on');
    }
    joyEl.addEventListener('pointerdown', function (e) {
      e.preventDefault(); e.stopPropagation();
      joy.on = true; joyEl.classList.add('on');
      try { joyEl.setPointerCapture(e.pointerId); } catch (x) {}
      joyUpd(e);
    });
    joyEl.addEventListener('pointermove', function (e) { if (joy.on) { e.preventDefault(); joyUpd(e); } });
    joyEl.addEventListener('pointerup', function (e) { e.preventDefault(); joyEnd(); });
    joyEl.addEventListener('pointercancel', joyEnd);
    function onWinUp() { if (joy.on) joyEnd(); }
    window.addEventListener('pointerup', onWinUp);

    // 点地面走：屏幕坐标反算成格坐标（等距逆变换 + 两轮高度回代）
    var ox = 0, oy = 0;
    function screenToGrid(mx, my) {
      var sx = mx - ox, sy = my - oy, x, y, it;
      x = sx / TW + sy / TH; y = -sx / TW + sy / TH;
      for (it = 0; it < 3; it++) {
        var sy2 = sy + hR(x, y) * ELEV;
        x = sx / TW + sy2 / TH; y = -sx / TW + sy2 / TH;
      }
      return { x: x, y: y };
    }
    cv.addEventListener('pointerdown', function (e) {
      if (phone.querySelector('.gm.on')) return;
      var r = cv.getBoundingClientRect();
      var mx = (e.clientX - r.left) / r.width * VW;
      var my = (e.clientY - r.top) / r.height * VH;
      var g = screenToGrid(mx, my);
      target = { x: g.x, y: g.y };
      blocked = 0;
      ping = { x: g.x, y: g.y, t: 0 };
      buddy.classList.add('off');
    });

    // 键盘：只在鼠标悬在这台手机上时才响应，否则四栏会一起动
    var KMAP = {
      w: 'u', arrowup: 'u', s: 'd', arrowdown: 'd',
      a: 'l', arrowleft: 'l', d: 'r', arrowright: 'r'
    };
    function onKey(e) {
      if (!hot || !e.key) return;
      var m = KMAP[String(e.key).toLowerCase()];
      if (!m) return;
      e.preventDefault();
      keys[m] = e.type === 'keydown';
    }
    function onEnter() { hot = true; }
    function onLeave() { hot = false; keys = {}; }
    function onBlur() { keys = {}; joyEnd(); }
    phone.addEventListener('pointerenter', onEnter);
    phone.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', onBlur);

    /* ================= 交互条 ================= */
    var curSpot = null;
    function syncBar() {
      var best = null, bd = NEAR;
      for (var n = 0; n < w.spots.length; n++) {
        var s = w.spots[n];
        var dx = s.x - pl.x, dy = s.y - pl.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < bd) { bd = d; best = s; }
      }
      if (best === curSpot) return;
      curSpot = best;
      if (!best) { bar.classList.remove('on'); return; }
      var g = best.game ? findGame(isl, best.game) : null;
      bar.innerHTML =
        '<span class="sa-bar-e">' + best.emoji + '</span>' +
        '<div class="sa-bar-t"><b>' + best.label + '</b><span>' + best.zh +
        (g ? ' · ' + g.zh + ' · ' + g.min + ' min' : '') + '</span></div>' +
        (g ? '<button class="sa-bar-go">开始</button>'
           : '<span class="sa-bar-note">' + (best.note || '今天没有新的动静') + '</span>');
      if (g) bar.querySelector('.sa-bar-go').onclick = function () { GI.play(phone, isl, g, onDone); };
      bar.classList.add('on');
      buddy.classList.add('off');
    }

    /* ================= 步进 ================= */
    function step(dt) {
      var busy = !!phone.querySelector('.gm.on');
      var ix = 0, iy = 0;   // 屏幕空间输入
      if (!busy) {
        if (joy.on && (joy.dx || joy.dy)) { ix = joy.dx; iy = joy.dy; }
        else {
          if (keys.u) iy -= 1; if (keys.d) iy += 1;
          if (keys.l) ix -= 1; if (keys.r) ix += 1;
        }
      }
      var wx = 0, wy = 0;
      if (ix || iy) {
        target = null;
        // 屏幕方向 → 世界方向，用的就是等距逆变换
        wx = ix / TW + iy / TH; wy = -ix / TW + iy / TH;
        var m = Math.sqrt(wx * wx + wy * wy);
        var pw = Math.min(1, Math.sqrt(ix * ix + iy * iy));
        if (m > 0) { wx = wx / m * pw; wy = wy / m * pw; }
      } else if (target && !busy) {
        var tx = target.x - pl.x, ty = target.y - pl.y;
        var td = Math.sqrt(tx * tx + ty * ty);
        if (td < 0.16) target = null;
        else { wx = tx / td; wy = ty / td; }
      }

      pl.moving = false;
      if (wx || wy) {
        var px0 = pl.x, py0 = pl.y;
        var nx = pl.x + wx * SPD * dt, ny = pl.y + wy * SPD * dt;
        // 先整体走，撞了再分别试 x / y，沿海岸线滑而不是卡死
        if (w.walkable(nx, ny)) { pl.x = nx; pl.y = ny; pl.moving = true; blocked = 0; }
        else if (w.walkable(nx, pl.y)) { pl.x = nx; pl.moving = true; blocked += dt; }
        else if (w.walkable(pl.x, ny)) { pl.y = ny; pl.moving = true; blocked += dt; }
        else { blocked += dt; }
        if (blocked > 0.8) { target = null; blocked = 0; }
        if (pl.moving) {
          pl.dist += Math.sqrt((pl.x - px0) * (pl.x - px0) + (pl.y - py0) * (pl.y - py0));
          pl.face = (wx - wy) >= 0 ? 1 : -1;
          buddy.classList.add('off');
        }
      }

      // 氧气泡尾迹
      if (pl.moving) {
        pl.bubT = (pl.bubT || 0) + dt;
        if (pl.bubT > 0.2 && trail.length < 26) {
          pl.bubT = 0;
          trail.push({ x: pl.x, y: pl.y, z: 26, life: 1.5, r: 1.4 + Math.random() * 1.8, dx: (Math.random() - 0.5) * 8 });
        }
      }
      for (var n = trail.length - 1; n >= 0; n--) {
        var b = trail[n];
        b.life -= dt; b.z += dt * 26;
        if (b.life <= 0) trail.splice(n, 1);
      }
      if (ping) { ping.t += dt; if (ping.t > 0.95) ping = null; }

      // 相机：lerp 跟随并限在陆地包围盒外扩 6 格
      var kf = Math.min(1, dt * 4.2);
      cam.x += (pl.x - cam.x) * kf;
      cam.y += (pl.y - cam.y) * kf;
      cam.h += (hR(pl.x, pl.y) - cam.h) * Math.min(1, dt * 3);
      if (cam.x < bx0) cam.x = bx0; if (cam.x > bx1) cam.x = bx1;
      if (cam.y < by0) cam.y = by0; if (cam.y > by1) cam.y = by1;

      // NPC 在待机点 3 格内极慢踱步：每 4-7 秒换一个目标，走到了就站一会儿
      npc.wait -= dt;
      npc.moving = false;
      var ndx = npc.tx - npc.x, ndy = npc.ty - npc.y;
      var nd = Math.sqrt(ndx * ndx + ndy * ndy);
      if (nd > 0.1 && npc.wait < 3.2) {
        var nspd = 0.85 * dt;
        var mx2 = npc.x + ndx / nd * nspd, my2 = npc.y + ndy / nd * nspd;
        if (w.walkable(mx2, my2)) {
          npc.x = mx2; npc.y = my2;
          npc.moving = true;
          npc.dist += nspd;
          npc.face = (ndx - ndy) >= 0 ? 1 : -1;
        } else { npc.tx = npc.x; npc.ty = npc.y; }
      }
      if (npc.wait <= 0) {
        npc.wait = 4 + Math.random() * 3;
        for (var tries = 0; tries < 12; tries++) {
          var a = Math.random() * 6.283, rr = Math.random() * 3;
          var qx = w.npc.x + Math.cos(a) * rr, qy = w.npc.y + Math.sin(a) * rr;
          if (w.walkable(qx, qy)) { npc.tx = qx; npc.ty = qy; break; }
        }
      }
      var pdx = npc.x - pl.x, pdy = npc.y - pl.y;
      var near = Math.sqrt(pdx * pdx + pdy * pdy) < TALK;
      npc.talk += ((near ? 1 : 0) - npc.talk) * Math.min(1, dt * 5);

      // 飞鸟横着飘，出屏就从另一边回来
      for (var bi = 0; bi < birds.length; bi++) {
        var bd = birds[bi];
        bd.x += bd.sp * bd.dir * dt;
        if (bd.x < -40) bd.x = VW + 40;
        if (bd.x > VW + 40) bd.x = -40;
      }

      syncBar();
    }

    /* ================= 绘制 ================= */
    var now = 0;

    function isoX(x, y) { return (x - y) * (TW / 2); }
    function isoY(x, y, h) { return (x + y) * (TH / 2) - h * ELEV; }

    function diamond(cxp, cyp) {
      ctx.beginPath();
      ctx.moveTo(cxp, cyp - HH);
      ctx.lineTo(cxp + HW, cyp);
      ctx.lineTo(cxp, cyp + HH);
      ctx.lineTo(cxp - HW, cyp);
      ctx.closePath();
      ctx.fill();
    }

    function roundRect(x, y, ww, hh, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + ww - r, y); ctx.quadraticCurveTo(x + ww, y, x + ww, y + r);
      ctx.lineTo(x + ww, y + hh - r); ctx.quadraticCurveTo(x + ww, y + hh, x + ww - r, y + hh);
      ctx.lineTo(x + r, y + hh); ctx.quadraticCurveTo(x, y + hh, x, y + hh - r);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    function speech(cxp, topY, text, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = '600 11px ' + FONT;
      var maxW = 146, lines = [], cur = '', n;
      for (n = 0; n < text.length; n++) {
        var t = cur + text.charAt(n);
        if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = text.charAt(n); }
        else cur = t;
      }
      if (cur) lines.push(cur);
      var wm = 0;
      for (n = 0; n < lines.length; n++) wm = Math.max(wm, ctx.measureText(lines[n]).width);
      var bw = wm + 22, bh = lines.length * 15 + 14;
      var bx = cxp - bw / 2, by = topY - bh - 10;
      roundRect(bx, by, bw, bh, 10);
      ctx.fillStyle = 'rgba(14,16,28,.80)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cxp - 5, by + bh - 1); ctx.lineTo(cxp, by + bh + 7); ctx.lineTo(cxp + 5, by + bh - 1);
      ctx.closePath(); ctx.fillStyle = 'rgba(14,16,28,.80)'; ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.94)';
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (n = 0; n < lines.length; n++) ctx.fillText(lines[n], cxp, by + 8 + n * 15);
      ctx.restore();
    }

    /* 玩家：GI.PLAYER 那套参数（潜水头罩 + 面镜 + 气泡），和角色同一个绘制器 */
    function drawPlayer(sx, sy) {
      GI.figureShadow(ctx, sx, sy, 9.6, 0.30);
      plOpt.face = pl.face;
      plOpt.walk = pl.dist * 0.62;      // 玩家 4.5 格/秒，系数压低一点步频才不乱
      plOpt.moving = pl.moving;
      plOpt.t = now;
      GI.drawFigure(ctx, sx, sy, PL_H, plOpt);
    }

    /* 角色站着的时候按手上的道具做个小动作。
       figure.js 一个字都不改 —— 只在外面套一层极小的位移 / 旋转 / 剪切，
       再给 t 一点相位偏移，待机呼吸和小动作就对上了拍。 */
    var gDy = 0, gRot = 0, gSkew = 0, gT = 0;
    function npcGesture() {
      gDy = 0; gRot = 0; gSkew = 0; gT = now + npcPh;
      if (npc.moving) return;
      if (npcOpt.prop === 'mic') {
        // 拿麦的：每 5.2 秒抬一次手，一个短促的前倾
        var q = (now % 5.2) / 5.2;
        var e = q < 0.24 ? Math.sin(q / 0.24 * Math.PI) : 0;
        gRot = -0.055 * e;
        gDy = -2.4 * e;
        gT = now + npcPh + e * 1.6;
      } else if (npcOpt.prop === 'sticks') {
        // 拿鼓槌的：手腕小幅打拍，约 120 BPM
        var b2 = now * 4.2;
        gDy = -Math.abs(Math.sin(b2)) * 1.6;
        gRot = Math.sin(b2 * 0.5) * 0.02;
        gT = now * 1.7 + npcPh;
      } else if (npcOpt.prop === 'coat') {
        // 长外套：衣摆极慢地飘，用一点水平剪切做出来
        gSkew = Math.sin(now * 0.62 + npcPh) * 0.028;
        gT = now * 0.72 + npcPh;
      }
    }

    function drawNpc(sx, sy) {
      GI.figureShadow(ctx, sx, sy, 11, 0.32);
      npcGesture();
      ctx.save();
      ctx.translate(sx, sy + gDy);
      if (gRot) ctx.rotate(gRot * npc.face);
      if (gSkew) ctx.transform(1, 0, gSkew, 1, 0, 0);
      ctx.translate(-sx, -sy);
      npcOpt.face = npc.face;
      npcOpt.walk = npc.dist * 1.1;     // 角色 0.85 格/秒，就是一步一步慢慢踱
      npcOpt.moving = npc.moving;
      npcOpt.t = gT;
      GI.drawFigure(ctx, sx, sy, NPC_H, npcOpt);
      ctx.restore();
      labels.push([isl.name, sx, sy + 6, 0.92]);
      if (npc.talk > 0.02) speech(sx, sy - NPC_H - 4, isl.island.line, npc.talk);
    }

    /* 装饰物：和人物同一套画风、同一套投影，只是参数从 w.decor 来 */
    function drawDecorEnt(sx, sy, e) {
      var d = e.d, hh = DECOR_H * d.s;
      GI.figureShadow(ctx, sx, sy, 4.2 + 4.4 * d.s, 0.13);
      if (d.f === -1) {
        ctx.save();
        ctx.translate(sx, sy); ctx.scale(-1, 1); ctx.translate(-sx, -sy);
        GI.drawDecor(ctx, sx, sy, hh, d.t, dpal, now, d.k);
        ctx.restore();
      } else {
        GI.drawDecor(ctx, sx, sy, hh, d.t, dpal, now, d.k);
      }
    }

    /* 水面反光：贴在海平面上的一道细高光 */
    function drawGlint(sx, sy, e) {
      var g = e.d;
      var q = Math.sin(now * 1.05 + g.ph);
      if (q <= 0) return;
      ctx.save();
      ctx.globalAlpha = 0.46 * q * q;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(sx, sy, g.r * 2.1, g.r * 0.42, 0, 0, 6.284);
      ctx.fill();
      ctx.restore();
    }

    /* 道具落点：贴地椭圆 + 一圈虚线 + 一圈缓慢旋转的小刻度。
       有玩法的用 palette.accent 脉冲，没玩法的只留一圈灰白。 */
    function drawSpot(sp, sx, sy) {
      var live = !!sp.game;
      var pulse = live ? 0.6 + 0.4 * Math.sin(now * 2.2 + sp.__ph) : 0.3;
      var q, n2, a2, c2, s2;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(1, TH / TW);         // 压扁成贴地椭圆，正好贴在 2:1 的瓦片上
      // 先压一圈暗底：沙地是亮色，纯 accent 的光圈在上面根本看不见
      ctx.fillStyle = 'rgba(10,12,26,.20)';
      ctx.beginPath(); ctx.arc(0, 0, 21, 0, 6.284); ctx.fill();
      ctx.fillStyle = live ? cssA(accRgb, 0.22 * pulse + 0.08) : 'rgba(255,255,255,.05)';
      ctx.beginPath(); ctx.arc(0, 0, 17, 0, 6.284); ctx.fill();
      // 虚线圈：线段随时间缓缓错开，圈子就活了
      ctx.setLineDash([4.2, 5.0]);
      ctx.lineDashOffset = -now * 7;
      ctx.strokeStyle = 'rgba(10,12,26,.30)';
      ctx.lineWidth = 3.6;
      ctx.beginPath(); ctx.arc(0, 0, 16.4, 0, 6.284); ctx.stroke();
      ctx.strokeStyle = live ? cssA(shadeRgb(accRgb, 0.24), 0.64 + 0.36 * pulse) : 'rgba(255,255,255,.28)';
      ctx.lineWidth = 1.9;
      ctx.beginPath(); ctx.arc(0, 0, 16.4, 0, 6.284); ctx.stroke();
      ctx.setLineDash([]);
      // 内圈实线
      ctx.strokeStyle = live ? cssA(accRgb, 0.34 + 0.22 * pulse) : 'rgba(255,255,255,.14)';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, 6.284); ctx.stroke();
      // 慢慢转的小刻度
      var rot = now * 0.42 + sp.__ph;
      ctx.strokeStyle = live ? cssA(shadeRgb(accRgb, 0.2), 0.52 + 0.3 * pulse) : 'rgba(255,255,255,.18)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (n2 = 0; n2 < 8; n2++) {
        a2 = rot + n2 * 0.7854;
        c2 = Math.cos(a2); s2 = Math.sin(a2);
        ctx.moveTo(c2 * 19.5, s2 * 19.5);
        ctx.lineTo(c2 * 23.2, s2 * 23.2);
      }
      ctx.stroke();
      if (live) {
        q = ((now * 0.55 + sp.__ph) % 1);
        ctx.strokeStyle = cssA(shadeRgb(accRgb, 0.3), 0.5 * (1 - q));
        ctx.lineWidth = 1.8;
        ctx.beginPath(); ctx.arc(0, 0, 11 + q * 14, 0, 6.284); ctx.stroke();
      }
      ctx.restore();
      // 立在光圈里的一根小杆子，把浮着的 emoji 和地面连起来
      var fy = sy - 34 + Math.sin(now * 1.6 + sp.__ph) * 3;
      ctx.strokeStyle = live ? cssA(accRgb, 0.5) : 'rgba(255,255,255,.16)';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(sx, sy - 2); ctx.lineTo(sx, fy + 9); ctx.stroke();
      // 浮在上面的 emoji
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = '21px ' + FONT;
      ctx.globalAlpha = live ? 1 : 0.55;
      ctx.fillText(sp.emoji, sx, fy);
      ctx.globalAlpha = 1;
      // 标签排进覆盖层
      labels.push([sp.label, sx, sy + 12, live ? 0.94 : 0.56]);
    }

    /* ---- 实体队列里其余几种的画法，统一 (sx, sy, ent) 签名，避免逐帧造闭包 ---- */
    function drawSpotEnt(sx, sy, e) { drawSpot(e.d, sx, sy); }
    function drawPlayerEnt(sx, sy) { drawPlayer(sx, sy); }
    function drawNpcEnt(sx, sy) { drawNpc(sx, sy); }
    function drawSwimEnt(sx, sy, e) {
      var sw = e.d;
      ctx.save();
      ctx.globalAlpha = 0.62;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = sw.sz + 'px ' + FONT;
      ctx.fillText(sw.glyph, sx, sy - 4 + Math.sin(now * 1.3 + sw.a0) * 2.5);
      ctx.restore();
    }
    function drawPingEnt(sx, sy, e) {
      var q = e.d.t / 0.95;
      ctx.save(); ctx.translate(sx, sy); ctx.scale(1, TH / TW);
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.75 * (1 - q)) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, 6 + q * 16, 0, 6.284); ctx.stroke();
      ctx.restore();
    }

    /* 一行地面画完后统一描的两组线：浪花弧与沙滩纹理。
       攒成一条路径每行只 stroke 一次 —— 上千块瓦片各描一次的话帧率就没了。 */
    var foamSeg = [], texSeg = [];
    /* 名牌与道具标签写在脚下，会被后面几行地面直接盖掉。
       攒进这一层，等所有瓦片画完再统一描一遍。 */
    var labels = [];
    function drawLabels() {
      if (!labels.length) return;
      ctx.font = '700 9.5px ' + FONT;
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.lineWidth = 3; ctx.lineJoin = 'round';
      for (var n = 0; n < labels.length; n++) {
        var L = labels[n];
        ctx.strokeStyle = 'rgba(8,10,22,.66)';
        ctx.strokeText(L[0], L[1], L[2]);
        ctx.fillStyle = 'rgba(255,255,255,' + L[3] + ')';
        ctx.fillText(L[0], L[1], L[2]);
      }
      labels.length = 0;
    }
    function pushSeg(arr, cxp, cyp, ax, ay, bx, by, amp) {
      arr.push(
        cxp + ax * 0.94, cyp + ay * 0.94,
        cxp + (ax + bx) / 2 * (1 - amp), cyp + (ay + by) / 2 * (1 - amp),
        cxp + bx * 0.94, cyp + by * 0.94
      );
    }
    function strokeSegs(arr, style, width) {
      if (!arr.length) return;
      ctx.beginPath();
      for (var n = 0; n < arr.length; n += 6) {
        ctx.moveTo(arr[n], arr[n + 1]);
        ctx.quadraticCurveTo(arr[n + 2], arr[n + 3], arr[n + 4], arr[n + 5]);
      }
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    function draw() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, VW, VH);

      ox = VW / 2 - isoX(cam.x, cam.y);
      oy = VH * 0.54 - isoY(cam.x, cam.y, cam.h);

      // 可见格范围：沿 s = i+j 逐行推进，正好就是画家算法的顺序
      var s0 = Math.floor((-70 - oy) / (TH / 2)) - 2;
      var s1 = Math.ceil((VH + 30 - oy + maxH * ELEV) / (TH / 2)) + 1;
      var t0 = Math.floor((-60 - ox) / (TW / 2)) - 1;
      var t1 = Math.ceil((VW + 60 - ox) / (TW / 2)) + 1;
      var tw2 = now * 1.5;

      /* 待插入的实体：人、道具、生物、装饰物、落点圈全在同一个队列里，
         先按格的 s = i+j 排，同一行再按屏幕 y 排。
         所以走到树后面会被树挡住，走到树前面会盖住树 —— 不需要额外的遮挡逻辑。 */
      var ents = [];
      function pushEnt(x, y, h, f, d) {
        ents.push({
          s: Math.floor(x) + Math.floor(y),
          sx: isoX(x, y) + ox, sy: isoY(x, y, h) + oy,
          f: f, d: d
        });
      }
      pushEnt(pl.x, pl.y, hR(pl.x, pl.y), drawPlayerEnt, null);
      pushEnt(npc.x, npc.y, hR(npc.x, npc.y), drawNpcEnt, null);
      w.spots.forEach(function (sp, n) {
        if (sp.__ph === undefined) sp.__ph = n * 1.6;
        pushEnt(sp.x, sp.y, hR(sp.x, sp.y), drawSpotEnt, sp);
      });
      swimmers.forEach(function (sw) {
        var a = sw.a0 + now * sw.sp;
        var cxs = ccx + Math.cos(a) * sw.r, cys = ccy + Math.sin(a) * sw.r;
        if (w.land(Math.floor(cxs), Math.floor(cys))) return;
        pushEnt(cxs, cys, SEA, drawSwimEnt, sw);
      });
      for (var gi = 0; gi < glints.length; gi++) {
        var gg = glints[gi];
        pushEnt(gg.x, gg.y, SEA, drawGlint, gg);
      }
      /* 装饰物：w.decor 已按 x+y 排好序，先二分定位到可见行的起点，
         再顺序扫到下沿就停，同时按 i-j 剔掉横向出屏的。
         一百来棵树里真正排进队列的通常只有三四十个。 */
      var dLo = 0, dHi = decor.length, dMid;
      while (dLo < dHi) {
        dMid = (dLo + dHi) >> 1;
        if (decor[dMid].x + decor[dMid].y < s0 - 1) dLo = dMid + 1; else dHi = dMid;
      }
      for (var dn = dLo; dn < decor.length; dn++) {
        var D = decor[dn];
        if (D.x + D.y > s1 + 2) break;
        var dti = Math.floor(D.x) - Math.floor(D.y);
        if (dti < t0 - 2 || dti > t1 + 2) continue;
        pushEnt(D.x, D.y, hR(D.x, D.y), drawDecorEnt, D);
      }
      if (ping) pushEnt(ping.x, ping.y, hR(ping.x, ping.y), drawPingEnt, ping);

      ents.sort(function (a, b) { return (a.s - b.s) || (a.sy - b.sy); });
      var ei = 0, drawn = 0;

      for (var s = s0; s <= s1; s++) {
        var tt = t0;
        if (((s + tt) & 1) !== 0) tt++;
        foamSeg.length = 0;
        texSeg.length = 0;
        // 浪花按行推进一个相位，一圈岸线就像一道慢慢滚过去的白边
        var foamAmp = 0.16 + 0.15 * Math.sin(now * 1.7 + s * 0.55);
        var foamA = 0.34 + 0.22 * Math.sin(now * 1.7 + s * 0.55 + 0.6);
        for (; tt <= t1; tt += 2) {
          var ii = (s + tt) >> 1, jj = (s - tt) >> 1;
          var inGrid = ii >= 0 && jj >= 0 && ii < C && jj < R;
          var id3 = inGrid ? jj * C + ii : -1;
          var hv2 = inGrid ? w.h[id3] : 0;
          var cyp, cxp = tt * (TW / 2) + ox;
          drawn++;
          if (hv2 > SEA) {
            /* 一格 = 一个四角各自带高度的四边形。四个角点是和邻格共用的，
               所以整片地表是连成一张的曲面，看不到格子边，也没有台阶侧面。
               填完再用同色描一圈 1px：canvas 相邻填充之间会留抗锯齿细缝，
               描边把缝盖掉，比把菱形整体外扩干净（外扩会啃掉邻格的高光）。 */
            var cb = jj * CW + ii;
            var e0 = cH[cb] * ELEV;                 // 上顶点（-i,-j）
            var e1 = cH[cb + 1] * ELEV;             // 右顶点（+i,-j）
            var e2 = cH[cb + CW + 1] * ELEV;        // 下顶点（+i,+j）
            var e3 = cH[cb + CW] * ELEV;            // 左顶点（-i,+j）
            cyp = s * (TH / 2) + oy;
            ctx.beginPath();
            ctx.moveTo(cxp, cyp - TH / 2 - e0);
            ctx.lineTo(cxp + TW / 2, cyp - e1);
            ctx.lineTo(cxp, cyp + TH / 2 - e2);
            ctx.lineTo(cxp - TW / 2, cyp - e3);
            ctx.closePath();
            ctx.fillStyle = topCol[id3];
            ctx.fill();
            ctx.strokeStyle = topCol[id3]; ctx.lineWidth = 1; ctx.stroke();
            // 低处的贝壳线 / 潮痕，攒进这一行的路径里（贴着格心那个高度）
            var tk = texKind[id3];
            if (tk) {
              var tx0 = cxp + texOx[id3];
              var ty0 = cyp - (e0 + e1 + e2 + e3) * 0.25 + texOy[id3];
              if (tk === 1) texSeg.push(tx0 - 5.2, ty0 + 1.4, tx0, ty0 - 3.4, tx0 + 5.2, ty0 + 1.4);
              else texSeg.push(tx0 - 8.6, ty0 - 1.6, tx0, ty0 + 1.9, tx0 + 8.6, ty0 - 1.6);
            }
          } else {
            cyp = s * (TH / 2) - SEA * ELEV + oy;
            if (inGrid) {
              // 全程连续：波纹和贴岸提亮都不取整、按软场给，相邻格差不到一档
              var nr = wNear[id3];
              var wi = wDepth[id3] + Math.sin(wPhase[id3] + tw2) * 5.5
                     - nr * (30 + Math.sin(wPhase[id3] * 1.7 + tw2 * 1.6) * 8);
              var msk2 = wShore[id3];
              wi |= 0;
              ctx.fillStyle = waterPal[wi < 0 ? 0 : wi >= NW ? NW - 1 : wi];
              diamond(cxp, cyp);
              // 贴着陆地的那几条边描一道会呼吸的浪花弧
              if (msk2) {
                if (msk2 & 1) pushSeg(foamSeg, cxp, cyp, HW, 0, 0, HH, foamAmp);
                if (msk2 & 2) pushSeg(foamSeg, cxp, cyp, 0, -HH, -HW, 0, foamAmp);
                if (msk2 & 4) pushSeg(foamSeg, cxp, cyp, -HW, 0, 0, HH, foamAmp);
                if (msk2 & 8) pushSeg(foamSeg, cxp, cyp, 0, -HH, HW, 0, foamAmp);
              }
            } else {
              ctx.fillStyle = deepestCol;
              diamond(cxp, cyp);
            }
          }
        }
        // 这一行的浪花与沙纹：各攒成一条路径，一次描完
        strokeSegs(foamSeg, 'rgba(255,255,255,' + foamA.toFixed(3) + ')', 2);
        strokeSegs(texSeg, sandLineCol, 1);
        // 这一行地面画完，把落在这一行的实体放进去
        while (ei < ents.length && ents[ei].s <= s) {
          var E = ents[ei++];
          E.f(E.sx, E.sy, E);
        }
      }
      while (ei < ents.length) {
        var E2 = ents[ei++];
        E2.f(E2.sx, E2.sy, E2);
      }
      drawLabels();

      // 氧气泡尾迹
      for (var bn = 0; bn < trail.length; bn++) {
        var tb = trail[bn];
        var bxp = isoX(tb.x, tb.y) + ox + tb.dx * (1.5 - tb.life);
        var byp = isoY(tb.x, tb.y, hR(tb.x, tb.y)) + oy - tb.z;
        ctx.fillStyle = 'rgba(255,255,255,' + (0.30 * Math.min(1, tb.life)) + ')';
        ctx.beginPath(); ctx.arc(bxp, byp, tb.r, 0, 6.284); ctx.fill();
      }

      // 远处雾气：把天色压回画面上沿，做出一条伪地平线
      ctx.fillStyle = hazeGrad;
      ctx.fillRect(0, 0, VW, VH * 0.42);
      for (var sn = 0; sn < stars.length; sn++) {
        var st = stars[sn];
        ctx.fillStyle = 'rgba(255,255,255,' + (st.a * (0.55 + 0.45 * Math.sin(now * 1.4 + st.ph))) + ')';
        ctx.fillRect(st.x, st.y, st.s, st.s);
      }
      // 飞鸟：一只三段折线，翅膀跟着时间开合
      if (birds.length) {
        ctx.strokeStyle = birdCol;
        ctx.lineWidth = 1.3;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (var bk = 0; bk < birds.length; bk++) {
          var bb = birds[bk];
          var wing = bb.sz * (0.30 + Math.sin(now * 5.2 + bb.ph) * 0.42);
          ctx.moveTo(bb.x - bb.sz, bb.y + wing);
          ctx.lineTo(bb.x - bb.sz * 0.36, bb.y);
          ctx.lineTo(bb.x + bb.sz * 0.36, bb.y);
          ctx.lineTo(bb.x + bb.sz, bb.y + wing);
        }
        ctx.stroke();
      }
      // 暗角
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, VW, VH);
      return drawn;
    }

    /* ================= 主循环 ================= */
    var raf = 0, last = 0, fAcc = 0, fFrames = 0, miniAcc = 1;
    function frame(ts) {
      if (!alive) return;
      raf = requestAnimationFrame(frame);
      var dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016;
      last = ts;
      now += dt;
      fAcc += dt; fFrames++;
      if (fAcc >= 0.5) {
        readout.textContent = Math.round(fFrames / fAcc) + ' fps';
        fAcc = 0; fFrames = 0;
      }
      step(dt);
      // 这里不用再判 document.hidden：页面不可见时浏览器本来就不派发 rAF，
      // 多这一层反而让无头浏览器（评审截图用的那种）永远画不出东西。
      draw();
      miniAcc += dt;
      if (miniAcc > 0.1) { miniAcc = 0; drawMini(); }
    }
    raf = requestAnimationFrame(frame);

    /* ================= 拆卸：切角色时外壳会先调这个 ================= */
    return function dispose() {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      clearTimeout(buddyTimer);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', onBlur);
      phone.removeEventListener('pointerenter', onEnter);
      phone.removeEventListener('pointerleave', onLeave);
    };
  }

  /* ---------- 注册 ---------- */
  (GI.SCHEMES = GI.SCHEMES || []).push({
    id: 'a',
    kind: 'walk',
    name: '等距走动岛',
    en: 'ISOMETRIC · WALKABLE',
    desc: '2D 等距俯视，你操控自己的潜水员在岛上走。相机跟随，岛比屏幕大，走近道具才触发。',
    entry: '角色页第五态（main / chat / game / skills / island）',
    facts: [
      ['单角色美术', '低 · 零图片资源，人物与植被都是共用矢量绘制器 + 一组参数', 'hi'],
      ['可自动生成度', '高 · 地形/落位/植被全自动，换角色只换参数', 'hi'],
      ['iOS 实现', 'SpriteKit 瓦片地图', 'mid']
    ],
    mount: mount
  });
})();
