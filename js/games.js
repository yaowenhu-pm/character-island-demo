/* ===== game-island/js/games.js =====
   共享玩法引擎。三版方案共用这一份 —— 方案差异只在“岛怎么呈现”，
   不在“游戏怎么玩”。这也是规模化成本的核心假设：引擎是常数，角色是变量。

   对外接口：
     GI.play(phoneEl, island, gameDef, onDone)   打开一局，结束时回调 onDone(rewardBubbles)
     GI.fx.bubbles(phoneEl, x, y, n)             气泡上浮特效（复用 nv.css 的观感）
     GI.toast(phoneEl, text)                     结算飘条
*/
(function () {
  var GI = (window.GI = window.GI || {});

  /* ---------------- 通用特效 ---------------- */
  GI.fx = {
    bubbles: function (phone, x, y, n) {
      for (var i = 0; i < (n || 6); i++) {
        (function (i) {
          setTimeout(function () {
            var b = document.createElement('div');
            b.className = 'bub-fx';
            b.textContent = '🫧';
            b.style.left = (x + (Math.random() * 40 - 20)) + 'px';
            b.style.top = (y + (Math.random() * 16 - 8)) + 'px';
            b.style.fontSize = (10 + Math.random() * 8) + 'px';
            phone.appendChild(b);
            setTimeout(function () { b.remove(); }, 1100);
          }, i * 70);
        })(i);
      }
    }
  };

  GI.toast = function (phone, text) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    phone.appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  };

  /* ---------------- 游戏层外壳 ---------------- */
  function sheet(phone, island, g) {
    var layer = phone.querySelector('.gm');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'gm';
      phone.appendChild(layer);
    }
    var eng = GI.ENGINES[g.engine];
    layer.innerHTML =
      '<div class="gm-sheet">' +
        '<div class="gm-grip"></div>' +
        '<div class="gm-kicker">' + island.name.toUpperCase() + ' · ' + eng.name + ' · ' + g.min + ' MIN</div>' +
        '<div class="gm-title">' + g.name + '<span style="font-size:12px;font-weight:600;opacity:.5;margin-left:8px">' + g.zh + '</span></div>' +
        '<div class="gm-blurb">' + g.blurb + '</div>' +
        '<div class="gm-body"></div>' +
      '</div>';
    layer.classList.add('on');
    layer.onclick = function (e) { if (e.target === layer) close(phone); };
    return layer.querySelector('.gm-body');
  }

  function close(phone) {
    var l = phone.querySelector('.gm');
    if (l) { l.classList.remove('on'); l.innerHTML = ''; }
  }
  GI.closeGame = close;

  function finish(phone, island, g, onDone, line) {
    var body = phone.querySelector('.gm-body');
    if (body) {
      body.innerHTML =
        '<div class="gm-say">' + line + '</div>' +
        '<div class="buddy" style="margin-top:13px">' +
          '<div class="buddy-av">🫧</div>' +
          '<div class="buddy-tx"><span class="buddy-tag">DIVE BUDDY</span>这一局记进了你们的深度。+' + g.reward +
          ' 气泡已经进钱包，聊天页和 Skill 里都能用。</div>' +
        '</div>' +
        '<div class="gm-row"><button class="gm-btn pri" data-act="done">回到岛上</button>' +
        '<button class="gm-btn" data-act="chat">把这局带进聊天</button></div>';
      body.querySelectorAll('button').forEach(function (b) {
        b.onclick = function () {
          close(phone);
          if (b.dataset.act === 'chat') GI.toast(phone, '已作为上下文带入 ' + island.name + ' 的聊天');
        };
      });
    }
    GI.fx.bubbles(phone, 195, 560, 8);
    if (onDone) onDone(g.reward);
  }

  /* ---------------- 引擎 1：接龙 relay ---------------- */
  var RELAY = {
    'lyric-relay': {
      open: '(他靠在音箱上，用两根手指敲着节拍。)<br>“返场我留了一句没唱。你接下一句，我就把调子带回来。”',
      steps: [
        { q: '“灯全灭了，只剩——”', a: ['只剩你还站在原地', '只剩音箱还在嗡嗡响', '只剩我忘了词'] },
        { q: '“那我就把这句唱慢一点，慢到——”', a: ['慢到你能跟上', '慢到天亮', '慢到没人想走'] },
        { q: '“最后一句给你。你说，唱给谁？”', a: ['唱给今晚没走的人', '唱给你自己', '不用唱，坐一会儿'] }
      ],
      end: '(他把麦克风架转向你，笑了一下。)<br>“行。这版比我原来那句好。下次返场就用你的。”'
    },
    cipher: {
      open: '(灯塔的光转过来，停了两秒，又转走。)<br>“它在打信号。你补完下一段，它才继续。”',
      steps: [
        { q: '短—长—短，然后呢？', a: ['再来一个短', '停一拍', '直接长'] },
        { q: '“灯塔是给谁留的？”', a: ['给还没上岸的人', '给他自己', '不知道，也不想问'] },
        { q: '“如果今晚它灭了呢？”', a: ['那我在岛上等天亮', '那我把它修好', '那说明你不想被找到'] }
      ],
      end: '(灯塔的光稳住了，正对着棋桌那边。)<br>“……你猜得太准了。这不像第一次来的人。”'
    }
  };

  function playRelay(phone, island, g, onDone) {
    var body = sheet(phone, island, g);
    var conf = RELAY[g.id] || RELAY['lyric-relay'];
    var i = 0;
    function step() {
      if (i >= conf.steps.length) return finish(phone, island, g, onDone, conf.end);
      var s = conf.steps[i];
      body.innerHTML =
        '<div class="gm-say">' + (i === 0 ? conf.open + '<br><br>' : '') + s.q + '</div>' +
        '<div style="margin-top:12px">' + s.a.map(function (t, k) {
          return '<button class="gm-btn" data-k="' + k + '" style="width:100%;text-align:left;margin-top:8px">' + t + '</button>';
        }).join('') + '</div>' +
        '<div style="margin-top:12px;font-size:10px;font-weight:800;letter-spacing:1.2px;opacity:.4">第 ' + (i + 1) + ' / ' + conf.steps.length + ' 轮</div>';
      body.querySelectorAll('button').forEach(function (b) {
        b.onclick = function () { i++; GI.fx.bubbles(phone, 195, 620, 2); step(); };
      });
    }
    step();
  }

  /* ---------------- 引擎 2：你画我猜 draw-guess ---------------- */
  var WORDS = {
    'draw-setlist': ['安可', '雨夜的第一首', '断掉的琴弦', '空着的第一排'],
    'draw-rival':   ['鼓槌', '空着的舞台', '输掉的那场', '霓虹招牌'],
    'draw-heir':    ['旧灯塔', '没寄出的信', '黑棋的王', '一把钥匙']
  };

  function playDraw(phone, island, g, onDone) {
    var body = sheet(phone, island, g);
    var pool = WORDS[g.id] || WORDS['draw-setlist'];
    var word = pool[Math.floor(Math.random() * pool.length)];
    body.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:9px">' +
        '<span style="font-size:10px;font-weight:800;letter-spacing:1.3px;opacity:.45">你要画的是</span>' +
        '<span style="font-size:14px;font-weight:820;color:var(--g-yellow)">' + word + '</span>' +
        '<button class="gm-btn" data-act="clear" style="margin-left:auto;flex:none;padding:6px 12px;font-size:11px">清空</button>' +
      '</div>' +
      '<canvas width="640" height="440" style="width:100%;aspect-ratio:64/44;border-radius:16px;background:#f6f4ef;display:block;cursor:crosshair;touch-action:none"></canvas>' +
      '<div class="gm-say" data-role="say" style="margin-top:11px"><em>(' + island.name + ' 那边安静着，他在看。)</em></div>' +
      '<div class="gm-row"><button class="gm-btn pri" data-act="guess">让他猜</button>' +
      '<button class="gm-btn" data-act="quit">先不画了</button></div>';

    var cv = body.querySelector('canvas'), cx = cv.getContext('2d');
    cx.lineWidth = 7; cx.lineCap = 'round'; cx.lineJoin = 'round'; cx.strokeStyle = '#2b2530';
    var drawing = false, strokes = 0;
    function pt(e) {
      var r = cv.getBoundingClientRect();
      var p = e.touches ? e.touches[0] : e;
      return { x: (p.clientX - r.left) / r.width * cv.width, y: (p.clientY - r.top) / r.height * cv.height };
    }
    function down(e) { e.preventDefault(); drawing = true; strokes++; var p = pt(e); cx.beginPath(); cx.moveTo(p.x, p.y); }
    function move(e) { if (!drawing) return; e.preventDefault(); var p = pt(e); cx.lineTo(p.x, p.y); cx.stroke(); }
    function up() { drawing = false; }
    cv.addEventListener('mousedown', down); cv.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    cv.addEventListener('touchstart', down); cv.addEventListener('touchmove', move); cv.addEventListener('touchend', up);

    var say = body.querySelector('[data-role="say"]');
    body.querySelector('[data-act="clear"]').onclick = function () { cx.clearRect(0, 0, cv.width, cv.height); strokes = 0; };
    body.querySelector('[data-act="quit"]').onclick = function () { close(phone); };
    body.querySelector('[data-act="guess"]').onclick = function () {
      if (!strokes) { say.innerHTML = '<em>(他等了一会儿。)</em> “白纸也算一种答案？”'; return; }
      var wrong = ['一只鞋？', '……一把伞。', '是那晚的雨吗？'];
      say.innerHTML = '<em>(他歪着头看了几秒。)</em> “' + wrong[Math.floor(Math.random() * wrong.length)] + '”';
      setTimeout(function () {
        say.innerHTML = '<em>(他忽然坐直了。)</em> “等等 —— 是' + word + '。你怎么知道这个。”';
        setTimeout(function () {
          finish(phone, island, g, onDone,
            '(他把你画的那张收进了 Keepsakes。)<br>“留着。下次我唱到这句的时候拿出来。”');
        }, 1300);
      }, 1400);
    };
  }

  /* ---------------- 引擎 3：棋类 board（国际象棋，规则简化版） ---------------- */
  /* 两边都用实心字形，只靠填色区分黑白 —— 空心字形在深色棋盘上几乎看不见 */
  var GLYPH = { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟', k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  var KAI_LINE = [
    '“这一步是想问我什么？”', '“你走得比上次慢。在想事情。”', '“可以。我陪你走完。”',
    '“别让我猜你下一步，我不想猜准。”', '“这里我本来会走别的。你先。”', '“……有意思。”'
  ];

  function playChess(phone, island, g, onDone) {
    var body = sheet(phone, island, g);
    // 小写 = 黑（Kai），大写 = 白（你）
    var B = [
      'rnbqkbnr'.split(''), 'pppppppp'.split(''), '········'.split(''), '········'.split(''),
      '········'.split(''), '········'.split(''), 'PPPPPPPP'.split(''), 'RNBQKBNR'.split('')
    ];
    var sel = null, moved = 0;
    body.innerHTML =
      '<div class="cb"></div>' +
      '<div class="gm-say" data-role="say" style="margin-top:11px"><em>(他把黑棋那边留给自己，指了指棋盘。)</em> “你先。”</div>' +
      '<div class="gm-row"><button class="gm-btn" data-act="quit">留着下次下</button>' +
      '<button class="gm-btn pri" data-act="end">就到这儿（结算）</button></div>';
    var wrap = body.querySelector('.cb');
    wrap.style.cssText = 'display:grid;grid-template-columns:repeat(8,1fr);border-radius:14px;overflow:hidden;border:1px solid rgba(255,255,255,.18)';
    var say = body.querySelector('[data-role="say"]');

    function isW(c) { return c !== '·' && c === c.toUpperCase(); }
    function legal(r, c, r2, c2) {
      var p = B[r][c], t = B[r2][c2];
      if (p === '·' || !isW(p)) return false;
      if (t !== '·' && isW(t)) return false;
      var dr = r2 - r, dc = c2 - c, ar = Math.abs(dr), ac = Math.abs(dc);
      function clear() {
        var sr = Math.sign(dr), sc = Math.sign(dc), i = r + sr, j = c + sc;
        while (i !== r2 || j !== c2) { if (B[i][j] !== '·') return false; i += sr; j += sc; }
        return true;
      }
      switch (p) {
        case 'P': if (dc === 0 && t === '·') return dr === -1 || (r === 6 && dr === -2 && B[5][c] === '·');
                  return dr === -1 && ac === 1 && t !== '·';
        case 'N': return (ar === 1 && ac === 2) || (ar === 2 && ac === 1);
        case 'B': return ar === ac && clear();
        case 'R': return (ar === 0 || ac === 0) && clear();
        case 'Q': return (ar === ac || ar === 0 || ac === 0) && clear();
        case 'K': return ar <= 1 && ac <= 1;
      }
      return false;
    }
    function blackMove() {
      // 贪心：优先吃子，否则随机合法推进
      var best = null, all = [];
      for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
        var p = B[r][c]; if (p === '·' || isW(p)) continue;
        for (var r2 = 0; r2 < 8; r2++) for (var c2 = 0; c2 < 8; c2++) {
          var t = B[r2][c2]; if (t !== '·' && !isW(t)) continue;
          var dr = r2 - r, dc = c2 - c, ar = Math.abs(dr), ac = Math.abs(dc), ok = false;
          function clr() { var sr = Math.sign(dr), sc = Math.sign(dc), i = r + sr, j = c + sc;
            while (i !== r2 || j !== c2) { if (B[i][j] !== '·') return false; i += sr; j += sc; } return true; }
          if (p === 'p') ok = (dc === 0 && t === '·' && (dr === 1 || (r === 1 && dr === 2 && B[2][c] === '·'))) || (dr === 1 && ac === 1 && t !== '·');
          else if (p === 'n') ok = (ar === 1 && ac === 2) || (ar === 2 && ac === 1);
          else if (p === 'b') ok = ar === ac && clr();
          else if (p === 'r') ok = (ar === 0 || ac === 0) && clr();
          else if (p === 'q') ok = (ar === ac || ar === 0 || ac === 0) && clr();
          else if (p === 'k') ok = ar <= 1 && ac <= 1;
          if (!ok) continue;
          var mv = { r: r, c: c, r2: r2, c2: c2, cap: t !== '·' };
          all.push(mv); if (mv.cap && !best) best = mv;
        }
      }
      var m = best || all[Math.floor(Math.random() * all.length)];
      if (!m) return;
      B[m.r2][m.c2] = B[m.r][m.c]; B[m.r][m.c] = '·';
    }
    function render() {
      wrap.innerHTML = '';
      for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
        var d = document.createElement('div');
        var dark = (r + c) % 2 === 1;
        d.style.cssText = 'aspect-ratio:1;display:grid;place-items:center;font-size:19px;line-height:1;cursor:pointer;' +
          'background:' + (dark ? '#4a4160' : '#cdc4dc') + ';color:' + (isW(B[r][c]) ? '#fffdf8' : '#14111c') + ';' +
          'text-shadow:' + (isW(B[r][c]) ? '0 1px 2px rgba(0,0,0,.7)' : '0 1px 0 rgba(255,255,255,.25)') + ';';
        if (sel && sel[0] === r && sel[1] === c) d.style.background = '#8c72ff';
        else if (sel && legal(sel[0], sel[1], r, c)) d.style.boxShadow = 'inset 0 0 0 2px rgba(255,214,107,.85)';
        d.textContent = B[r][c] === '·' ? '' : GLYPH[B[r][c]];
        (function (r, c) {
          d.onclick = function () {
            if (sel && legal(sel[0], sel[1], r, c)) {
              B[r][c] = B[sel[0]][sel[1]]; B[sel[0]][sel[1]] = '·'; sel = null; moved++;
              render();
              setTimeout(function () {
                blackMove(); render();
                say.innerHTML = '<em>(他落子，没抬头。)</em> ' + KAI_LINE[Math.min(moved - 1, KAI_LINE.length - 1)];
                if (moved >= 4) say.innerHTML += '<br><span style="opacity:.55;font-size:11px">已经走了 ' + moved + ' 步，随时可以结算。</span>';
              }, 460);
            } else if (isW(B[r][c])) { sel = [r, c]; render(); }
            else { sel = null; render(); }
          };
        })(r, c);
        wrap.appendChild(d);
      }
    }
    render();
    body.querySelector('[data-act="quit"]').onclick = function () { close(phone); };
    body.querySelector('[data-act="end"]').onclick = function () {
      if (moved < 2) { say.innerHTML = '“才两步。再走走，我不着急。”'; return; }
      finish(phone, island, g, onDone,
        '(他把棋盘照原样留着，没收。)<br>“别收。下次你从这一步接着走 —— 我记得住。”');
    };
  }

  /* ---------------- 引擎 4：节奏跟拍 rhythm ---------------- */
  function playRhythm(phone, island, g, onDone) {
    var body = sheet(phone, island, g);
    var pattern = [1, 0, 1, 1, 0, 1, 0, 1];
    var idx = -1, hits = 0, misses = 0, timer = null;
    body.innerHTML =
      '<div class="rh" style="display:flex;gap:6px;justify-content:center;margin:6px 0 16px"></div>' +
      '<button class="gm-btn pri" data-act="tap" style="width:100%;padding:26px;font-size:15px">跟着敲</button>' +
      '<div class="gm-say" data-role="say" style="margin-top:11px"><em>(他数了三下。)</em> “亮的那格就敲。别抢拍。”</div>' +
      '<div class="gm-row"><button class="gm-btn" data-act="quit">停</button></div>';
    var rh = body.querySelector('.rh'), say = body.querySelector('[data-role="say"]');
    pattern.forEach(function () {
      var d = document.createElement('div');
      d.style.cssText = 'width:26px;height:26px;border-radius:8px;background:rgba(255,255,255,.10);border:1px solid rgba(255,255,255,.16);transition:all .12s';
      rh.appendChild(d);
    });
    var cells = rh.children, armed = false;
    timer = setInterval(function () {
      if (idx >= 0) {
        cells[idx].style.background = 'rgba(255,255,255,.10)';
        cells[idx].style.transform = 'none';
        if (pattern[idx] && !armed) { misses++; }
      }
      idx = (idx + 1) % pattern.length;
      armed = false;
      if (pattern[idx]) {
        cells[idx].style.background = 'var(--g-yellow)';
        cells[idx].style.transform = 'scale(1.18)';
      }
      if (hits >= 5) {
        clearInterval(timer);
        finish(phone, island, g, onDone,
          misses > 3
            ? '(他停下来，笑了一声。)<br>“抢了几拍。但你在跟，这就够了 —— 再来一次？”'
            : '(他把手上的拍子收住。)<br>“稳。下次现场我不用回头看你在不在。”');
      }
    }, 620);
    body.querySelector('[data-act="tap"]').onclick = function () {
      if (pattern[idx] && !armed) { armed = true; hits++; GI.fx.bubbles(phone, 195, 640, 1); say.innerHTML = '<em>准。</em> ' + hits + ' / 5'; }
      else { misses++; say.innerHTML = '<em>(空了一下。)</em> “慢半拍，别急。”'; }
    };
    body.querySelector('[data-act="quit"]').onclick = function () { clearInterval(timer); close(phone); };
  }

  /* ---------------- 引擎 5：找物 hidden-object ---------------- */
  function playHidden(phone, island, g, onDone) {
    var body = sheet(phone, island, g);
    var spots = [
      { x: 22, y: 66, hit: false, decoy: '一只空罐子' },
      { x: 61, y: 38, hit: true,  decoy: '' },
      { x: 78, y: 72, hit: false, decoy: '缠住的电线' },
      { x: 40, y: 24, hit: false, decoy: '半张海报' },
      { x: 88, y: 46, hit: false, decoy: '碎掉的镲片' }
    ];
    var found = 0;
    body.innerHTML =
      '<div class="ho" style="position:relative;width:100%;aspect-ratio:4/3;border-radius:16px;overflow:hidden;' +
      'background:radial-gradient(120% 90% at 30% 20%, #3d3358, #1a1726 70%);border:1px solid rgba(255,255,255,.14)"></div>' +
      '<div class="gm-say" data-role="say" style="margin-top:11px"><em>(她翻了翻背包，没找到。)</em> “最后一根。你找得到我就服你。”</div>' +
      '<div class="gm-row"><button class="gm-btn" data-act="quit">找不到，我放弃</button></div>';
    var ho = body.querySelector('.ho'), say = body.querySelector('[data-role="say"]');
    // 礁石底纹
    for (var i = 0; i < 14; i++) {
      var rock = document.createElement('div');
      rock.style.cssText = 'position:absolute;border-radius:50% 50% 42% 58%;background:rgba(255,255,255,' + (0.03 + Math.random() * 0.05) + ');' +
        'width:' + (16 + Math.random() * 54) + 'px;height:' + (12 + Math.random() * 34) + 'px;' +
        'left:' + (Math.random() * 88) + '%;top:' + (Math.random() * 78) + '%;';
      ho.appendChild(rock);
    }
    spots.forEach(function (s) {
      var d = document.createElement('div');
      d.style.cssText = 'position:absolute;left:' + s.x + '%;top:' + s.y + '%;width:32px;height:32px;margin:-16px 0 0 -16px;' +
        'border-radius:50%;cursor:pointer;display:grid;place-items:center;font-size:15px;opacity:.34;transition:all .2s';
      d.textContent = s.hit ? '🥢' : '·';
      d.onmouseenter = function () { d.style.opacity = '.6'; };
      d.onmouseleave = function () { d.style.opacity = s.hit && found ? '1' : '.34'; };
      d.onclick = function () {
        if (s.hit) {
          found = 1; d.style.opacity = '1'; d.style.fontSize = '22px';
          GI.fx.bubbles(phone, 195, 500, 5);
          say.innerHTML = '<em>(她凑过来看了一眼，愣住。)</em> “……卡在珊瑚缝里。你眼神比我好。”';
          setTimeout(function () {
            finish(phone, island, g, onDone,
              '(她把鼓槌在手里转了一圈。)<br>“下次我再丢，还是叫你。别嫌烦。”');
          }, 1500);
        } else {
          say.innerHTML = '<em>(你捡起来一看。)</em> “' + s.decoy + '。不是这个。”';
        }
      };
      ho.appendChild(d);
    });
    body.querySelector('[data-act="quit"]').onclick = function () { close(phone); };
  }

  /* ---------------- 分发 ---------------- */
  var ENGINE_FN = {
    relay: playRelay,
    'draw-guess': playDraw,
    board: playChess,
    rhythm: playRhythm,
    'hidden-object': playHidden
  };

  GI.play = function (phone, island, g, onDone) {
    var fn = ENGINE_FN[g.engine];
    if (!fn) { GI.toast(phone, '该玩法引擎待实现：' + g.engine); return; }
    fn(phone, island, g, onDone);
  };
})();
