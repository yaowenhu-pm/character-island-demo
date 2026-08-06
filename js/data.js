/* ===== game-island/js/data.js =====
   角色岛数据契约（ISLAND CONTRACT v0.1）

   这份文件是三版方案共用的唯一数据源，也是“能不能规模化到上千角色”这个问题的答案本身：
   同一套渲染器 + 同一批玩法引擎，一个角色只贡献一条 JSON 记录。
   记录里的每个字段都标了它在规模化时的来源：
     [人工]  必须真人定稿（世界观、台词口吻）
     [派生]  可从已有系统对象自动推导（关系深度、生物图鉴、剧集）
     [生成]  可由模型/脚本批量产出后人工抽检
*/
(function () {
  var GI = (window.GI = window.GI || {});

  /* ---------- 1. 关系深度带：直接沿用数值体系 v1.4，不新造一套 ---------- */
  GI.BANDS = {
    sunlit:   { name: 'Sunlit',   zh: '敞开与生长', grad: ['#7fc4f2', '#2c6ea8'], sky: ['#ffd9a8', '#8fc5ff'], hour: '黄昏前' },
    twilight: { name: 'Twilight', zh: '主动靠近与感知', grad: ['#4b5aa8', '#232a66'], sky: ['#7a6bd8', '#2b2f6b'], hour: '入夜' },
    midnight: { name: 'Midnight', zh: '边界与深层', grad: ['#272a68', '#12123a'], sky: ['#2b2f6b', '#101033'], hour: '深夜' },
    abyss:    { name: 'Abyss',    zh: '互为光源', grad: ['#191b48', '#0b0c26'], sky: ['#141640', '#07081c'], hour: '黎明前' }
  };

  /* ---------- 2. 生物图鉴 12 只：与 numeric/js/nv/tables.js 完全同表 ---------- */
  GI.CREATURES = {
    scallop:    { label: 'Pearl Scallop',      zh: '珍珠贝', glyph: '🐚' },
    coral:      { label: 'Coral',              zh: '珊瑚',   glyph: '🪸' },
    seahorse:   { label: 'Seahorse',           zh: '海马',   glyph: '🐴' },
    dolphin:    { label: 'Dolphin',            zh: '海豚',   glyph: '🐬' },
    jellyfish:  { label: 'Jellyfish',          zh: '水母',   glyph: '🎐' },
    manta:      { label: 'Manta Ray',          zh: '蝠鲼',   glyph: '🛸' },
    crab:       { label: 'Deep-sea Crab',      zh: '螃蟹',   glyph: '🦀' },
    squid:      { label: 'Squid',              zh: '鱿鱼',   glyph: '🦑' },
    chimaera:   { label: 'Chimaera',           zh: '银鲛',   glyph: '🦈' },
    lanternfish:{ label: 'Lanternfish',        zh: '灯笼鱼', glyph: '🏮' },
    spermwhale: { label: 'Sperm Whale',        zh: '抹香鲸', glyph: '🐋' },
    moonpillar: { label: 'Moon-pillar Shell',  zh: '月柱花贝', glyph: '🌙' }
  };

  /* ---------- 3. 玩法引擎：全平台只维护这几个，角色只填内容 ----------
     规模化的关键论点在这里 —— 引擎数量是常数，角色数量是变量。 */
  GI.ENGINES = {
    relay:        { name: '接龙', zh: '轮流补完一段文本', input: '词库 12 条 + 角色收尾台词 3 条', build: 'M', reuse: '全角色' },
    'draw-guess': { name: '你画我猜', zh: '画布 + 角色猜词', input: '词库 30 条（可从剧集实体自动抽）', build: 'M', reuse: '全角色' },
    board:        { name: '棋类对弈', zh: '回合制棋盘，角色为对手', input: '难度档 + 落子点评台词 8 条', build: 'L', reuse: '全角色' },
    rhythm:       { name: '节奏跟拍', zh: '跟随节拍点击', input: '一段 20s 音频 + 谱面', build: 'M', reuse: '音乐系角色' },
    'hidden-object': { name: '找物', zh: '场景内找出指定物件', input: '一张场景图 + 5 个热区坐标', build: 'S', reuse: '全角色' },
    'choice-scene': { name: '情境选择', zh: '复用 CHOOSE LIFE 的选项分支', input: '3 个情境 × 2 选项', build: 'S', reuse: '全角色' }
  };

  /* ---------- 4. 岛屿地形模板：有限套模板 × 参数，不是一岛一画 ---------- */
  GI.TERRAINS = {
    lagoon: { zh: '环礁潟湖', silhouette: 'M0,120 C60,92 108,104 150,86 C196,66 244,80 300,66 L300,160 L0,160 Z' },
    spire:  { zh: '尖岩孤岛', silhouette: 'M0,132 C48,126 84,118 116,72 C132,50 152,52 168,80 C200,112 252,120 300,128 L300,160 L0,160 Z' },
    shelf:  { zh: '台地断崖', silhouette: 'M0,128 L84,128 L96,80 L214,80 L226,124 L300,124 L300,160 L0,160 Z' }
  };

  /* ---------- 4.5 你（玩家）的素体：所有角色共用一套，规模化时零增量 ---------- */
  GI.PLAYER = {
    skin: '#f4d2b4', hair: '#1f4a55', hairHi: null,
    suit: '#2e8f92', suitHi: '#49bdb4', accent: '#7FE9D4',
    hairStyle: 'hood', prop: 'none'
  };

  /* ---------- 5. 角色岛记录 ---------- */
  GI.ISLANDS = [
    {
      /* [派生] 全部来自现有角色档案 */
      id: 'vio', name: 'Vio', role: 'Lead singer', drama: 'CHOOSE LIFE',
      art: 'assets/choose_life_4.png',
      band: 'sunlit', level: 3, depth: 26, meters: 152, bubbles: 24,

      /* [人工] 岛名与一句话世界观：唯一必须真人定稿的部分 */
      island: {
        name: 'Encore Isle', zh: '返场岛',
        line: '他把没唱完的那场返场，留在了这座岛上。',
        terrain: 'lagoon',
        /* [生成] 配色可由立绘主色自动取样 */
        palette: { accent: '#C9A0FF', warm: '#FFD66B', sand: '#e4c39b', water: '#5fa8dd' },
        weatherNote: '涨潮，风把音箱吹得嗡嗡响'
      },

      /* [生成] 道具 = 剧集实体自动落位，人工只调位置 */
      props: [
        { id: 'stage',  emoji: '🎤', label: 'Tide Stage',   zh: '潮汐舞台', x: 33, y: 44, game: 'lyric-relay' },
        { id: 'amp',    emoji: '🔊', label: 'Amp Stack',    zh: '音箱堆',   x: 70, y: 58, game: 'soundcheck' },
        { id: 'easel',  emoji: '🎨', label: 'Setlist Board',zh: '歌单板',   x: 17, y: 64, game: 'draw-setlist' },
        { id: 'mail',   emoji: '🫧', label: 'Bubble Drift', zh: '气泡漂流', x: 88, y: 28, game: null, note: '今日气泡已收' }
      ],

      /* [生成] 岛上形象 = 十来个参数，不是一张美术稿。配色对着立绘取的 */
      avatar: {
        skin: '#f0c9a8', hair: '#2a2233', hairHi: '#9b6fe0',
        suit: '#221d2b', suitHi: '#3b3350', accent: '#C9A0FF',
        hairStyle: 'spiky', prop: 'mic'
      },

      creatures: ['scallop', 'coral', 'seahorse'],
      /* [派生] 与聊天页 Skill 同一份产物，岛上是它的陈列面 */
      keepsakes: [{ glyph: '≋', title: 'Voice mail · after the encore' }, { glyph: '▣', title: 'Lyric card · 03' }],

      games: [
        { id: 'lyric-relay',  engine: 'relay',       name: 'Lyric Relay',       zh: '接歌词',   reward: 10, min: 3, blurb: '他留了一句没唱完的词，你接下一句。' },
        { id: 'draw-setlist', engine: 'draw-guess',  name: 'Draw the Setlist',  zh: '你画我猜', reward: 10, min: 4, blurb: '你画一首歌，他来猜今晚该唱哪首。' },
        { id: 'soundcheck',   engine: 'rhythm',      name: 'Soundcheck',        zh: '试音跟拍', reward: 10, min: 2, blurb: '跟上他的鼓点，音箱就不会再啸叫。' }
      ],
      buddyLine: 'Vio 的岛今天涨潮了。你上次留下的那句词还在舞台上。'
    },

    {
      id: 'nyx', name: 'Nyx', role: 'Drummer', drama: 'Bitter Rivals',
      art: 'assets/choose_life_1.png',
      band: 'twilight', level: 5, depth: 210, meters: 486, bubbles: 61,

      island: {
        name: 'Backbeat Reef', zh: '后拍礁',
        line: '退潮时礁石会露出来，上面全是她丢的鼓槌。',
        terrain: 'spire',
        palette: { accent: '#8FC5FF', warm: '#FFB3C7', sand: '#7d6f8f', water: '#3b4a8f' },
        weatherNote: '退潮，霓虹招牌在滴水'
      },

      props: [
        { id: 'kit',    emoji: '🥁', label: 'Reef Kit',      zh: '礁上鼓组', x: 32, y: 48, game: 'beat-match' },
        { id: 'sticks', emoji: '🥢', label: 'Lost Sticks',   zh: '丢失的鼓槌', x: 17, y: 68, game: 'find-stick' },
        { id: 'neon',   emoji: '🪧', label: 'Neon Sign',     zh: '霓虹招牌', x: 73, y: 34, game: 'draw-rival' },
        { id: 'tide',   emoji: '🪸', label: 'Coral Shelf',   zh: '珊瑚台',   x: 88, y: 64, game: null, note: '珊瑚已收录进图鉴' }
      ],

      avatar: {
        skin: '#f2cdb2', hair: '#241d2e', hairHi: '#c98fd8',
        suit: '#1e1a26', suitHi: '#3a2f46', accent: '#FFB3C7',
        hairStyle: 'pony', prop: 'sticks'
      },

      creatures: ['scallop', 'coral', 'seahorse', 'dolphin', 'jellyfish'],
      keepsakes: [{ glyph: '≋', title: 'Voice mail · 2 a.m. practice' }, { glyph: '♪', title: 'Picked song · Bitter Rivals OST' }],

      games: [
        { id: 'find-stick', engine: 'hidden-object', name: 'Find the Drumstick', zh: '找鼓槌',   reward: 10, min: 2, blurb: '她又丢了一根鼓槌。这次藏在礁石缝里。' },
        { id: 'beat-match', engine: 'rhythm',        name: 'Beat Match',         zh: '对拍',     reward: 10, min: 3, blurb: '她打一段，你原样打回去。错一下就重来。' },
        { id: 'draw-rival', engine: 'draw-guess',    name: 'Draw the Rival',     zh: '你画我猜', reward: 10, min: 4, blurb: '画出她今晚最想赢的那个人。' }
      ],
      buddyLine: 'Nyx 的礁石退潮了。她说这次的鼓槌你肯定找不到。'
    },

    {
      id: 'kai', name: 'Kai', role: 'The heir', drama: 'The Dark Heir',
      art: 'assets/choose_life_2.png',
      band: 'midnight', level: 8, depth: 1180, meters: 2870, bubbles: 133,

      island: {
        name: 'Ashfall Key', zh: '落灰屿',
        line: '灯塔还亮着，但他从来不说是为谁留的。',
        terrain: 'shelf',
        palette: { accent: '#FFD66B', warm: '#7FE9D4', sand: '#4a4a63', water: '#1b2050' },
        weatherNote: '无风，海面像一块黑玻璃'
      },

      props: [
        { id: 'chess',  emoji: '♟️', label: 'Stone Table',  zh: '石棋桌',  x: 31, y: 54, game: 'co-play-chess' },
        { id: 'light',  emoji: '🗼', label: 'Old Lighthouse', zh: '旧灯塔', x: 74, y: 28, game: 'cipher' },
        { id: 'box',    emoji: '📮', label: 'Drift Mailbox', zh: '漂流信箱', x: 15, y: 66, game: 'draw-heir' },
        { id: 'whale',  emoji: '🐋', label: 'Deep Current',  zh: '深流',    x: 86, y: 70, game: null, note: '抹香鲸只在这个深度出现' }
      ],

      avatar: {
        skin: '#f3d3b6', hair: '#e8dcc4', hairHi: '#b8a684',
        suit: '#20222e', suitHi: '#e6e8ef', accent: '#FFD66B',
        hairStyle: 'swept', prop: 'coat'
      },

      creatures: ['scallop', 'coral', 'seahorse', 'dolphin', 'jellyfish', 'manta', 'crab', 'squid'],
      keepsakes: [{ glyph: '▣', title: 'Lyric card · the unsent one' }, { glyph: '≋', title: 'Voice mail · 12 seconds' }],

      games: [
        { id: 'co-play-chess', engine: 'board',      name: 'Co-play Chess', zh: '国际象棋', reward: 10, min: 8, blurb: '他只下黑棋。输赢他不在意，他在意你走哪一步。' },
        { id: 'cipher',        engine: 'relay',      name: 'Lighthouse Cipher', zh: '灯语接龙', reward: 10, min: 3, blurb: '灯塔在打信号。你补完下一段，它才继续。' },
        { id: 'draw-heir',     engine: 'draw-guess', name: 'Draw the Secret', zh: '你画我猜', reward: 10, min: 4, blurb: '画出你以为他藏着的东西。' }
      ],
      buddyLine: 'Kai 的灯塔今晚亮着。他把棋盘摆好了，黑棋那边空着。'
    }
  ];

  GI.byId = function (id) {
    for (var i = 0; i < GI.ISLANDS.length; i++) if (GI.ISLANDS[i].id === id) return GI.ISLANDS[i];
    return GI.ISLANDS[0];
  };
})();
