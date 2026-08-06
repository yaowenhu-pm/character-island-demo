/* ===== game-island/js/figure.js =====
   人物与装饰物绘制器。四版渲染器共用这一份，所以画风必定统一。

   画风基准：infidive_demo.html 里的 Dive Buddy —— 软胶手办。
   三条硬规则，加东西的时候照着守：
     1. 不描边。一根深色轮廓线就会把软胶打回贴纸。
     2. 每个体块一层竖向渐变（顶部提亮、底部压暗），幅度小，哑光不是塑料。
     3. 圆。没有尖角，尖的东西也用圆头收。
   反面教材是这个文件的上一版：扁平色块 + 一圈 rgba(14,12,22,.4) 描边，
   那套画法出来的就是像素/贴纸感，跟平台的手办调性完全不搭。

   GI.drawFigure(ctx, cx, gy, h, o)
     cx, gy  脚底中心的屏幕坐标
     h       人物像素高度
     o = {
       skin, hair, hairHi, suit, suitHi, accent,   颜色
       hairStyle: 'spiky'|'pony'|'swept'|'short'|'hood',
       prop: 'mic'|'sticks'|'coat'|'none',
       face: 1 | -1,        朝向
       walk: 0..1,          走路相位（不走时传 0）
       moving: bool,
       t: 秒,               用于待机呼吸
     }
   GI.figureShadow(ctx, cx, gy, w, a)          脚下软投影
   GI.drawDecor(ctx, cx, gy, h, type, pal, t, seed)
   GI.decorPalette(isl, band)
*/
(function () {
  var GI = (window.GI = window.GI || {});

  /* ---------- 颜色 ---------- */
  function rgb(hex) {
    var s = String(hex).replace('#', '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function cl(v) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }
  // amt > 0 提亮，amt < 0 压暗
  function shade(hex, amt) {
    var c = rgb(hex), t = amt < 0 ? 0 : 255, p = Math.abs(amt);
    return 'rgb(' + cl(c[0] + (t - c[0]) * p) + ',' + cl(c[1] + (t - c[1]) * p) + ',' + cl(c[2] + (t - c[2]) * p) + ')';
  }
  function alpha(hex, a) {
    var c = rgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }

  /* 竖向渐变缓存。
     canvas 的渐变坐标是在 fill 那一刻按当前 transform 解析的，所以同一个
     渐变对象可以在不同位置复用 —— 装饰物一帧四五十个，不缓存会白造几百个对象。 */
  var gcache = {};
  function vgrad(ctx, y0, y1, base, up, dn) {
    var key = base + '|' + (y0 | 0) + '|' + (y1 | 0) + '|' + up + '|' + dn;
    var g = gcache[key];
    if (!g) {
      g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, shade(base, up));
      g.addColorStop(1, shade(base, dn));
      gcache[key] = g;
    }
    return g;
  }
  // 软胶默认打光：顶部 +18%，底部 -14%，幅度小才哑光
  function clay(ctx, top, bottom, base) { return vgrad(ctx, top, bottom, base, 0.18, -0.14); }

  /* 球面打光：光源固定在左上，径向渐变的圆心往左上偏。
     这一笔是"软胶"和"扁平色块"的分界 —— 竖向线性渐变只能让体块看起来是
     一根柱子，圆形的东西（头、手、石头）必须用偏心径向渐变才有球的体积。 */
  function ball(ctx, cx, cy, r, base) {
    var key = 'b' + base + '|' + cx.toFixed(1) + '|' + cy.toFixed(1) + '|' + r.toFixed(1);
    var g = gcache[key];
    if (!g) {
      g = ctx.createRadialGradient(cx - r * 0.34, cy - r * 0.40, r * 0.06,
                                   cx - r * 0.10, cy - r * 0.06, r * 1.32);
      // 提亮幅度按底色明度反着来：深色（黑发、深色外套）掺白会直接发灰，
      // 只能给一点点；浅色底可以多给，才看得出弧度
      var lum = (rgb(base)[0] * 0.299 + rgb(base)[1] * 0.587 + rgb(base)[2] * 0.114) / 255;
      var up = 0.13 + lum * 0.22;
      g.addColorStop(0, shade(base, up));
      g.addColorStop(0.52, shade(base, up * 0.16));
      g.addColorStop(1, shade(base, -0.20));
      gcache[key] = g;
    }
    return g;
  }
  /* 圆柱打光：手脚这类横向的圆棒，光沿宽度方向铺，不是沿长度 */
  function tube(ctx, x0, w, base) {
    var key = 't' + base + '|' + x0.toFixed(1) + '|' + w.toFixed(1);
    var g = gcache[key];
    if (!g) {
      g = ctx.createLinearGradient(x0, 0, x0 + w, 0);
      g.addColorStop(0, shade(base, 0.20));
      g.addColorStop(0.62, shade(base, -0.02));
      g.addColorStop(1, shade(base, -0.18));
      gcache[key] = g;
    }
    return g;
  }

  function rr(ctx, x, y, w, h, r) {
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function ell(ctx, x, y, rx, ry) {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 6.2832);
  }

  /* 落地软影：径向渐变，中间实边缘化开。
     实心黑椭圆是上一版另一个"贴纸感"的来源 —— 手办的影子边是软的。 */
  var shcache = null;
  GI.figureShadow = function (ctx, cx, gy, w, a) {
    if (!shcache) {
      shcache = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      shcache.addColorStop(0, 'rgba(24,28,44,.62)');
      shcache.addColorStop(0.55, 'rgba(24,28,44,.30)');
      shcache.addColorStop(1, 'rgba(24,28,44,0)');
    }
    ctx.save();
    ctx.globalAlpha = a == null ? 0.34 : a;
    ctx.translate(cx, gy);
    ctx.scale(w * 1.35, w * 0.46);
    ctx.fillStyle = shcache;
    ctx.beginPath(); ctx.arc(0, 0, 1, 0, 6.2832); ctx.fill();
    ctx.restore();
  };

  /* ================================================================
     人物：软胶大头娃娃
     比例照 Dive Buddy —— 头占整高的 42%，身子矮墩，四肢短圆。
     写实人体比例（上一版是 7 头身的缩小版）在 46px 高的画布上只会糊成一根火柴。
     ================================================================ */
  GI.drawFigure = function (ctx, cx, gy, h, o) {
    var u = h / 100;
    var f = o.face < 0 ? -1 : 1;
    var t = o.t || 0;
    var ph = (o.walk || 0) * 6.2832;
    var wk = o.moving ? Math.sin(ph) : 0;
    // 待机时轻微起伏，走路时随步子颠 —— 静止不动是上一轮被点名的问题之一
    var bob = o.moving ? Math.abs(Math.cos(ph)) * 2.6 * u : Math.sin(t * 1.6) * 1.1 * u;
    var lean = o.moving ? Math.sin(ph * 2) * 0.9 * u : 0;

    var skin = o.skin || '#f0c9a8';
    var suit = o.suit || '#221d2b';
    var suitHi = o.suitHi || shade(suit, 0.16);
    var hair = o.hair || '#2a2233';
    var accent = o.accent || '#C9A0FF';

    ctx.save();
    ctx.translate(cx, gy - bob);
    ctx.scale(f, 1);                       // 朝向靠整体镜像，画的时候只考虑朝右

    /* ---- 关键尺寸（总高 100 分配）----
       鞋 0..-9 / 腿 -9..-27 / 身 -27..-58 / 头 -58..-100 */
    var headR = 21 * u, headY = -75 * u;
    var bodyTop = -58 * u, bodyBot = -24 * u, bodyW = 32 * u;
    var swing = wk * 5.5 * u;

    /* ---- 长外套：铺在身体后面，肩窄、微微外张、下摆是一条圆弧 ----
       两版都栽在这里：整块圆角矩形是个大白团，上窄下阔加中间那个 V 型缺口
       又变成燕尾裙。外套要读得出来，靠的是"比躯干窄一点的肩 + 略微外张的下摆
       + 平圆的底边"，而且底色得压暗一点，Kai 的 suitHi 本身接近纯白。 */
    if (o.prop === 'coat') {
      ctx.save();
      ctx.translate(lean, 0);
      var coatC = shade(suitHi, -0.10);
      var hemY = -11 * u;
      ctx.beginPath();
      ctx.moveTo(-bodyW * 0.40, bodyTop + 5 * u);
      ctx.quadraticCurveTo(-bodyW * 0.56, bodyTop + 24 * u, -bodyW * 0.60, hemY);
      ctx.quadraticCurveTo(0, hemY + 4.5 * u, bodyW * 0.60, hemY);
      ctx.quadraticCurveTo(bodyW * 0.56, bodyTop + 24 * u, bodyW * 0.40, bodyTop + 5 * u);
      ctx.closePath();
      ctx.fillStyle = clay(ctx, bodyTop, hemY, coatC); ctx.fill();
      // 前襟一道竖向暗缝，一整片浅色才不糊成一块板
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      ctx.moveTo(bodyW * 0.06, bodyTop + 6 * u);
      ctx.lineTo(bodyW * 0.14, hemY + 2 * u);
      ctx.lineWidth = 1.6 * u; ctx.strokeStyle = shade(coatC, -0.5); ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.restore();
    }

    /* ---- 腿：短圆柱 ---- */
    var legW = 11 * u, legTop = -27 * u, legBot = -6 * u;
    rr(ctx, -10.5 * u - swing * 0.5, legTop, legW, legBot - legTop, legW * 0.5);
    ctx.fillStyle = tube(ctx, -10.5 * u - swing * 0.5, legW, shade(suit, -0.06)); ctx.fill();
    rr(ctx, -0.5 * u + swing * 0.5, legTop, legW, legBot - legTop, legW * 0.5);
    ctx.fillStyle = tube(ctx, -0.5 * u + swing * 0.5, legW, suit); ctx.fill();

    /* ---- 鞋：圆头小方块，用 accent 点一下 ---- */
    rr(ctx, -13 * u - swing * 0.5, -9 * u, 15 * u, 9 * u, 4.2 * u);
    ctx.fillStyle = clay(ctx, -9 * u, 0, accent); ctx.fill();
    rr(ctx, -2 * u + swing * 0.5, -9 * u, 15 * u, 9 * u, 4.2 * u);
    ctx.fillStyle = clay(ctx, -9 * u, 0, accent); ctx.fill();

    /* ---- 后手：先画，才在躯干后面 ---- */
    var armW = 9.5 * u, armL = 20 * u, armY = bodyTop + 7 * u;
    ctx.save();
    ctx.translate(-bodyW / 2 + 3 * u + lean, armY);
    ctx.rotate(-wk * 0.34);
    rr(ctx, -armW, 0, armW, armL, armW * 0.5);
    ctx.fillStyle = tube(ctx, -armW, armW, shade(suit, 0.06)); ctx.fill();
    ctx.restore();

    /* ---- 躯干：矮胖圆桶，左上受光 ---- */
    ctx.save();
    ctx.translate(lean, 0);
    rr(ctx, -bodyW / 2, bodyTop, bodyW, bodyBot - bodyTop, 13 * u);
    ctx.fillStyle = ball(ctx, 0, (bodyTop + bodyBot) / 2, bodyW * 0.78, suit); ctx.fill();
    ctx.restore();

    /* ---- 前手：拿道具的那只 ---- */
    ctx.save();
    ctx.translate(bodyW / 2 - 3 * u + lean, armY);
    // 麦克风举到嘴边、鼓槌斜举起来 —— 平举成一根横杆是上一版最僵的地方
    var frontRot = o.prop === 'mic' ? -2.30 : o.prop === 'sticks' ? -1.95 : wk * 0.34;
    ctx.rotate(frontRot);
    rr(ctx, 0, 0, armW, armL, armW * 0.5);
    ctx.fillStyle = tube(ctx, 0, armW, suitHi); ctx.fill();
    // 手：一个小圆球，手办的手就是个球
    ell(ctx, armW / 2, armL, armW * 0.58, armW * 0.58);
    ctx.fillStyle = ball(ctx, armW / 2, armL, armW * 0.58, skin); ctx.fill();
    if (o.prop === 'mic') {
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(armW / 2, armL + 1 * u);
      ctx.lineTo(armW / 2, armL + 11 * u);
      ctx.lineWidth = 3.2 * u; ctx.strokeStyle = '#3a3547'; ctx.stroke();
      ell(ctx, armW / 2, armL + 14.5 * u, 4.6 * u, 4.6 * u);
      ctx.fillStyle = ball(ctx, armW / 2, armL + 14.5 * u, 4.6 * u, '#d8d3e4'); ctx.fill();
    } else if (o.prop === 'sticks') {
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(armW / 2, armL - 3 * u);
      ctx.lineTo(armW / 2 - 1.5 * u, armL + 15 * u);
      ctx.lineWidth = 2.8 * u; ctx.strokeStyle = '#d8b98a'; ctx.stroke();
    }
    ctx.restore();

    /* ================= 头 =================
       顺序很讲究：马尾这种"脑后"的头发必须画在头之前，否则会盖住脸。 */
    ctx.save();
    ctx.translate(lean * 1.4, 0);
    var hs = o.hairStyle || 'short';

    /* ---- 脑后的头发 ---- */
    if (hs === 'pony') {
      ctx.beginPath();
      ctx.moveTo(-headR * 0.30, headY - headR * 0.72);
      ctx.quadraticCurveTo(-headR * 2.05, headY + headR * 0.20, -headR * 1.32, headY + headR * 1.95);
      ctx.quadraticCurveTo(-headR * 0.62, headY + headR * 0.80, -headR * 0.05, headY - headR * 0.30);
      ctx.closePath();
      ctx.fillStyle = clay(ctx, headY - headR, headY + headR * 2, shade(hair, -0.05)); ctx.fill();
    }

    if (hs === 'hood') {
      /* ---- 潜水头罩：整颗头包住，留一块圆角面镜 ---- */
      ell(ctx, 0, headY, headR + 1.6 * u, headR * 1.02);
      ctx.fillStyle = ball(ctx, 0, headY, headR + 1.6 * u, hair); ctx.fill();
      rr(ctx, -10 * u, headY - 6.5 * u, 23 * u, 15 * u, 7 * u);
      ctx.fillStyle = ball(ctx, -1 * u, headY - 1 * u, 13 * u, accent); ctx.fill();
      // 面镜上一道斜高光，玻璃感就靠这一笔
      ctx.save();
      rr(ctx, -10 * u, headY - 6.5 * u, 23 * u, 15 * u, 7 * u); ctx.clip();
      ctx.globalAlpha = 0.42;
      ctx.beginPath();
      ctx.moveTo(-9 * u, headY + 2 * u); ctx.lineTo(-1 * u, headY - 8 * u);
      ctx.lineTo(4 * u, headY - 8 * u); ctx.lineTo(-4 * u, headY + 2 * u);
      ctx.closePath(); ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.restore();
    } else {
      /* ---- 脸：一个球 ---- */
      ell(ctx, 0, headY, headR, headR * 0.98);
      ctx.fillStyle = ball(ctx, 0, headY, headR, skin); ctx.fill();

      /* ---- 五官：两点眼 + 一点腮红。手办脸就这么多信息 ---- */
      ell(ctx, 7.5 * u, headY + 3 * u, 2.3 * u, 3.0 * u);
      ctx.fillStyle = 'rgba(38,32,52,.86)'; ctx.fill();
      ell(ctx, -2.5 * u, headY + 3 * u, 2.2 * u, 2.9 * u);
      ctx.fillStyle = 'rgba(38,32,52,.86)'; ctx.fill();
      ctx.globalAlpha = 0.20;
      ell(ctx, 11.5 * u, headY + 8 * u, 3.6 * u, 2.2 * u);
      ctx.fillStyle = '#ff7d8a'; ctx.fill();
      ctx.globalAlpha = 1;

      /* ---- 头发：一顶带刘海的软帽 ----
         关键是下沿必须是曲线。上一版用 lineTo 收口，额头上横着一条直线，
         那一条线就足以把软胶打回贴纸。 */
      ctx.beginPath();
      ctx.moveTo(-headR * 1.02, headY + headR * 0.30);
      ctx.bezierCurveTo(-headR * 1.16, headY - headR * 1.10,
                         headR * 1.16, headY - headR * 1.10,
                         headR * 1.02, headY + headR * 0.24);
      if (hs === 'swept') {
        // 侧分：刘海从右往左斜甩过去
        ctx.bezierCurveTo(headR * 0.98, headY - headR * 0.16,
                          headR * 0.30, headY - headR * 0.18,
                         -headR * 0.42, headY - headR * 0.52);
        ctx.bezierCurveTo(-headR * 0.72, headY - headR * 0.64,
                          -headR * 0.92, headY - headR * 0.30,
                          -headR * 1.02, headY + headR * 0.30);
      } else {
        // 齐刘海：中间稍稍探下来，两侧收起
        ctx.bezierCurveTo(headR * 0.90, headY - headR * 0.24,
                          headR * 0.62, headY - headR * 0.06,
                          headR * 0.24, headY - headR * 0.30);
        ctx.bezierCurveTo(-headR * 0.14, headY - headR * 0.56,
                          -headR * 0.52, headY - headR * 0.06,
                          -headR * 1.02, headY + headR * 0.30);
      }
      ctx.closePath();
      var hairPath = true;
      ctx.fillStyle = ball(ctx, 0, headY - headR * 0.30, headR * 1.15, hair); ctx.fill();

      if (hs === 'spiky') {
        /* 刺头也用圆头收 —— 尖角是上一版最像素的地方。
           位置要压进发帽里（-0.66R 而不是 -0.92R），高出来一截就成了
           顶在头上的一串球，中间还会漏出一条头皮。 */
        for (var k = -2; k <= 2; k++) {
          var bx = k * 6.4 * u;
          var by = headY - headR * 0.66 - (k % 2 ? 4.4 : 2.2) * u;
          ell(ctx, bx, by, 5.6 * u, (k % 2 ? 8.2 : 6.6) * u);
          ctx.fillStyle = ball(ctx, bx, by, 5.6 * u, hair); ctx.fill();
        }
      }

      /* ---- 挑染 + 发丝高光：都裁进头发轮廓里 ----
         不裁的话色块会漏到脸和背景上，出来是一个硬边三角形 ---- */
      if (o.hairHi || hairPath) {
        ctx.save();
        ctx.clip();                                   // 复用上面那条头发路径
        if (o.hairHi) {
          ctx.beginPath();
          ctx.moveTo(headR * 0.05, headY - headR * 1.40);
          ctx.quadraticCurveTo(headR * 1.30, headY - headR * 0.80,
                               headR * 0.90, headY + headR * 0.50);
          ctx.quadraticCurveTo(headR * 0.52, headY - headR * 0.40,
                               headR * 0.00, headY - headR * 1.00);
          ctx.closePath();
          ctx.fillStyle = clay(ctx, headY - headR * 1.4, headY + headR * 0.5, o.hairHi);
          ctx.fill();
        }
        // 高光：一道细长的弧，不是一个灰椭圆
        ctx.globalAlpha = 0.20;
        ctx.beginPath();
        ctx.ellipse(-headR * 0.30, headY - headR * 0.72, headR * 0.52, headR * 0.14, -0.42, 0, 6.2832);
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();

    /* ---- 潜水员的气泡尾迹 ---- */
    if (hs === 'hood') {
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#eafcff';
      for (var b = 0; b < 3; b++) {
        var bp = (t * 0.7 + b * 0.33) % 1;
        var br = (1.8 + b * 0.5) * u * (1 - bp * 0.5);
        ell(ctx, headR * 0.9 + Math.sin(bp * 6.2 + b) * 2 * u, headY - headR - bp * 26 * u, br, br);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  };
})();

/* ===== 装饰物 =====
   跟人物同一套画风：软胶体块 + 一层竖向渐变 + 圆头，不描边。
   GI.drawDecor(ctx, cx, gy, h, type, pal, t, seed)
     cx, gy  贴地点的屏幕坐标   h  像素高度
     pal = { sand, warm, accent, water, deep, leaf, leafHi, bark, stone }
*/
(function () {
  var GI = (window.GI = window.GI || {});

  function rgb(hex) {
    var s = String(hex).replace('#', '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function cl(v) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }
  function shade(hex, amt) {
    var c = rgb(hex), t = amt < 0 ? 0 : 255, p = Math.abs(amt);
    return 'rgb(' + cl(c[0] + (t - c[0]) * p) + ',' + cl(c[1] + (t - c[1]) * p) + ',' + cl(c[2] + (t - c[2]) * p) + ')';
  }
  function alphaOf(hex, a) {
    var c = rgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }

  var gc = {};
  function grad(ctx, y0, y1, base, up, dn) {
    var key = base + '|' + y0.toFixed(1) + '|' + y1.toFixed(1) + '|' + up + '|' + dn;
    var g = gc[key];
    if (!g) {
      g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, shade(base, up));
      g.addColorStop(1, shade(base, dn));
      gc[key] = g;
    }
    return g;
  }
  function clay(ctx, y0, y1, base) { return grad(ctx, y0, y1, base, 0.20, -0.16); }

  // 软光晕：灯笼、火盆、水晶共用，避免每处各写一份
  var glowc = {};
  function glow(ctx, hex) {
    var g = glowc[hex];
    if (!g) {
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      g.addColorStop(0, alphaOf(hex, 0.55));
      g.addColorStop(0.5, alphaOf(hex, 0.20));
      g.addColorStop(1, alphaOf(hex, 0));
      glowc[hex] = g;
    }
    return g;
  }
  function puff(ctx, x, y, r, hex) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(r, r);
    ctx.fillStyle = glow(ctx, hex);
    ctx.beginPath(); ctx.arc(0, 0, 1, 0, 6.2832); ctx.fill();
    ctx.restore();
  }

  function rr(ctx, x, y, w, h, r) {
    if (w < 0) { x += w; w = -w; }
    if (h < 0) { y += h; h = -h; }
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function ell(ctx, x, y, rx, ry) { ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 6.2832); }
  // 顶上一道亮斑，软胶体块的通用收尾
  function sheen(ctx, x, y, rx, ry, a) {
    ctx.save(); ctx.globalAlpha = a == null ? 0.26 : a;
    ell(ctx, x, y, rx, ry); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.restore();
  }

  GI.drawDecor = function (ctx, cx, gy, h, type, pal, t, seed) {
    var u = h / 100;
    seed = seed || 0.5;
    var sway = Math.sin(t * 0.9 + seed * 9) * 0.05;
    ctx.save();
    ctx.translate(cx, gy);

    switch (type) {
      case 'palm': {
        // 锥形弯杆：底粗顶细，两条曲线夹出来
        var tipX = 11 * u + sway * 70 * u, tipY = -72 * u;
        ctx.beginPath();
        ctx.moveTo(-4.5 * u, 0);
        ctx.quadraticCurveTo(1 * u + sway * 40 * u, -44 * u, tipX - 2.6 * u, tipY);
        ctx.lineTo(tipX + 2.6 * u, tipY);
        ctx.quadraticCurveTo(7 * u + sway * 40 * u, -42 * u, 4.5 * u, 0);
        ctx.closePath();
        ctx.fillStyle = clay(ctx, -72 * u, 0, pal.bark); ctx.fill();
        for (var i = 0; i < 6; i++) {
          var a = -2.85 + i * 0.55 + sway;
          ctx.save(); ctx.translate(tipX, tipY); ctx.rotate(a);
          // 叶片：一头尖一头圆的软叶，不是三角形
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(22 * u, -11 * u, 41 * u, -1 * u);
          ctx.quadraticCurveTo(22 * u, 5 * u, 0, 6 * u);
          ctx.closePath();
          ctx.fillStyle = grad(ctx, -11 * u, 6 * u, i % 2 ? pal.leaf : pal.leafHi, 0.16, -0.14);
          ctx.fill();
          ctx.restore();
        }
        // 树冠中心一颗果子团，遮住叶片汇聚处的乱线
        ell(ctx, tipX, tipY - 1 * u, 5.5 * u, 4.6 * u);
        ctx.fillStyle = clay(ctx, tipY - 6 * u, tipY + 4 * u, pal.bark); ctx.fill();
        break;
      }

      case 'pine': {
        rr(ctx, -3.2 * u, -24 * u, 6.4 * u, 24 * u, 3 * u);
        ctx.fillStyle = clay(ctx, -24 * u, 0, pal.bark); ctx.fill();
        // 三层圆润的锥体，用椭圆叠出来而不是三角形
        var tiers = [[-20 * u, 30 * u, 15 * u, pal.leaf],
                     [-40 * u, 25 * u, 14 * u, pal.leaf],
                     [-58 * u, 18 * u, 13 * u, pal.leafHi]];
        for (var p = 0; p < tiers.length; p++) {
          var T = tiers[p];
          ell(ctx, sway * 12 * u * (p + 1), T[0], T[1], T[2]);
          ctx.fillStyle = grad(ctx, T[0] - T[2], T[0] + T[2], T[3], 0.20, -0.18);
          ctx.fill();
        }
        sheen(ctx, -6 * u, -64 * u, 6 * u, 3.4 * u, 0.20);
        break;
      }

      case 'deadtree': {
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = grad(ctx, -78 * u, 0, pal.bark, 0.14, -0.16);
        ctx.lineWidth = 7 * u;
        ctx.beginPath(); ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(3 * u, -40 * u, -2 * u, -70 * u); ctx.stroke();
        ctx.lineWidth = 4 * u;
        ctx.beginPath(); ctx.moveTo(1 * u, -44 * u);
        ctx.quadraticCurveTo(14 * u, -56 * u, 21 * u, -64 * u); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, -56 * u);
        ctx.quadraticCurveTo(-12 * u, -68 * u, -19 * u, -74 * u); ctx.stroke();
        ctx.lineWidth = 2.6 * u;
        ctx.beginPath(); ctx.moveTo(21 * u, -64 * u); ctx.lineTo(28 * u, -76 * u); ctx.stroke();
        break;
      }

      case 'grass': {
        // 一丛低矮软团，比细线条更贴手办。细线在小尺寸下就是"毛刺"
        for (var g2 = -1; g2 <= 1; g2++) {
          var gx = g2 * 7 * u + sway * 12 * u, gr = (9 - Math.abs(g2) * 2.4) * u;
          ell(ctx, gx, -gr * 0.82, gr, gr * 0.9);
          ctx.fillStyle = grad(ctx, -gr * 1.8, 0, g2 === 0 ? pal.leafHi : pal.leaf, 0.18, -0.16);
          ctx.fill();
        }
        sheen(ctx, -2 * u, -13 * u, 4.4 * u, 2.2 * u, 0.18);
        break;
      }

      case 'flower': {
        for (var fi = -1; fi <= 1; fi++) {
          var fx = fi * 7 * u, tipx = fi * 9 * u + sway * 26 * u;
          ctx.lineCap = 'round'; ctx.lineWidth = 2.6 * u;
          ctx.strokeStyle = shade(pal.leaf, -0.06);
          ctx.beginPath(); ctx.moveTo(fx, 0);
          ctx.quadraticCurveTo(fx + (tipx - fx) * 0.4, -14 * u, tipx, -25 * u); ctx.stroke();
          var fc = fi === 0 ? pal.warm : pal.accent;
          ell(ctx, tipx, -28 * u, 5 * u, 4.6 * u);
          ctx.fillStyle = grad(ctx, -33 * u, -23 * u, fc, 0.26, -0.14); ctx.fill();
          sheen(ctx, tipx - 1.6 * u, -30 * u, 2 * u, 1.3 * u, 0.42);
        }
        break;
      }

      case 'rock': {
        // 两团叠出的圆卵石，顶面受光
        ell(ctx, 2 * u, -9 * u, 20 * u, 11 * u);
        ctx.fillStyle = clay(ctx, -20 * u, 0, pal.stone); ctx.fill();
        ell(ctx, -7 * u, -16 * u, 12 * u, 9 * u);
        ctx.fillStyle = grad(ctx, -25 * u, -7 * u, pal.stone, 0.28, -0.02); ctx.fill();
        sheen(ctx, -9 * u, -20 * u, 6 * u, 3 * u, 0.24);
        break;
      }

      case 'stone': {
        // 立石：圆角柱，顶上一个圆盖
        rr(ctx, -9 * u, -52 * u, 18 * u, 52 * u, 8 * u);
        ctx.fillStyle = clay(ctx, -52 * u, 0, pal.stone); ctx.fill();
        ell(ctx, 0, -52 * u, 9 * u, 5 * u);
        ctx.fillStyle = shade(pal.stone, 0.24); ctx.fill();
        sheen(ctx, -3 * u, -53 * u, 4.4 * u, 2.2 * u, 0.22);
        break;
      }

      case 'driftwood': {
        ctx.save(); ctx.rotate(-0.13);
        rr(ctx, -26 * u, -13 * u, 52 * u, 13 * u, 6.5 * u);
        ctx.fillStyle = clay(ctx, -13 * u, 0, pal.bark); ctx.fill();
        sheen(ctx, -5 * u, -10 * u, 14 * u, 2.2 * u, 0.20);
        ctx.restore();
        break;
      }

      case 'crate': {
        // 圆角箱 + 一块更亮的顶面，等距里读得出是个盒子
        rr(ctx, -17 * u, -27 * u, 34 * u, 27 * u, 5 * u);
        ctx.fillStyle = clay(ctx, -27 * u, 0, pal.bark); ctx.fill();
        ell(ctx, 0, -27 * u, 17 * u, 6 * u);
        ctx.fillStyle = shade(pal.bark, 0.26); ctx.fill();
        ctx.globalAlpha = 0.42;
        rr(ctx, -12 * u, -21 * u, 24 * u, 4 * u, 2 * u);
        ctx.fillStyle = shade(pal.warm, 0.1); ctx.fill();
        ctx.globalAlpha = 1;
        break;
      }

      case 'lantern': {
        rr(ctx, -2.6 * u, -52 * u, 5.2 * u, 52 * u, 2.6 * u);
        ctx.fillStyle = clay(ctx, -52 * u, 0, pal.bark); ctx.fill();
        puff(ctx, 0, -59 * u, 22 * u, pal.warm);
        ell(ctx, 0, -59 * u, 7.5 * u, 8.5 * u);
        ctx.fillStyle = grad(ctx, -68 * u, -50 * u, pal.warm, 0.40, -0.06); ctx.fill();
        sheen(ctx, -2.4 * u, -62 * u, 2.6 * u, 1.8 * u, 0.5);
        break;
      }

      case 'brazier': {
        // 碗：底窄口宽，两条弧收出来
        ctx.beginPath();
        ctx.moveTo(-13 * u, -19 * u);
        ctx.quadraticCurveTo(0, -12 * u, 13 * u, -19 * u);
        ctx.quadraticCurveTo(10 * u, -1 * u, 0, 0);
        ctx.quadraticCurveTo(-10 * u, -1 * u, -13 * u, -19 * u);
        ctx.closePath();
        ctx.fillStyle = clay(ctx, -19 * u, 0, pal.stone); ctx.fill();
        var fl = 1 + Math.sin(t * 7 + seed * 10) * 0.14;
        puff(ctx, 0, -30 * u, 26 * u * fl, pal.warm);
        // 火苗：水滴形，尖头也是圆的
        ctx.beginPath();
        ctx.moveTo(0, -46 * u * fl);
        ctx.quadraticCurveTo(9 * u, -30 * u, 6 * u, -20 * u);
        ctx.quadraticCurveTo(0, -14 * u, -6 * u, -20 * u);
        ctx.quadraticCurveTo(-9 * u, -30 * u, 0, -46 * u * fl);
        ctx.closePath();
        ctx.fillStyle = grad(ctx, -46 * u, -16 * u, pal.warm, 0.34, -0.10); ctx.fill();
        break;
      }

      case 'crystal': {
        puff(ctx, 0, -24 * u, 28 * u, pal.accent);
        // 圆角棱柱：尖端用二次曲线收，不是折线
        ctx.beginPath();
        ctx.moveTo(0, -48 * u);
        ctx.quadraticCurveTo(8 * u, -34 * u, 7 * u, -4 * u);
        ctx.quadraticCurveTo(0, 1 * u, -7 * u, -4 * u);
        ctx.quadraticCurveTo(-8 * u, -32 * u, 0, -48 * u);
        ctx.closePath();
        ctx.fillStyle = grad(ctx, -48 * u, 0, pal.accent, 0.30, -0.22); ctx.fill();
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(0, -48 * u);
        ctx.quadraticCurveTo(4 * u, -30 * u, 3 * u, -3 * u);
        ctx.lineTo(0, -1 * u);
        ctx.closePath();
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.globalAlpha = 1;
        break;
      }
    }
    ctx.restore();
  };

  /* 由岛的配色推出装饰物用的一组颜色。
     软胶的色相要低饱和、偏高明度 —— 上一版那组橄榄绿和土黄是"复古游戏"配色，
     跟平台近白 + 柔和的调性差得最远，也是"像素风"观感的另一半来源。 */
  GI.decorPalette = function (isl, band) {
    var pal = isl.island.palette;
    var b = isl.band;
    return {
      sand: pal.sand, warm: pal.warm, accent: pal.accent, water: pal.water,
      deep: band.grad[1],
      leaf:   b === 'sunlit' ? '#7cc49a' : b === 'twilight' ? '#5f93a4' : '#5a6b86',
      leafHi: b === 'sunlit' ? '#a3ddb8' : b === 'twilight' ? '#83b4c0' : '#7b8aa3',
      bark:   b === 'sunlit' ? '#c39a78' : b === 'twilight' ? '#8b7286' : '#6e6779',
      stone:  b === 'sunlit' ? '#d8cec2' : b === 'twilight' ? '#a89fb4' : '#8a8ca2'
    };
  };
})();
