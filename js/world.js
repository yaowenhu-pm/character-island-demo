/* ===== game-island/js/world.js =====
   可走动世界的生成层。三版走动方案（2D 等距 / 3D）共用这一份，
   渲染器只负责"怎么画"，地面长什么样、哪能走、东西摆在哪，全在这里算出来。

   规模化的论点在这里落地：一座岛不是一张美术稿，是
     地形模板(3 套) × 角色种子(1 个整数) × 配色(从立绘取样)
   三个参数跑出来的高度场。换角色只换参数，不换代码，也不请美术。

   对外：
     GI.buildWorld(island) -> {
       C, R,                  网格边长（格）
       h[j*C+i],              高度场 0..1（SEA 以下是水）
       SEA,                   海平面
       land(i,j) / landAt(x,y)  可走判定（x,y 是浮点格坐标）
       hAt(x,y),              双线性插值高度，给 3D 用
       spawn:{x,y},           你的出生点（岸边）
       npc:{x,y},             角色待机点
       spots:[{...prop, x,y}] 道具落到具体格子上
       bounds:{minI,maxI,minJ,maxJ}
     }
*/
(function () {
  var GI = (window.GI = window.GI || {});

  var C = 48, R = 48;      // 48×48 格，够走出"岛比屏幕大"的感觉
  var SEA = 0.30;

  /* ---------- 播种随机 + 值噪声 ---------- */
  function rng(seed) {
    var s = seed % 2147483647;
    if (s <= 0) s += 2147483646;
    return function () { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
  }
  function seedOf(str) {
    var s = 7;
    for (var i = 0; i < str.length; i++) s = (s * 31 + str.charCodeAt(i)) % 2147483647;
    return s;
  }
  function noiseField(seed, n) {
    var r = rng(seed), g = new Float32Array(n * n), i;
    for (i = 0; i < n * n; i++) g[i] = r();
    return function (u, v) {           // u,v ∈ [0,1)
      var x = u * (n - 1), y = v * (n - 1);
      var i0 = Math.floor(x), j0 = Math.floor(y);
      var i1 = Math.min(i0 + 1, n - 1), j1 = Math.min(j0 + 1, n - 1);
      var fx = x - i0, fy = y - j0;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);   // smoothstep
      var a = g[j0 * n + i0], b = g[j0 * n + i1], c = g[j1 * n + i0], d = g[j1 * n + i1];
      return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    };
  }

  /* ---------- 装饰物主题：每套地形一张权重表，撒的时候按权重抽 ----------
     岛上长什么草、堆什么石头也是参数，不是美术稿。加一套主题 = 加一行。 */
  var DECOR_THEME = {
    lagoon: [['palm', 15], ['grass', 30], ['flower', 14], ['rock', 12],
             ['driftwood', 10], ['crate', 6], ['lantern', 7], ['stone', 6]],
    spire:  [['pine', 17], ['grass', 20], ['rock', 26], ['stone', 10],
             ['flower', 6], ['crate', 5], ['lantern', 10], ['crystal', 6]],
    shelf:  [['deadtree', 14], ['stone', 22], ['rock', 20], ['grass', 13],
             ['brazier', 8], ['crystal', 9], ['crate', 6], ['flower', 8]]
  };

  /* ---------- 三套地形模板：同一个 d（到岛心的归一化距离）→ 不同剖面 ---------- */
  var SHAPE = {
    // 环礁潟湖：低平宽阔，中间塌下去一圈成潟湖，走起来是绕湖一周
    lagoon: function (d) {
      // 中间挖空成潟湖，剩下一圈可走的环 —— 走法是绕湖一周
      return (1 - d) - 0.78 * Math.exp(-(d * d) / 0.10);
    },
    // 尖岩孤岛：陡，中间一根高柱，走起来是盘上去
    spire: function (d) {
      return Math.pow(Math.max(0, 1 - d), 2.4) * 1.55;
    },
    // 台地断崖：一块平顶，边缘直落，走起来是一片开阔平台
    shelf: function (d) {
      var t = Math.max(0, 1 - d * 1.16);
      return t > 0.48 ? 0.72 + (t - 0.48) * 0.24 : t * 1.22;
    }
  };

  GI.buildWorld = function (isl) {
    if (isl.__world) return isl.__world;          // 同一角色只算一次

    var shape = SHAPE[isl.island.terrain] || SHAPE.lagoon;
    var seed = seedOf(isl.id);
    var r = rng(seed);
    var nA = noiseField(seed + 11, 7);            // 大尺度：决定海岸线怎么歪
    var nB = noiseField(seed + 97, 17);           // 小尺度：碎石与沙纹

    // 岛心与椭圆比例也由种子定，三座岛的轮廓因此天然不同
    var cx = (C - 1) / 2 + (r() - 0.5) * 5;
    var cy = (R - 1) / 2 + (r() - 0.5) * 5;
    var ax = 0.86 + r() * 0.30;
    var ay = 0.86 + r() * 0.30;

    var h = new Float32Array(C * R);
    var i, j;
    for (j = 0; j < R; j++) {
      for (i = 0; i < C; i++) {
        var nx = (i - cx) / (C / 2) / ax;
        var ny = (j - cy) / (R / 2) / ay;
        var d = Math.sqrt(nx * nx + ny * ny);
        // 海岸线用大尺度噪声推拉，别是个正圆
        d *= 0.80 + nA(i / C, j / R) * 0.42;
        var v = shape(d) + (nB(i / C, j / R) - 0.5) * 0.11;
        h[j * C + i] = Math.max(0, Math.min(1.25, v));
      }
    }

    function hIdx(i, j) {
      if (i < 0 || j < 0 || i >= C || j >= R) return 0;
      return h[j * C + i];
    }
    function hAt(x, y) {                          // 双线性插值，3D 用它把人贴在地面上
      var i0 = Math.floor(x), j0 = Math.floor(y);
      var fx = x - i0, fy = y - j0;
      var a = hIdx(i0, j0), b = hIdx(i0 + 1, j0), c = hIdx(i0, j0 + 1), d2 = hIdx(i0 + 1, j0 + 1);
      return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d2 * fx) * fy;
    }
    function land(i, j) { return hIdx(i, j) > SEA; }
    function landAt(x, y) { return hAt(x, y) > SEA + 0.008; }

    // 陆地包围盒，给相机限位用
    var minI = C, maxI = 0, minJ = R, maxJ = 0, landCount = 0;
    for (j = 0; j < R; j++) for (i = 0; i < C; i++) if (land(i, j)) {
      landCount++;
      if (i < minI) minI = i; if (i > maxI) maxI = i;
      if (j < minJ) minJ = j; if (j > maxJ) maxJ = j;
    }

    // 从目标点找最近的可走格：模板换了道具也自动重排，不用人摆。
    // reachOnly 为真时只在"从出生点走得到"的那块连通域里找，避免道具落在过不去的孤岛上。
    var reach = null;
    function nearestLand(tx, ty, minH, maxH, reachOnly) {
      var best = null, bestD = 1e9;
      for (var jj = 0; jj < R; jj++) for (var ii = 0; ii < C; ii++) {
        if (!land(ii, jj)) continue;
        if (reachOnly && reach && !reach[jj * C + ii]) continue;
        var hv = hIdx(ii, jj);
        if (minH != null && hv < minH) continue;
        if (maxH != null && hv > maxH) continue;
        var dd = (ii - tx) * (ii - tx) + (jj - ty) * (jj - ty);
        if (dd < bestD) { bestD = dd; best = { x: ii + 0.5, y: jj + 0.5 }; }
      }
      return best || { x: cx, y: cy };
    }

    // 出生点：岛的下缘岸边，从这儿往里走
    var spawn = nearestLand(cx, maxJ - 1.5, SEA + 0.01, SEA + 0.13);

    // 从出生点四邻域泛洪，得到真正走得到的那块地。
    // 这一步是"能不能走"的兜底：噪声可能把海岸线切断，切断了就只认主岛。
    reach = new Uint8Array(C * R);
    (function () {
      var stack = [[Math.floor(spawn.x), Math.floor(spawn.y)]], n = 0;
      while (stack.length) {
        var p = stack.pop(), pi = p[0], pj = p[1];
        if (pi < 0 || pj < 0 || pi >= C || pj >= R) continue;
        if (reach[pj * C + pi] || !land(pi, pj)) continue;
        reach[pj * C + pi] = 1; n++;
        stack.push([pi + 1, pj]); stack.push([pi - 1, pj]);
        stack.push([pi, pj + 1]); stack.push([pi, pj - 1]);
      }
      landCount = n;
    })();

    // 角色待机点：主岛上较高处（潟湖版落在环上，尖岩版落在柱顶，台地版落在平顶）
    var npc = nearestLand(cx, cy - 1, SEA + 0.16, null, true);

    // 道具：prop 的 x/y 百分比当成岛上的相对方位，再吸附到最近的可走格
    var spots = isl.props.map(function (p) {
      var tx = minI + (p.x / 100) * (maxI - minI);
      var ty = minJ + (p.y / 100) * (maxJ - minJ);
      var s = nearestLand(tx, ty, SEA + 0.02, null, true);
      return {
        id: p.id, emoji: p.emoji, label: p.label, zh: p.zh,
        game: p.game, note: p.note, x: s.x, y: s.y
      };
    });
    // 道具之间别叠在一起
    for (i = 0; i < spots.length; i++) for (j = i + 1; j < spots.length; j++) {
      var dx = spots[i].x - spots[j].x, dy = spots[i].y - spots[j].y;
      if (dx * dx + dy * dy < 16) {
        var s2 = nearestLand(spots[j].x + 4, spots[j].y + 3, SEA + 0.02, null, true);
        spots[j].x = s2.x; spots[j].y = s2.y;
      }
    }

    /* ---------- 装饰物：按主题权重撒在可走地上，避开出生点、角色和道具 ---------- */
    var theme = DECOR_THEME[isl.island.terrain] || DECOR_THEME.lagoon;
    var wsum = 0;
    for (i = 0; i < theme.length; i++) wsum += theme[i][1];
    var clear = [{ x: spawn.x, y: spawn.y, r: 2.6 }, { x: npc.x, y: npc.y, r: 3.2 }];
    for (i = 0; i < spots.length; i++) clear.push({ x: spots[i].x, y: spots[i].y, r: 2.8 });

    var decor = [];
    var dr = rng(seed + 4242);
    for (j = 0; j < R; j++) {
      for (i = 0; i < C; i++) {
        if (!reach[j * C + i]) continue;
        if (dr() > 0.17) continue;                       // 约 17% 的可走格上长东西
        var px = i + 0.16 + dr() * 0.68;
        var py = j + 0.16 + dr() * 0.68;
        var ok = true;
        for (k = 0; k < clear.length; k++) {
          var ddx = px - clear[k].x, ddy = py - clear[k].y;
          if (ddx * ddx + ddy * ddy < clear[k].r * clear[k].r) { ok = false; break; }
        }
        if (!ok) continue;
        // 高处偏石头、低处偏草木：同一张权重表里再按高度做一次偏移
        var hv3 = hIdx(i, j);
        var high = (hv3 - SEA) / Math.max(0.01, 1.0 - SEA);
        var wts = [], tot = 0;
        for (k = 0; k < theme.length; k++) {
          var nm = theme[k][0], wgt = theme[k][1];
          if (nm === 'rock' || nm === 'stone' || nm === 'crystal') wgt *= 0.5 + high * 1.6;
          if (nm === 'grass' || nm === 'flower' || nm === 'driftwood') wgt *= 1.5 - high * 1.1;
          if (wgt < 0) wgt = 0;
          wts.push(wgt); tot += wgt;
        }
        var pick = dr() * tot, acc2 = 0, type = theme[theme.length - 1][0];
        for (k = 0; k < theme.length; k++) {
          acc2 += wts[k];
          if (pick <= acc2) { type = theme[k][0]; break; }
        }
        decor.push({
          t: type, x: px, y: py,
          s: 0.72 + dr() * 0.62,                          // 大小抖动
          f: dr() < 0.5 ? -1 : 1,                         // 左右翻转
          k: dr()                                          // 给绘制器做相位种子
        });
      }
    }
    decor.sort(function (a, b) { return (a.x + a.y) - (b.x + b.y); });

    var w = {
      C: C, R: R, SEA: SEA, h: h, decor: decor,
      hIdx: hIdx, hAt: hAt, land: land, landAt: landAt,
      reach: reach,
      walkable: function (x, y) {                 // 渲染器用这个做碰撞
        var ii = Math.floor(x), jj = Math.floor(y);
        if (ii < 0 || jj < 0 || ii >= C || jj >= R) return false;
        return !!reach[jj * C + ii];
      },
      spawn: spawn, npc: npc, spots: spots,
      landCount: landCount,
      bounds: { minI: minI, maxI: maxI, minJ: minJ, maxJ: maxJ },
      // 陆地占比：三座岛"能走多大一片"的客观差异，界面上会写出来
      area: Math.round(landCount / (C * R) * 1000) / 10
    };
    isl.__world = w;
    return w;
  };
})();
