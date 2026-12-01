/* 物理AI行业看板 · 数据层
 * 所有页面内容都从这里读取。以后接入 Wind / iFinD 等真实数据源时，只需替换本文件。
 * 标注约定：页面卡片右下角显示“公开资料 / 部分演示 / 演示数据”。
 *   公开资料 = 来自《世界模型信息搜集》《数据看板参考》及研究笔记中有出处的内容
 *   演示数据 = 为展示版式而编写的示意数值，不可引用
 */
(function () {
  'use strict';

  /* 固定种子的随机数，保证每次打开演示数据一致 */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const D = { asOf: '2026-11-30' };

  /* ───────────── 0 总览 ───────────── */
  D.kpis = [
    { label: '物理AI指数近一月', value: '+25.73', unit: '%', note: '8841968.WI，截至 11-16', src: '证券时报', dir: 'up', spark: true },
    { label: '上半年具身智能融资', value: '934.7', unit: '亿元', note: '322 起，半年已超 2025 全年', src: '国信证券' },
    { label: '高质量数据缺口', value: '>95', unit: '%', note: '存量约 50 万小时，需求至少 1000 万小时', src: '东吴证券、华安证券' },
    { label: '上半年全球人形机器人出货', value: '2.2', unit: '万台', note: 'Counterpoint 口径', src: '36氪' },
    { label: '年内最大并购', value: '82', unit: '亿美元', note: 'AMD 收购 World Labs，全部股票支付', src: 'AMD 公告' }
  ];

  D.news = [
    { d: '2026-11-30', tag: '市场', title: '物理AI与机器人概念活跃：凡拓数创、安培龙 20% 涨停，港股卧安机器人涨超 59%', src: '证券时报、财联社', tk: ['凡拓数创', '安培龙', '卧安机器人'] },
    { d: '2026-11-25', tag: '产品', title: '蔚来发布驾驶世界模型 NWM 3.0', src: '蔚来', tk: ['蔚来'] },
    { d: '2026-11-24', tag: '产品', title: '小鹏发布 WorldGPT：一个模型通用于汽车、机器人、飞行汽车', src: '小鹏汽车', tk: ['小鹏汽车'] },
    { d: '2026-11-23', tag: '市场', title: 'A 股物理AI再度走强：凡拓数创 2 连板，多伦科技涨停，宇树科技涨 7%', src: '上海证券报', tk: ['凡拓数创', '多伦科技', '宇树科技'] },
    { d: '2026-11-22', tag: '研报', title: '东吴证券：世界模型把互动内容从“先制作后选择”变成“边体验边生成”', src: '东吴证券', tk: ['巨人网络', '恺英网络'], url: 'https://pdf.dfcfw.com/pdf/H3_AP202611231831937912_1.pdf' },
    { d: '2026-11-21', tag: '产品', title: '特斯拉 FSD V15 开始推送，Reality View 实时生成传感器画面；11-23 股价单日涨 11.46%', src: 'EET-China、Wind', tk: ['特斯拉'] },
    { d: '2026-11-18', tag: '研报', title: '多家券商密集发布“互动影游 + 世界模型”研报，从业者称两者仍是“两张皮”', src: '科创板日报', tk: [], url: 'https://www.cls.cn/detail/2537914' },
    { d: '2026-11-16', tag: '资本', title: 'AMD 完成收购 World Labs，李飞飞出任执行副总裁兼首席科学家；当日 AMD 跌 5.58%', src: 'AMD、新浪财经', tk: ['AMD'] },
    { d: '2026-11-16', tag: '市场', title: '物理AI指数近一月涨 25.73%，凡拓数创涨 107.05%', src: '证券时报', tk: ['凡拓数创', '上纬新材', '福莱新材'] },
    { d: '2026-11-15', tag: '研报', title: '国金证券发布《物理AI：分歧时坚定看好》', src: '国金证券', tk: [], url: 'https://pdf.dfcfw.com/pdf/H3_AP202611151831731713_1.pdf' },
    { d: '2026-11-03', tag: '产品', title: '百度首次披露 Apollo World，提出世界模型“2+3”判断标准', src: '36氪', tk: ['百度'] },
    { d: '2026-10-27', tag: '产品', title: 'DeepMind 发布 Genie 4：首次原生生成音频，一致性约 2 分钟；次日 A 股游戏板块走强', src: 'Google DeepMind、新浪财经', tk: ['谷歌', '电魂网络'] },
    { d: '2026-10-19', tag: '会议', title: '2026 世界物理AI大会在南京开幕（10-19 至 10-22）', src: '南京市数据局', tk: ['凡拓数创'] },
    { d: '2026-09-28', tag: '资本', title: 'AMD 宣布以约 82 亿美元全股票收购 World Labs', src: 'TechCrunch', tk: ['AMD'], url: 'https://techcrunch.com/2026/09/28/amd-will-acquire-fei-fei-lis-world-labs-for-8-2-billion/' },
    { d: '2026-08-19', tag: '资本', title: '宇树科技科创板上市：发行价 150.8 元，首日收 845 元，市值 3417.7 亿元', src: '新浪财经', tk: ['宇树科技'] },
    { d: '2026-07-08', tag: '资本', title: 'Momenta 登陆港交所主板：发行价 295.6 港元，募资约 68 亿港元，公开发售 414 倍超购', src: '新华网', tk: ['Momenta'] },
    { d: '2026-06-30', tag: '产品', title: '地平线发布 HSD V2.0：无接管里程 +56%，博弈能力 +167%', src: '地平线', tk: ['地平线'] },
    { d: '2026-06-18', tag: '产品', title: '蔚来 NWM 2.0 推送，覆盖 70 万+ 车，首次直接输出方向盘与踏板', src: '36氪', tk: ['蔚来'] },
    { d: '2026-06-01', tag: '产品', title: 'NVIDIA 发布全模态 Cosmos 3，开放权重', src: 'NVIDIA', tk: ['英伟达'] },
    { d: '2026-04-23', tag: '产品', title: '华为发布 ADS 5 与 WEWA 2.0：云端世界引擎 + 车端世界行为模型', src: '华为', tk: [] },
    { d: '2026-04-17', tag: '资本', title: '群核科技登陆港交所，首日收涨 144%，3 天涨超 400%', src: '华盛通', tk: ['群核科技'] },
    { d: '2026-04-16', tag: '产品', title: '腾讯开源 HY-World 2.0，阿里 HappyOyster 开放早期访问', src: '钛媒体', tk: ['腾讯', '阿里巴巴'], url: 'https://www.tmtpost.com/7963320.html' },
    { d: '2026-03-24', tag: '产品', title: 'OpenAI 宣布停止 Sora App 与 API，资源转向服务机器人的世界模拟研究', src: 'NPR', tk: [], url: 'https://npr.org/2026/03/25/g-s1-115055/openai-pulls-the-plug-on-sora-the-viral-ai-video-app-that-sparked-deepfake-concerns' },
    { d: '2026-02-06', tag: '产品', title: 'Waymo 发布基于 Genie 3 的 Waymo World Model', src: 'Waymo', tk: ['谷歌'] },
    { d: '2026-01-29', tag: '产品', title: 'Project Genie 向美国 AI Ultra 用户开放；次日 Unity 跌约 24%、Roblox 跌 13.2%', src: 'Google、Bloomberg', tk: ['Unity', 'Roblox'], url: 'https://www.bloomberg.com/news/articles/2026-01-30/unity-video-game-stocks-fall-as-google-s-ai-tool-genie-sparks-fears' }
  ];

  /* 催化日历：演示 */
  D.calendar = [
    { d: '12-01', y: '2026', type: '会议', title: 'LeCun 在 AI Dev NYC 介绍 AMI Labs 进展' },
    { d: '12 月中旬', y: '2026', type: '产品', title: 'Genie 4 向更多地区的订阅用户开放' },
    { d: '01-05', y: '2027', type: '会议', title: 'CES 2027：英伟达、车企与机器人厂商的物理AI新品' },
    { d: '02 月下旬', y: '2027', type: '财报', title: '英伟达 FY27 第四季度财报' },
    { d: '03 月', y: '2027', type: '会议', title: '英伟达 GTC 2027' },
    { d: '03–04 月', y: '2027', type: '财报', title: 'A 股年报披露：核对各公司物理AI相关收入' },
    { d: '04 月', y: '2027', type: '会议', title: '上海车展：车端世界模型新一轮上车' }
  ];

  /* 一周板块涨跌：演示 */
  D.weekSectors = [
    { n: '物理AI', v: 6.8 }, { n: '机器人', v: 5.1 }, { n: '智能驾驶', v: 3.4 },
    { n: '算力', v: 1.2 }, { n: '游戏', v: -0.9 }, { n: '传媒', v: -1.6 }
  ];

  D.reports = [
    { d: '2026-11-22', org: '东吴证券', title: 'AI+互动内容：降本扩容，世界模型打开生成式叙事新边界', view: '价值向游戏系统、IP、平台集中，纯制作方承压；互动娱乐可能早于机器人和智驾承接世界模型', url: 'https://pdf.dfcfw.com/pdf/H3_AP202611231831937912_1.pdf' },
    { d: '2026-11-15', org: '国金证券', title: '物理AI：分歧时坚定看好', view: '“高度看本体、弹性看数据、容量看 T 链”；北京计划采集超过 100 万小时具身数据', url: 'https://pdf.dfcfw.com/pdf/H3_AP202611151831731713_1.pdf' },
    { d: '2026-11-14', org: '东吴证券', title: '物理AI：数据规模化叠加模型突破，物理AI产业迎来拐点', view: '模型谱系从 VLA 到世界模型再到 WAM；训练数据按时长约为 Ego 70%、仿真 20%、遥操 10%', url: 'https://pdf.dfcfw.com/pdf/H3_AP202611141831721395_1.pdf' },
    { d: '2026-11-09', org: '华安证券', title: '物理AI：世界模型+具身智能，AI的下一个风口', view: '高质量真实交互数据约 50 万小时，训练通用模型至少需要 1000 万小时', url: 'https://pdf.dfcfw.com/pdf/H3_AP202611101831595555_1.pdf' },
    { d: '2026-11-03', org: '华鑫证券', title: '谷歌发布Genie 4世界模型，重视谷歌-波士顿动力产业链', view: 'Genie 4 采用生成与推理分离的混合架构；谷歌是模型大厂中在机器人领域走得最远的', url: 'https://pdf.dfcfw.com/pdf/H3_AP202611031831363627_1.pdf' },
    { d: '2026-11-01', org: '国金证券', title: '谷歌推出Genie 4世界模型，混元Hy4正式版/Flash即将发布', view: 'Genie 4 可实时生成可交互环境并同步生成声音，可用自然语言改天气、镜头和人物', url: 'https://pdf.dfcfw.com/pdf/H3_AP202611021831302924_1.pdf' },
    { d: '2026-10-31', org: '国金证券', title: '为什么这轮物理AI不一样？', view: '核心变量从硬件转向泛化能力；2026 年 11 月至 2027 年 4 月有连续催化', url: 'https://pdf.dfcfw.com/pdf/H3_AP202611011831293911_1.pdf' },
    { d: '2026-10-25', org: '国信证券', title: '物理AI行业深度报告：技术路径基本成熟', view: '“VLA+世界模型”路径基本成熟；2026 年上半年具身融资约 934.7 亿元', url: 'https://pdf.dfcfw.com/pdf/H3_AP202610251830896644_1.pdf' },
    { d: '2026-10-21', org: '国元证券', title: '世界模型行业专题研究：推演世间万千变局，重塑智能底层范式', view: '世界模型是 L3 及以上智驾的核心突破口；2030 年全球产业规模有望突破 3000 亿美元', url: 'https://pdf.dfcfw.com/pdf/H3_AP202610221830777348_1.pdf' },
    { d: '2026-10-20', org: '开源证券', title: '物理AI或成编码外最大落地场景，全球巨头重点发力', view: '物理AI ≈ 世界模型 + VLA + 仿真数字孪生 + 实体机器人；具身大脑可按 API、Token、订阅收费', url: 'https://pdf.dfcfw.com/pdf/H3_AP202610201830718511_1.pdf' },
    { d: '2026-08-27', org: '东吴证券', title: '世界模型：从“生成世界”到“控制世界”', view: '“技术拐点已至、收入拐点分行业出现、通用智能拐点尚未到来”', url: 'https://pdf.dfcfw.com/pdf/H3_AP202608271828503590_1.pdf' },
    { d: '2026-08-07', org: '东吴证券', title: 'AI系列深度24期：世界模型作为“数据工厂”', view: '数据范式从“抓取已有”转向“制造所需”', url: 'https://pdf.dfcfw.com/pdf/H3_AP202608071827751128_1.pdf' },
    { d: '2026-08-05', org: '东吴证券', title: 'AI系列深度13期：世界模型如何实现？', view: '落地顺序为数字内容最快、智驾闭环最深、机器人最早期；鲁棒性仍弱', url: 'https://pdf.dfcfw.com/pdf/H3_AP202608051827665353_1.pdf' },
    { d: '2026-06-25', org: '开源证券', title: '物理AI：数据筑基，模型搭台，拔节起势在即', view: '渲染器、模拟器、规划器三类将走向融合；合成数据或是物理AI跑通的必经之路', url: 'https://pdf.dfcfw.com/pdf/H3_AP202606251823848044_1.pdf' }
  ];

  /* ───────────── 1 技术演进 ───────────── */
  D.stages = [
    { name: '思想起源', time: '1990' },
    { name: '范式确立', time: '2018' },
    { name: '模型式强化学习', time: '2020–2023' },
    { name: '生成式爆发', time: '2024–2025' },
    { name: '产品化与资本化', time: '2026' }
  ];

  D.timeline = [
    { t: '1990', lane: '学术', stage: 0, name: 'Schmidhuber 提出“世界模型”', desc: '用 RNN 预测感官输入，控制器在模型内部做“心理实验”，再把策略放回真实世界。' },
    { t: '2018.03', lane: '学术', stage: 1, name: 'World Models 论文', desc: 'VAE 压缩视觉帧 + MDN-RNN 预测下一帧与奖励；策略完全在“梦境”中训练，再迁移到真实环境。' },
    { t: '2020.12', lane: '学术', stage: 2, name: 'MuZero', desc: '不告知游戏规则，学习“状态转移 + 奖励 + 价值”模型并配合树搜索，覆盖 Atari 57 款、围棋、国际象棋、将棋。' },
    { t: '2023.04', lane: '产品', stage: 2, name: '毫末 DriveGPT', desc: '中国自动驾驶领域较早的“世界模型”命名实践，用驾驶数据训练生成式预测。' },
    { t: '2024.02', lane: '产品', stage: 3, name: 'Sora', desc: '技术报告标题即“视频生成模型是世界模拟器”；在时空 patch 上做扩散 Transformer，生成最长 60 秒视频。' },
    { t: '2024.07', lane: '产品', stage: 3, name: '蔚来 NWM', desc: '定位“中国首个智能驾驶世界模型”，用 10 万+ 场景做自监督预测。' },
    { t: '2024.12', lane: '产品', stage: 3, name: 'Genie 2', desc: '单张图片生成可玩的 3D 世界，支持键鼠与动作输入。' },
    { t: '2025.01', lane: '产品', stage: 3, name: 'Cosmos', desc: '英伟达在 CES 2025 发布世界基础模型平台，开放权重。' },
    { t: '2025.06', lane: '学术', stage: 3, name: 'V-JEPA 2', desc: '1.2B 参数，用 62 小时无标注机器人视频预训练；零样本部署 Franka 机械臂完成抓取放置。' },
    { t: '2025.08', lane: '产品', stage: 3, name: 'Genie 3', desc: '720p / 24fps 实时交互，分钟级场景一致性；可用文本实时改变天气、加物体、换镜头。' },
    { t: '2025.09', lane: '学术', stage: 3, name: 'Dreamer 4', desc: '只用离线视频数据，在“想象”中训练，首次从零学会在《我的世界》挖钻石。' },
    { t: '2025.11', lane: '产品', stage: 3, name: 'Marble 正式商用', desc: 'World Labs 推出可编辑、可导出的 3D 世界。' },
    { t: '2026.01.29', lane: '产品', stage: 4, name: 'Project Genie 公众开放', desc: '美国 Google AI Ultra 用户可用文本生成并实时探索世界，支持角色动作与镜头控制。' },
    { t: '2026.02.06', lane: '产品', stage: 4, name: 'Waymo World Model', desc: '基于 Genie 3，从传感器日志生成摄像头 + 激光雷达视频；可调整道路布局、天气、交通流与驾驶动作。' },
    { t: '2026.02', lane: '资本', stage: 4, name: 'World Labs 融资 10 亿美元', desc: '估值约 50 亿美元；英伟达、AMD、Autodesk 等参投。' },
    { t: '2026.03', lane: '资本', stage: 4, name: 'AMI Labs 种子轮 10.3 亿美元', desc: 'LeCun 离开 Meta 后创立；投前估值 35 亿美元，欧洲史上最大种子轮之一。' },
    { t: '2026.04.16', lane: '产品', stage: 4, name: 'HY-World 2.0 / HappyOyster', desc: '腾讯开源：文 / 图 / 视频生成可编辑 3D 资产（3DGS / Mesh / 点云）；阿里提供实时交互的虚拟世界生成。' },
    { t: '2026.04.17', lane: '资本', stage: 4, name: '群核科技港股上市', desc: '以“全球空间智能第一股”登陆港交所，首日收涨 144%。' },
    { t: '2026.04.23', lane: '产品', stage: 4, name: '华为 WEWA 2.0', desc: '云端世界引擎 + 车端世界行为模型；多智能体博弈，在线强化学习“边生成、边学习、边验证”。' },
    { t: '2026.06.01', lane: '产品', stage: 4, name: 'Cosmos 3', desc: '全模态（文本 / 图像 / 视频 / 动作 / 音频）、开放、统一理解—生成—动作；配套合成数据与评测基准。' },
    { t: '2026.06.18', lane: '产品', stage: 4, name: '蔚来 NWM 2.0', desc: '覆盖 70 万+ 车；世界模型预训练 + SFT + 闭环强化学习三层；首次直接输出方向盘与踏板。' },
    { t: '2026.06.30', lane: '产品', stage: 4, name: '地平线 HSD V2.0', desc: '世界模型 + 端到端强化学习；无接管里程 +56%、博弈能力 +167%、反应 +20%。' },
    { t: '2026.07.08', lane: '资本', stage: 4, name: 'Momenta 港股上市', desc: '发行价 295.6 港元，募资约 68 亿港元，公开发售 414 倍超额认购。' },
    { t: '2026.08.19', lane: '资本', stage: 4, name: '宇树科技科创板上市', desc: '发行价 150.8 元；首日收 845 元，市值 3417.7 亿元。' },
    { t: '2026.09.28', lane: '资本', stage: 4, name: 'AMD 收购 World Labs', desc: '约 82 亿美元，全部股票支付；AMD 史上第二大并购，11 月完成交割。' },
    { t: '2026.10.27', lane: '产品', stage: 4, name: 'Genie 4', desc: '首次原生生成音频；支持复杂物理与角色互动，一致性约 2 分钟，可实时改写世界。' },
    { t: '2026.11.03', lane: '产品', stage: 4, name: '百度 Apollo World', desc: '面向 Robotaxi 的世界模型，用于极端场景生成与闭环仿真。' },
    { t: '2026.11.21', lane: '产品', stage: 4, name: '特斯拉 FSD V15', desc: '引入 Reality View：用神经网络实时生成传感器原始画面，替代部分手工渲染。' }
  ];

  /* 三条能力曲线：按参考文档口径整理，演示 */
  D.capability = {
    gens: ['Genie 2', 'Genie 3', 'Project Genie', 'Genie 4'],
    dates: ['2024.12', '2025.08', '2026.01', '2026.10'],
    res: [360, 720, 720, 1440],
    fps: [1, 24, 24, 60],
    dur: [15, 180, 60, 120]
  };

  D.routes = [
    { name: '像素生成式', target: '未来视频帧', sys: ['Sora', 'Genie 3/4', 'Cosmos 3', 'Waymo WM', '小鹏 X-World', 'Wayve GAIA-4'], note: '视觉保真与实时交互见长；物理精度、长时一致性仍是公开承认的短板' },
    { name: '隐空间 / 特征预测', target: '抽象表征', sys: ['V-JEPA 2', 'DreamerV3', 'Dreamer 4', 'DINO-WM', '银河通用 LDA-1B'], note: '不重建像素、算力需求低；可直接接规划器或策略' },
    { name: '3D 重建与可编辑', target: '3D 资产 / 场景', sys: ['World Labs Marble/Atlas', '腾讯 HY-World 2.0', 'Spark 2.0'], note: '可导出 3DGS / Mesh / 点云、可编辑；动态物理需另建' },
    { name: '动作条件世界动作模型', target: '动作序列与状态', sys: ['Cosmos 3', '吉利 WAM', 'WEWA 2.0 车端', 'DreamZero', 'LingBot-VA'], note: '直接服务驾驶与机器人策略，输出可执行动作而非仅画面' },
    { name: '物理仿真世界模型', target: '力 / 热 / 流 / 声等物理场', sys: ['索辰“营造·万象”'], note: '把力学、流体、热、声学机理注入生成，面向工业与低空经济' },
    { name: '语言 / 环境世界模型', target: '可交互环境状态', sys: ['阿里 Qwen-AgentWorld'], note: '生成“环境”而非图片，覆盖 7 类工具环境，用于智能体训练' }
  ];

  /* 模型矩阵：主观评分，演示 */
  D.modelMatrix = [
    { name: '通用与内容', pts: [
      { n: 'Genie 4', x: 9.2, y: 5.6 }, { n: 'Project Genie', x: 8.4, y: 6.6 }, { n: 'Cosmos 3', x: 6.4, y: 7.6 },
      { n: 'Sora（已下线）', x: 1.8, y: 1.4 }, { n: 'V-JEPA 2', x: 4.4, y: 2.2 }, { n: 'Dreamer 4', x: 5.8, y: 0.8 },
      { n: 'Marble', x: 3.6, y: 6.0 }, { n: 'HY-World 2.0', x: 3.2, y: 3.8 }, { n: 'HappyOyster', x: 7.4, y: 4.4 }
    ] },
    { name: '自动驾驶', pts: [
      { n: '特斯拉 FSD V15', x: 8.6, y: 9.6 }, { n: '华为 WEWA 2.0', x: 6.8, y: 9.0 }, { n: '蔚来 NWM 2.0', x: 5.2, y: 8.2 },
      { n: 'Momenta R7', x: 4.4, y: 9.4 }, { n: '地平线 HSD V2.0', x: 3.8, y: 7.4 }, { n: 'Waymo WM', x: 6.2, y: 6.0 }, { n: 'Apollo World', x: 4.6, y: 5.2 }
    ] },
    { name: '机器人、工业与智能体', pts: [
      { n: '1X World Model', x: 6.4, y: 3.4 }, { n: '索辰 营造·万象', x: 2.2, y: 4.8 }, { n: 'Qwen-AgentWorld', x: 8.8, y: 1.8 }
    ] }
  ];

  /* 产品参数：公开口径 + 演示补全 */
  D.products = [
    { n: 'Genie 2', org: 'DeepMind', t: '2024.12', dur: '10–20 秒', cons: 20, res: '360p', fps: '<1', act: '键鼠', rt: '否', open: '研究预览' },
    { n: 'Genie 3', org: 'DeepMind', t: '2025.08', dur: '数分钟', cons: 180, res: '720p', fps: '24', act: '键鼠 + 文本事件', rt: '实时', open: '研究预览' },
    { n: 'Project Genie', org: 'Google', t: '2026.01', dur: '60 秒', cons: 60, res: '720p', fps: '24', act: '角色动作 + 镜头', rt: '实时', open: 'AI Ultra 订阅' },
    { n: 'Genie 4', org: 'DeepMind', t: '2026.10', dur: '约 2 分钟', cons: 120, res: '1440p', fps: '60', act: '动作 + 语言改写 + 音频', rt: '实时', open: '研究预览' },
    { n: 'Cosmos 3', org: 'NVIDIA', t: '2026.06', dur: '30 秒', cons: 30, res: '1080p', fps: '30', act: '动作输入与输出', rt: '离线为主', open: '开放权重' },
    { n: 'HappyOyster', org: '阿里', t: '2026.04', dur: '3 分钟', cons: 180, res: '720p', fps: '24', act: '实时交互', rt: '实时', open: '早期访问' },
    { n: '1X World Model', org: '1X', t: '2026', dur: '5 秒', cons: 5, res: '464p', fps: '20–25', act: '机器人动作', rt: '约 0.4 倍', open: '内部使用' },
    { n: 'Sora', org: 'OpenAI', t: '2024.02', dur: '60 秒', cons: 60, res: '1080p', fps: '30', act: '无', rt: '否', open: '2026-04-26 起下线' },
    { n: 'Marble', org: 'World Labs', t: '2025.11', dur: '持久场景', cons: null, res: '3DGS 导出', fps: '—', act: '漫游与编辑', rt: '可实时渲染', open: '商用订阅' },
    { n: 'HY-World 2.0', org: '腾讯', t: '2026.04', dur: '持久资产', cons: null, res: '3DGS / Mesh / 点云', fps: '—', act: '编辑', rt: '—', open: '开源' },
    { n: 'V-JEPA 2', org: 'Meta', t: '2025.06', dur: '不生成像素', cons: null, res: '—', fps: '—', act: '机械臂规划', rt: '—', open: '开源' }
  ];

  /* 能力边界评分 1–5：主观评分，演示 */
  D.boundDims = ['物理正确性', '长时一致', '实时性', '动作接口', '评测基准'];
  D.bounds = [
    { n: 'Genie 4', s: [2, 3, 5, 4, 2] },
    { n: 'Cosmos 3', s: [3, 3, 3, 5, 4] },
    { n: 'V-JEPA 2', s: [3, 2, 4, 4, 3] },
    { n: 'Marble / Atlas', s: [2, 5, 4, 2, 2] },
    { n: 'HY-World 2.0', s: [2, 5, 3, 2, 2] },
    { n: '华为 WEWA 2.0', s: [4, 4, 5, 5, 4] },
    { n: '蔚来 NWM 2.0', s: [4, 3, 5, 5, 4] },
    { n: '索辰 营造·万象', s: [5, 3, 2, 2, 3] }
  ];

  D.limits = [
    { h: '实时性仍受算力约束', p: '1X 的世界模型生成 5 秒视频约需 11 秒，再加 1 秒动作提取；在 RTX 5090 上约 20–25fps，464p 画面占用 24GB 显存。' },
    { h: '物理精度不足', p: 'Ctrl-World 存在碰撞、滑动等误差；在其上做策略评估后，真实任务成功率从 38.7% 提升到 83.4%，但误差仍会传递。' },
    { h: '动态过程缺少物理约束', p: '腾讯 HY-World 2.0 的公开材料承认，物体受力、接触等动态过程仍需引入物理建模。' },
    { h: '高质量数据缺口大', p: '东吴证券研报称全球高质量物理AI数据缺口超过 95%，采集难、成本高。' },
    { h: '商业化并非单向推进', p: 'OpenAI 页面显示，Sora 产品自 2026 年 4 月 26 日起不再可用；这与 Genie 系列向公众开放形成对照。' }
  ];

  D.compare = {
    cols: ['判别式 / 规则式 AI', '大语言模型', '视频生成模型', '世界模型（交互式）'],
    rows: [
      ['预测对象', '标签、分数、固定控制律', '下一个 token', '未来像素帧', '动作条件下的未来状态（像素 / 特征 / 3D / 物理场）'],
      ['输入', '单帧图像、传感器、结构化特征', '文本序列', '文本 / 图像 / 视频片段', '当前观测 + 动作 + 语言目标'],
      ['是否含动作', '否，或固定策略', '否', '通常否，仅提示词', '是，动作是核心条件'],
      ['时间一致性', '—', '序列内，无物理状态', '片段内，长度受限', '分钟级到闭环持续'],
      ['因果性', '相关性', '语义共现', '视觉合理', '动作—结果推演'],
      ['训练信号', '人工标注', '下一词预测', '去噪 / 重建', '视频自监督、动作—观测对、仿真奖励'],
      ['典型评价', '准确率 / F1 / mAP', '基准分数 / 困惑度', 'FVD / FID / 人工偏好', '闭环任务成功率、仿真—现实迁移'],
      ['代表系统', 'ResNet、YOLO、规则控制', 'GPT、Claude、Gemini', 'Sora、Veo、Seedance', 'Genie、Cosmos、Dreamer、V-JEPA、MuZero'],
      ['部署形态', '单机 / 边缘推理', '云端 API、端侧助手', '云端生成', '云端训练 + 车端 / 机器人端推理'],
      ['典型失败模式', '分布外误判', '幻觉、事实错误', '物理失真、长时漂移', '误差累积、接触 / 碰撞建模错误']
    ]
  };

  /* ───────────── 2 企业与产业链 ───────────── */
  D.players = [
    { n: 'Google DeepMind', sys: 'Genie 4 / Project Genie', track: '通用世界模型', region: '美国', pos: '像素生成式，实时交互，面向公众订阅', list: '上市 GOOGL', y: 2010 },
    { n: 'NVIDIA', sys: 'Cosmos 3', track: '通用世界模型', region: '美国', pos: '全模态开放基座，配套合成数据与评测', list: '上市 NVDA', y: 1993 },
    { n: 'Meta', sys: 'V-JEPA 2', track: '通用世界模型', region: '美国', pos: '隐空间特征预测，服务机器人规划', list: '上市 META', y: 2004 },
    { n: 'OpenAI', sys: 'Sora（已下线）', track: '通用世界模型', region: '美国', pos: '视频生成，转向机器人世界模拟研究', list: '未上市', y: 2015 },
    { n: 'AMI Labs', sys: 'H-JEPA', track: '通用世界模型', region: '欧洲', pos: '表征式路线，先论文、再工业 AI、最终机器人', list: '未上市', y: 2025 },
    { n: 'AMD（World Labs）', sys: 'Marble / Atlas', track: '3D 内容与游戏', region: '美国', pos: '3D 重建与可编辑场景', list: '上市 AMD', y: 2024 },
    { n: '腾讯', sys: 'HY-World 2.0', track: '3D 内容与游戏', region: '中国', pos: '开源 3D 世界生成，输出可编辑资产', list: '上市 0700.HK', y: 1998 },
    { n: '阿里巴巴', sys: 'HappyOyster / Qwen-AgentWorld', track: '3D 内容与游戏', region: '中国', pos: '实时交互虚拟世界；智能体训练环境', list: '上市 9988.HK', y: 1999 },
    { n: '群核科技', sys: '空间世界模型', track: '3D 内容与游戏', region: '中国', pos: '基于酷家乐数据的空间智能', list: '上市 0068.HK', y: 2011 },
    { n: 'Waymo', sys: 'Waymo World Model', track: '自动驾驶', region: '美国', pos: '基于 Genie 3 的多传感器驾驶仿真', list: '未上市（Alphabet）', y: 2009 },
    { n: '特斯拉', sys: 'FSD V15 / Reality View', track: '自动驾驶', region: '美国', pos: '世界模拟器训练 FSD 与 Optimus', list: '上市 TSLA', y: 2003 },
    { n: '华为', sys: 'ADS 5 / WEWA 2.0', track: '自动驾驶', region: '中国', pos: '云端世界引擎 + 车端世界行为模型', list: '未上市', y: 1987 },
    { n: '蔚来', sys: 'NWM 2.0 / 3.0', track: '自动驾驶', region: '中国', pos: '世界模型预训练 + 闭环强化学习', list: '上市 9866.HK', y: 2014 },
    { n: '小鹏汽车', sys: 'X-World / WorldGPT', track: '自动驾驶', region: '中国', pos: '一个模型通用于汽车、机器人、飞行汽车', list: '上市 9868.HK', y: 2014 },
    { n: 'Momenta', sys: 'R7 强化学习世界模型', track: '自动驾驶', region: '中国', pos: '量产智驾方案，累计搭载 130 万辆', list: '上市（港股）', y: 2016 },
    { n: '地平线', sys: 'HSD V2.0', track: '自动驾驶', region: '中国', pos: '世界模型 + 端到端强化学习，端侧芯片', list: '上市 9660.HK', y: 2015 },
    { n: '吉利', sys: 'WAM 世界行为模型', track: '自动驾驶', region: '中国', pos: '动作条件世界动作模型', list: '上市 0175.HK', y: 1986 },
    { n: '百度', sys: 'Apollo World', track: '自动驾驶', region: '中国', pos: '面向 Robotaxi 的极端场景生成与闭环仿真', list: '上市 9888.HK', y: 2000 },
    { n: '1X', sys: '1X World Model', track: '具身智能', region: '欧洲', pos: '人形机器人，世界模型做策略评估', list: '未上市', y: 2014 },
    { n: '宇树科技', sys: '具身大脑', track: '具身智能', region: '中国', pos: '人形与四足机器人本体', list: '上市 688836', y: 2016 },
    { n: '智元机器人', sys: '具身基座模型', track: '具身智能', region: '中国', pos: '人形机器人本体与数据采集', list: '未上市', y: 2023 },
    { n: '银河通用', sys: 'LDA-1B', track: '具身智能', region: '中国', pos: '隐空间路线的具身大模型', list: '未上市', y: 2023 },
    { n: '极佳视界', sys: 'GigaWorld-1', track: '具身智能', region: '中国', pos: '世界模型驱动的数据与仿真', list: '未上市', y: 2023 },
    { n: '商汤', sys: 'Kairos 3.1 / 城市世界模型', track: '具身智能', region: '中国', pos: '多模态、空间智能与城市级推演', list: '上市 0020.HK', y: 2014 },
    { n: '索辰科技', sys: '营造·万象', track: '工业仿真', region: '中国', pos: '多物理场仿真注入生成', list: '上市 688507', y: 2006 },
    { n: '五一视界', sys: '51World Model / 51Sim', track: '工业仿真', region: '中国', pos: '仿真与数字孪生，按训练片段订阅', list: '上市 6651.HK', y: 2015 }
  ];

  D.vehicleStages = ['研发', '发布', '上车推送', '规模量产'];
  D.vehicles = [
    { n: '蔚来', sys: 'NWM 2.0', stage: 3, note: '覆盖 70 万+ 车', date: '2026.06.18' },
    { n: 'Momenta', sys: 'R7', stage: 3, note: '累计搭载 130 万辆', date: '2026.04.25' },
    { n: '华为', sys: 'ADS 5 / WEWA 2.0', stage: 3, note: 'ADS 5 车型搭载', date: '2026.04.23' },
    { n: '特斯拉', sys: 'FSD V15', stage: 2, note: '11-21 开始推送', date: '2026.11.21' },
    { n: '地平线', sys: 'HSD V2.0', stage: 2, note: '无接管里程 +56%', date: '2026.06.30' },
    { n: '小鹏汽车', sys: 'X-World 1.6', stage: 2, note: '用于数据合成与闭环评测', date: '2026.11.23' },
    { n: '吉利', sys: 'WAM', stage: 1, note: 'CES 2026 发布', date: '2026.01' },
    { n: '百度', sys: 'Apollo World', stage: 1, note: '面向 Robotaxi 仿真', date: '2026.11.03' },
    { n: '理想汽车', sys: '驾驶世界模型', stage: 0, note: '用于仿真与评测', date: '—' }
  ];

  D.chain = [
    { name: '算力', count: 38, desc: '训练与仿真都消耗算力', reps: ['英伟达', 'AMD', '工业富联', '浪潮信息', '寒武纪'] },
    { name: '数据', count: 21, desc: '采集、标注与合成数据', reps: ['海天瑞声', '凡拓数创', '宝通科技', '风语筑'] },
    { name: '仿真', count: 17, desc: '物理引擎与数字孪生', reps: ['索辰科技', '五一视界', '群核科技', '华如科技'] },
    { name: '传感器', count: 29, desc: '3D 视觉与激光雷达', reps: ['禾赛科技', '速腾聚创', '奥比中光', '凌云光'] },
    { name: '本体', count: 46, desc: '整机与执行硬件', reps: ['宇树科技', '优必选', '越疆', '绿的谐波', '汇川技术'] },
    { name: '应用', count: 34, desc: '智驾、机器人与内容', reps: ['特斯拉', 'Momenta', '小鹏汽车', '德赛西威', '巨人网络'] }
  ];

  /* 关联度 1–5：主观评分，演示 */
  D.stocks = [
    { n: '英伟达', c: 'NVDA', m: '美股', l: '算力', logic: 'Cosmos + Omniverse + Isaac 构成物理AI全栈', rel: 5, rev: '有' },
    { n: 'AMD', c: 'AMD', m: '美股', l: '算力', logic: '收购 World Labs，补软件和模型短板', rel: 4, rev: '未披露' },
    { n: '谷歌', c: 'GOOGL', m: '美股', l: '应用', logic: 'Genie 系列 + Gemini Robotics，Waymo 已在用', rel: 4, rev: '未披露' },
    { n: '特斯拉', c: 'TSLA', m: '美股', l: '应用', logic: '用世界模拟器训练 FSD 和 Optimus', rel: 5, rev: '有' },
    { n: '禾赛科技', c: 'HSAI', m: '美股', l: '传感器', logic: '激光雷达，英伟达 Hyperion 10 合作伙伴', rel: 4, rev: '有' },
    { n: 'Unity', c: 'U', m: '美股', l: '应用', logic: '游戏引擎，被视为受冲击方', rel: 3, rev: '未披露' },
    { n: 'Roblox', c: 'RBLX', m: '美股', l: '应用', logic: '游戏平台，被视为受冲击方', rel: 2, rev: '未披露' },
    { n: '群核科技', c: '0068', m: '港股', l: '仿真', logic: '“全球空间智能第一股”，空间世界模型', rel: 5, rev: '有' },
    { n: '五一视界', c: '6651', m: '港股', l: '仿真', logic: '仿真与数字孪生，按训练片段订阅计费', rel: 5, rev: '有' },
    { n: 'Momenta', c: '—', m: '港股', l: '应用', logic: '量产智驾，R7 强化学习世界模型', rel: 5, rev: '有' },
    { n: '地平线', c: '9660', m: '港股', l: '算力', logic: '端侧算力芯片，HSD V2.0', rel: 4, rev: '有' },
    { n: '商汤', c: '0020', m: '港股', l: '应用', logic: '多模态、空间智能、城市世界模型', rel: 3, rev: '未披露' },
    { n: '优必选', c: '9880', m: '港股', l: '本体', logic: '全尺寸人形机器人', rel: 4, rev: '有' },
    { n: '越疆', c: '2432', m: '港股', l: '本体', logic: '协作机器人本体', rel: 3, rev: '有' },
    { n: '速腾聚创', c: '2498', m: '港股', l: '传感器', logic: '激光雷达', rel: 3, rev: '有' },
    { n: '小鹏汽车', c: '9868', m: '港股', l: '应用', logic: '自研 X-World / WorldGPT', rel: 4, rev: '未披露' },
    { n: '蔚来', c: '9866', m: '港股', l: '应用', logic: '自研 NWM，覆盖 70 万+ 车', rel: 4, rev: '未披露' },
    { n: '腾讯', c: '0700', m: '港股', l: '应用', logic: '混元 HY-World 2.0 开源', rel: 2, rev: '未披露' },
    { n: '索辰科技', c: '688507', m: 'A股', l: '仿真', logic: 'CAE 多物理场仿真底座，“营造·万象”', rel: 5, rev: '有' },
    { n: '凡拓数创', c: '301313', m: 'A股', l: '数据', logic: '3D 数字孪生与物理AI数据集', rel: 4, rev: '未披露' },
    { n: '海天瑞声', c: '688787', m: 'A股', l: '数据', logic: 'AI 训练数据服务', rel: 3, rev: '未披露' },
    { n: '宝通科技', c: '300031', m: 'A股', l: '数据', logic: '与光轮智能合资做具身数据', rel: 3, rev: '未披露' },
    { n: '风语筑', c: '603466', m: 'A股', l: '数据', logic: '三维空间数据资产，数采-仿真-训练闭环', rel: 2, rev: '未披露' },
    { n: '奥比中光', c: '688322', m: 'A股', l: '传感器', logic: '3D 视觉，已接入 Isaac Sim', rel: 4, rev: '有' },
    { n: '宇树科技', c: '688836', m: 'A股', l: '本体', logic: '人形与四足机器人本体', rel: 5, rev: '有' },
    { n: '上纬新材', c: '688585', m: 'A股', l: '本体', logic: '智元系本体', rel: 3, rev: '未披露' },
    { n: '兆威机电', c: '003021', m: 'A股', l: '本体', logic: '微型传动与灵巧手', rel: 3, rev: '有' },
    { n: '绿的谐波', c: '688017', m: 'A股', l: '本体', logic: '谐波减速器', rel: 3, rev: '有' },
    { n: '汇川技术', c: '300124', m: 'A股', l: '本体', logic: '伺服与运动控制', rel: 2, rev: '有' },
    { n: '中控技术', c: '688777', m: 'A股', l: '应用', logic: '流程工业世界模型', rel: 3, rev: '未披露' },
    { n: '工业富联', c: '601138', m: 'A股', l: '算力', logic: 'AI 服务器', rel: 2, rev: '有' },
    { n: '寒武纪', c: '688256', m: 'A股', l: '算力', logic: '国产 AI 芯片', rel: 2, rev: '未披露' },
    { n: '德赛西威', c: '002920', m: 'A股', l: '应用', logic: '智驾域控制器', rel: 2, rev: '有' },
    { n: '天娱数科', c: '002354', m: 'A股', l: '应用', logic: '6 月四连板后澄清无物理AI相关收入', rel: 1, rev: '已澄清无' }
  ];

  /* ───────────── 3 事件与市场 ───────────── */
  D.events = [
    { d: '01-29', name: 'Project Genie 公众开放' },
    { d: '04-16', name: 'HY-World 2.0 开源' },
    { d: '06-01', name: 'Cosmos 3 发布' },
    { d: '07-08', name: 'Momenta 港股上市' },
    { d: '09-28', name: 'AMD 宣布收购 World Labs' },
    { d: '10-27', name: 'Genie 4 发布' },
    { d: '11-16', name: 'AMD 完成收购' },
    { d: '11-21', name: 'FSD V15 推送' }
  ];
  D.evStocks = [
    { n: 'Unity', m: '美股', pe: 0 }, { n: 'Roblox', m: '美股', pe: 0 }, { n: '英伟达', m: '美股', pe: 34 },
    { n: 'AMD', m: '美股', pe: 41 }, { n: '特斯拉', m: '美股', pe: 168 }, { n: '商汤', m: '港股', pe: 0 },
    { n: '地平线', m: '港股', pe: 0 }, { n: '禾赛', m: '港股', pe: 72 }, { n: '凡拓数创', m: 'A股', pe: 0 },
    { n: '索辰科技', m: 'A股', pe: 0 }, { n: '宇树科技', m: 'A股', pe: 386 }, { n: '电魂网络', m: 'A股', pe: 46 }
  ];
  /* 1D 超额收益（%）。null = 当时未上市。*/
  const ev1d = [
    [-24.0, -13.2, 0.8, 0.3, -0.4, 1.2, 0.5, 0.2, 3.1, 2.4, null, -2.6],
    [-1.1, -0.6, 0.4, 0.2, 0.1, 2.2, 0.6, 0.3, 4.8, 1.9, null, 1.5],
    [-0.8, -0.3, 2.1, -0.9, 0.6, 1.4, 2.8, 3.5, 9.6, 12.3, null, 0.4],
    [0.2, 0.1, 0.5, 0.3, 0.9, 1.8, 4.2, 2.6, 1.2, 0.8, null, 0.1],
    [1.6, 0.4, -1.2, -3.4, 0.2, 2.9, 0.8, 0.5, 6.2, 5.1, 2.3, 0.6],
    [-6.5, -3.8, 0.6, 0.9, 0.3, 1.9, 0.7, 1.1, 7.4, 4.6, 3.2, 10.0],
    [0.3, -0.2, -0.7, -5.6, -1.0, -0.8, -1.3, -0.6, 5.9, 3.3, 4.1, -0.9],
    [0.2, 0.1, 1.5, 0.8, 11.5, 0.9, 3.6, 4.4, 20.0, 6.8, 7.0, 0.5]
  ];
  /* 取自公开报道的当日涨跌幅，其余为演示 */
  const evReported = { '0-0': 1, '0-1': 1, '5-11': 1, '6-3': 1, '7-4': 1, '7-8': 1, '7-10': 1 };
  (function () {
    const r = rng(20261130);
    D.evCells = ev1d.map((row, e) => row.map((d1, s) => {
      if (d1 == null) return null;
      const d5 = +(d1 * (0.6 + r() * 0.9) + (r() - 0.5) * 4).toFixed(1);
      const d20 = +(d5 * (0.3 + r() * 1.3) + (r() - 0.5) * 8).toFixed(1);
      const vol = +(1 + Math.abs(d1) / 5 + r() * 0.6).toFixed(1);
      const basePe = D.evStocks[s].pe;
      const pe = basePe ? Math.round(basePe * (0.8 + e * 0.05 + r() * 0.1)) : null;
      return { d1: d1, d5: d5, d20: d20, vol: vol, pe: pe, reported: !!evReported[e + '-' + s] };
    }));
  })();

  D.rankings = {
    'A股': { demo: 'part', note: '前 5 名取自证券时报 11-16 报道，其余为演示', items: [
      { n: '凡拓数创', v: 107.05 }, { n: '上纬新材', v: 97.86 }, { n: '福莱新材', v: 95.45 }, { n: '襄阳轴承', v: 88.45 },
      { n: '宇树科技', v: 65.76 }, { n: '索辰科技', v: 41.2 }, { n: '多伦科技', v: 33.9 }, { n: '天娱数科', v: -12.4 }
    ] },
    '港股': { demo: true, items: [
      { n: '卧安机器人', v: 86.4 }, { n: '华研科技', v: 52.7 }, { n: '欢创科技', v: 44.1 }, { n: '越疆', v: 21.5 },
      { n: '禾赛', v: 14.2 }, { n: '优必选', v: 9.8 }, { n: '地平线', v: -6.3 }, { n: '商汤', v: -8.9 }
    ] },
    '美股': { demo: true, items: [
      { n: '特斯拉', v: 12.4 }, { n: '小马智行', v: 8.7 }, { n: '英伟达', v: 6.1 }, { n: '谷歌', v: 4.3 },
      { n: 'Roblox', v: 1.2 }, { n: 'Take-Two', v: -2.1 }, { n: 'AMD', v: -7.8 }, { n: 'Unity', v: -9.5 }
    ] }
  };

  /* 周度日期：2026-01-02 至 2026-11-27 */
  D.weeks = (function () {
    const out = []; const d = new Date(Date.UTC(2026, 0, 2));
    for (let i = 0; i < 48; i++) {
      const m = String(d.getUTCMonth() + 1).padStart(2, '0'), day = String(d.getUTCDate()).padStart(2, '0');
      out.push(m + '-' + day); d.setUTCDate(d.getUTCDate() + 7);
    }
    return out;
  })();

  /* 板块指数（2026-01-02 = 100）：演示 */
  (function () {
    const spec = {
      '物理AI': { seed: 11, drift: 0.55, vol: 1.6, shocks: { '06-05': 9, '06-12': 6, '06-19': -7, '10-23': 7, '10-30': 5, '11-06': 6, '11-13': 5.5, '11-27': 4 } },
      '游戏': { seed: 23, drift: 0.1, vol: 1.4, shocks: { '01-30': -9, '02-06': 2.5, '10-30': 8, '11-20': 3 } },
      '机器人': { seed: 37, drift: 0.45, vol: 1.5, shocks: { '01-09': 4, '06-05': 5, '08-21': 6, '10-23': 5, '11-06': 4, '11-27': 5 } },
      '算力': { seed: 53, drift: 0.4, vol: 1.3, shocks: { '01-30': -3, '06-05': 4, '10-02': -2.5, '11-20': 3 } }
    };
    D.indices = {};
    Object.keys(spec).forEach(function (k) {
      const s = spec[k], r = rng(s.seed); let v = 100; const arr = [];
      D.weeks.forEach(function (w, i) {
        if (i > 0) v = v * (1 + (s.drift + (r() - 0.5) * 2 * s.vol + (s.shocks[w] || 0)) / 100);
        arr.push(+v.toFixed(1));
      });
      D.indices[k] = arr;
    });
    D.indexEvents = [
      { w: '01-30', name: 'Project Genie' }, { w: '06-05', name: 'Cosmos 3' }, { w: '10-02', name: 'AMD 收购 World Labs' },
      { w: '10-30', name: 'Genie 4' }, { w: '11-27', name: 'FSD V15' }
    ];
  })();

  /* 事件热度四项：演示 */
  (function () {
    const spikes = { '01-30': 1.0, '04-17': 0.5, '06-05': 0.8, '07-10': 0.35, '10-02': 0.7, '10-23': 0.6, '10-30': 0.95, '11-06': 0.8, '11-20': 0.9, '11-27': 1.0 };
    const spec = [
      { k: '报道量', unit: '篇/周', base: 120, amp: 900, seed: 71, decay: 0.45 },
      { k: '搜索指数', unit: '', base: 800, amp: 5200, seed: 73, decay: 0.35 },
      { k: '研报提及数', unit: '篇/周', base: 6, amp: 38, seed: 79, decay: 0.7 },
      { k: '社媒讨论量', unit: '万条/周', base: 3, amp: 46, seed: 83, decay: 0.3 }
    ];
    D.heat = spec.map(function (s) {
      const r = rng(s.seed); let carry = 0; const arr = [];
      D.weeks.forEach(function (w, i) {
        carry = carry * s.decay + (spikes[w] || 0);
        const trend = 1 + i / 47 * 1.2;
        arr.push(Math.round(s.base * trend * (0.8 + r() * 0.4) + s.amp * carry * (0.85 + r() * 0.3)));
      });
      return { k: s.k, unit: s.unit, data: arr };
    });
  })();

  /* 热度与估值分位：演示 */
  D.heatVal = [
    { name: 'A股', pts: [
      { n: '凡拓数创', x: 96, y: 97 }, { n: '上纬新材', x: 83, y: 99 }, { n: '宇树科技', x: 91, y: 84 }, { n: '索辰科技', x: 88, y: 91 },
      { n: '奥比中光', x: 70, y: 74 }, { n: '海天瑞声', x: 61, y: 68 }, { n: '汇川技术', x: 42, y: 47 }, { n: '中控技术', x: 33, y: 36 }
    ] },
    { name: '港股', pts: [
      { n: '群核科技', x: 77, y: 90 }, { n: '优必选', x: 80, y: 63 }, { n: 'Momenta', x: 73, y: 56 }, { n: '五一视界', x: 57, y: 62 },
      { n: '地平线', x: 72, y: 22 }, { n: '商汤', x: 66, y: 13 }, { n: '小鹏汽车', x: 62, y: 29 }, { n: '禾赛', x: 53, y: 42 }
    ] },
    { name: '美股', pts: [
      { n: '英伟达', x: 92, y: 52 }, { n: '特斯拉', x: 86, y: 77 }, { n: '谷歌', x: 68, y: 45 }, { n: 'AMD', x: 60, y: 37 }, { n: 'Unity', x: 46, y: 18 }
    ] }
  ];

  /* ───────────── 4 基本面与资本化 ───────────── */
  /* 全球具身智能机器人市场（亿美元）：2024、2030 为开源证券口径，中间年份按 CAGR 插值 */
  D.embodied = { years: ['2024', '2025E', '2026E', '2027E', '2028E', '2029E', '2030E'], v: [117.1, 167.7, 240.2, 344.0, 492.7, 705.6, 1010.7] };

  /* 中国 AIEV 销量与渗透率：据亿欧智库 / 开源证券图表估读 */
  D.aiev = {
    years: ['2024', '2025E', '2026E', '2027E', '2028E', '2029E', '2030E'],
    total: [2750, 2810, 2860, 2920, 2980, 3040, 3100],
    aiev: [230, 430, 560, 700, 940, 1180, 1310],
    pen: [8, 15, 20, 24, 32, 39, 42]
  };

  /* 订单与交付：演示 */
  D.orders = [
    { n: '宇树科技', order: 18400, done: 12900 },
    { n: '特斯拉 Optimus', order: 10000, done: 3200 },
    { n: '智元机器人', order: 9500, done: 5600 },
    { n: '优必选', order: 6200, done: 2850 },
    { n: '银河通用', order: 3000, done: 1150 },
    { n: 'Figure', order: 2500, done: 800 }
  ];

  /* 2026 上半年财务：带 real 的字段取自公开披露，其余演示。金额单位亿元 */
  D.fin = [
    { n: '汇川技术', rev: 232.5, yoy: 27, gm: 29.8, np: 31.6, rd: 21.4, rdr: 9.2, tr: [148, 172, 183, 201, 219, 232.5] },
    { n: '商汤', rev: 29.11, yoy: 23, gm: 41.2, np: 1.6, rd: 18.2, rdr: 62.5, tr: [14.3, 19.8, 17.4, 20.3, 23.7, 29.11], real: ['rev'] },
    { n: '宇树科技', rev: 28.6, yoy: 142, gm: 46.3, np: 4.9, rd: 3.4, rdr: 11.9, tr: [3.1, 5.6, 8.2, 11.8, 19.4, 28.6] },
    { n: '地平线', rev: 21.4, yoy: 48, gm: 66.8, np: -24.5, rd: 19.6, rdr: 91.6, tr: [3.7, 9.4, 9.3, 14.5, 15.7, 21.4] },
    { n: '禾赛科技', rev: 17.9, yoy: 52, gm: 42.6, np: 1.3, rd: 4.6, rdr: 25.7, tr: [5.2, 8.1, 8.2, 11.8, 12.6, 17.9] },
    { n: 'Momenta', rev: 16.8, yoy: 87, gm: 38.4, np: -6.2, rd: 9.1, rdr: 54.2, tr: [2.2, 4.1, 5.6, 9.0, 12.4, 16.8] },
    { n: '优必选', rev: 12.7, yoy: 104, gm: 33.5, np: -3.1, rd: 2.9, rdr: 22.8, tr: [2.6, 4.9, 4.9, 6.2, 8.1, 12.7], real: ['rev'] },
    { n: '奥比中光', rev: 6.3, yoy: 96, gm: 44.1, np: 0.72, rd: 1.3, rdr: 20.6, tr: [1.6, 2.0, 2.3, 3.2, 4.4, 6.3] },
    { n: '群核科技', rev: 4.6, yoy: 21, gm: 81.5, np: 0.38, rd: 1.7, rdr: 37.0, tr: [3.1, 3.5, 3.7, 3.8, 4.2, 4.6] },
    { n: '凡拓数创', rev: 2.9, yoy: 18, gm: 31.7, np: -0.21, rd: 0.34, rdr: 11.7, tr: [2.8, 3.9, 2.4, 3.6, 2.5, 2.9] },
    { n: '五一视界', rev: 1.9, yoy: 34, gm: 52.2, np: -0.84, rd: 0.92, rdr: 48.4, tr: [0.9, 1.5, 1.1, 1.8, 1.4, 1.9] },
    { n: '索辰科技', rev: 0.73, yoy: 41, gm: 68.9, np: -0.62, rd: 0.85, rdr: 116.59, tr: [0.31, 2.9, 0.42, 3.4, 0.52, 0.73], real: ['rev', 'rdr'] }
  ];

  /* 人形机器人出货（2026 上半年）：演示，合计约 2.2 万台 */
  D.ship = [
    { n: '宇树科技', units: 9800, rev: 9.6, asp: 9.8, ovs: 38 },
    { n: '智元机器人', units: 5100, rev: 7.9, asp: 15.5, ovs: 12 },
    { n: '特斯拉 Optimus', units: 3200, rev: null, asp: null, ovs: null },
    { n: '优必选', units: 2100, rev: 9.4, asp: 44.8, ovs: 21 },
    { n: '银河通用', units: 1150, rev: 3.2, asp: 27.8, ovs: 6 },
    { n: '乐聚机器人', units: 900, rev: 1.9, asp: 21.1, ovs: 4 }
  ];

  /* 融资、并购、IPO（亿美元）。demo: 金额为演示 */
  D.deals = [
    { d: '2026-02-20', n: 'World Labs', type: '融资', amt: 10, note: '估值约 50 亿美元' },
    { d: '2026-03-10', n: 'AMI Labs', type: '融资', amt: 10.3, note: '种子轮，投前估值 35 亿美元' },
    { d: '2026-03-25', n: '极佳视界', type: '融资', amt: 2.1, note: '约 15 亿元人民币' },
    { d: '2026-04-20', n: '大晓机器人', type: '融资', amt: 3, note: '数亿美元，金额为演示', demo: true },
    { d: '2026-04-17', n: '群核科技', type: 'IPO', amt: 2.6, note: '港交所，募资额为演示', demo: true },
    { d: '2026-07-08', n: 'Momenta', type: 'IPO', amt: 8.7, note: '港交所，募资约 68 亿港元' },
    { d: '2026-08-19', n: '宇树科技', type: 'IPO', amt: 5.9, note: '科创板，募资额为演示', demo: true },
    { d: '2026-09-28', n: 'AMD 收购 World Labs', type: '并购', amt: 82, note: '全部股票支付，11 月交割' }
  ];

  D.ipos = [
    { n: '群核科技', ex: '港交所', d: '2026-04-17', price: '7.6 港元', raise: '约 20 亿港元', day1: 144, cap: '约 420 亿港元', demo: ['price', 'raise', 'cap'] },
    { n: 'Momenta', ex: '港交所', d: '2026-07-08', price: '295.6 港元', raise: '约 68 亿港元', day1: 1.83, cap: '超 700 亿港元', note: '首日涨幅为开盘价口径' },
    { n: '宇树科技', ex: '科创板', d: '2026-08-19', price: '150.8 元', raise: '约 42 亿元', day1: 460.3, cap: '3417.7 亿元', demo: ['raise'] }
  ];

  /* 数据缺口 */
  D.dataset = { years: ['2024', '2025E', '2026E', '2027E', '2028E', '2029E', '2030E', '2031E'], v: [7.37, 10.19, 14.08, 19.46, 26.90, 37.17, 51.37, 70.14] };
  D.dataGap = { have: 50, need: 1000 };
  D.dataMix = [{ n: 'Ego 第一视角', v: 70 }, { n: '仿真合成', v: 20 }, { n: '遥操作', v: 10 }];
  D.dataCost = [{ n: '遥操作', v: '800–1500 元/小时' }, { n: 'Ego 第一视角', v: '60–120 元/小时' }, { n: '仿真合成', v: '5–15 元/小时' }];

  /* 概念纯度 × 收入兑现：主观评分，演示 */
  D.purity = [
    { name: '其他标的', pts: [
      { n: '宇树科技', x: 95, y: 88 }, { n: 'Momenta', x: 91, y: 77 }, { n: '优必选', x: 88, y: 61 }, { n: '五一视界', x: 82, y: 50 },
      { n: '禾赛', x: 76, y: 82 }, { n: '地平线', x: 71, y: 66 }, { n: '群核科技', x: 68, y: 44 }, { n: '索辰科技', x: 60, y: 29 },
      { n: '奥比中光', x: 54, y: 58 }, { n: '海天瑞声', x: 41, y: 25 }, { n: '凡拓数创', x: 37, y: 13 }, { n: '上纬新材', x: 29, y: 7 },
      { n: '汇川技术', x: 22, y: 71 }, { n: '中控技术', x: 17, y: 40 }, { n: '风语筑', x: 20, y: 17 }
    ] },
    { name: '发过澄清公告', pts: [{ n: '天娱数科', x: 6, y: 3 }] }
  ];

  window.DASH = D;
})();
