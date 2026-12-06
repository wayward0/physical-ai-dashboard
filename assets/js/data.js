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
    { label: '上半年具身智能融资', value: '934.7', unit: '亿元', note: '322 起，半年已超 2025 全年', src: '国信证券' },
    { label: '高质量数据缺口', value: '>95', unit: '%', note: '存量约 50 万小时，需求至少 1000 万小时', src: '东吴证券、华安证券' },
    { label: '上半年全球人形机器人出货', value: '2.2', unit: '万台', note: 'Counterpoint 口径', src: '36氪' },
    { label: '年内最大并购', value: '82', unit: '亿美元', note: 'AMD 收购 World Labs，全部股票支付', src: 'AMD 公告' }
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

  /* 三条能力曲线：《数据看板参考》1.2 与《世界模型信息搜集》表 2；Genie 2 帧率“不足 1fps”按 1 画，Genie 3 时长“数分钟”按 180 秒画 */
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

  /* 产品参数：来自公司发布材料与资料文档；未披露的字段不写（页面显示“未披露”），cons 为 null 表示不适用 */
  D.products = [
    { n: 'Genie 2', org: 'DeepMind', t: '2024.12', dur: '10–20 秒', cons: 20, res: '360p', fps: '<1', act: '键鼠', rt: '否', open: '研究预览' },
    { n: 'Genie 3', org: 'DeepMind', t: '2025.08', dur: '数分钟', cons: 180, res: '720p', fps: '24', act: '键鼠 + 文本事件', rt: '实时', open: '研究预览' },
    { n: 'Project Genie', org: 'Google', t: '2026.01', dur: '60 秒', cons: 60, res: '720p', fps: '24', act: '角色动作 + 镜头', rt: '实时', open: 'AI Ultra 订阅' },
    { n: 'Genie 4', org: 'DeepMind', t: '2026.10', dur: '约 2 分钟', cons: 120, res: '1440p', fps: '60', act: '动作 + 语言改写 + 音频', rt: '实时', open: '研究预览' },
    { n: 'Cosmos 3', org: 'NVIDIA', t: '2026.06', dur: '未披露', res: '未披露', fps: '未披露', act: '动作输入与输出', rt: '未披露', open: '开放权重' },
    { n: 'HappyOyster', org: '阿里', t: '2026.04', dur: '未披露', res: '未披露', fps: '未披露', act: '实时交互', rt: '实时', open: '早期访问' },
    { n: '1X World Model', org: '1X', t: '2026', dur: '5 秒', cons: 5, res: '464p', fps: '20–25', act: '机器人动作', rt: '约 0.4 倍', open: '内部使用' },
    { n: 'Sora', org: 'OpenAI', t: '2024.02', dur: '60 秒', cons: 60, res: '1080p', fps: '未披露', act: '无', rt: '否', open: '2026-04-26 起下线' },
    { n: 'Marble', org: 'World Labs', t: '2025.11', dur: '持久场景', cons: null, res: '3DGS 导出', fps: '—', act: '漫游与编辑', rt: '未披露', open: '商用订阅' },
    { n: 'HY-World 2.0', org: '腾讯', t: '2026.04', dur: '持久资产', cons: null, res: '3DGS / Mesh / 点云', fps: '—', act: '编辑', rt: '—', open: '开源' },
    { n: 'V-JEPA 2', org: 'Meta', t: '2025.06', dur: '不生成像素', cons: null, res: '—', fps: '—', act: '机械臂规划', rt: '—', open: '开源' }
  ];

  D.limits = [
    { h: '实时性仍受算力约束', p: '1X 的世界模型生成 5 秒视频约需 11 秒，再加 1 秒动作提取；在 RTX 5090 上约 20–25fps，464p 画面占用 24GB 显存。' },
    { h: '物理精度不足', p: 'Ctrl-World 存在碰撞、滑动等误差；在其上做策略评估后，真实任务成功率从 38.7% 提升到 83.4%，但误差仍会传递。' },
    { h: '动态过程缺少物理约束', p: '腾讯 HY-World 2.0 的公开材料承认，物体受力、接触等动态过程仍需引入物理建模。' },
    { h: '高质量数据缺口大', p: '东吴证券研报称全球高质量物理AI数据缺口超过 95%，采集难、成本高。' },
    { h: '商业化并非单向推进', p: 'OpenAI 页面显示，Sora 产品自 2026 年 4 月 26 日起不再可用；这与 Genie 系列向公众开放形成对照。' }
  ];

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
    { name: '算力', desc: '训练与仿真都消耗算力', reps: ['英伟达', 'AMD', '工业富联', '浪潮信息', '寒武纪'] },
    { name: '数据', desc: '采集、标注与合成数据', reps: ['海天瑞声', '凡拓数创', '宝通科技', '风语筑'] },
    { name: '仿真', desc: '物理引擎与数字孪生', reps: ['索辰科技', '五一视界', '群核科技', '华如科技'] },
    { name: '传感器', desc: '3D 视觉与激光雷达', reps: ['禾赛科技', '速腾聚创', '奥比中光', '凌云光'] },
    { name: '本体', desc: '整机与执行硬件', reps: ['宇树科技', '优必选', '越疆', '绿的谐波', '汇川技术'] },
    { name: '应用', desc: '智驾、机器人与内容', reps: ['特斯拉', 'Momenta', '小鹏汽车', '德赛西威', '巨人网络'] }
  ];

  /* ───────────── 4 基本面与资本化 ───────────── */
  /* 融资与并购，金额为原币种（亿）。IPO 的发行与募资数据由 live.js 从 iFinD 提供；Momenta 不在标的池，用新华网报道 */
  D.deals = [
    { d: '2026-02-20', n: 'World Labs', type: '融资', amt: 10, cur: 'USD', note: '估值约 50 亿美元' },
    { d: '2026-03-10', n: 'AMI Labs', type: '融资', amt: 10.3, cur: 'USD', note: '种子轮，投前估值 35 亿美元' },
    { d: '2026-03-25', n: '极佳视界', type: '融资', amt: 15, cur: 'CNY', note: '约 15 亿元' },
    { d: '2026-09-28', n: 'AMD 收购 World Labs', type: '并购', amt: 82, cur: 'USD', note: '全部股票支付，11 月交割' }
  ];
  D.momenta = { n: 'Momenta', ex: '港交所', d: '2026-07-08', price: 295.6, cur: '港元', raise: 68, day1: 1.83, note: '首日涨幅为开盘价口径；数据来自新华网、21 世纪经济报道' };

  /* 数据缺口 */
  D.dataset = { years: ['2024', '2025E', '2026E', '2027E', '2028E', '2029E', '2030E', '2031E'], v: [7.37, 10.19, 14.08, 19.46, 26.90, 37.17, 51.37, 70.14] };
  D.dataGap = { have: 50, need: 1000 };
  D.dataMix = [{ n: 'Ego 第一视角', v: 70 }, { n: '仿真合成', v: 20 }, { n: '遥操作', v: 10 }];
  /* ───────────── 技术演进：当前模型版图 ─────────────
   * 只收 2025-12 之后发布或更新的模型。route 标 * 的不在《世界模型信息搜集》表 3 中，为初步归类，待核对。 */
  D.landscape = [
    { n: 'Genie 4', org: 'Google DeepMind', region: '国外', route: '像素生成式', form: '可交互世界生成', t: '2026.10', open: '研究预览', src: 'Google DeepMind' },
    { n: 'Project Genie', org: 'Google', region: '国外', route: '像素生成式', form: '可交互世界生成', t: '2026.01', open: 'AI Ultra 订阅', src: 'Google' },
    { n: 'Cosmos 3', org: 'NVIDIA', region: '国外', route: '动作条件世界动作模型', form: '仿真与数据工厂', t: '2026.06', open: '开放权重', src: 'NVIDIA' },
    { n: 'Waymo World Model', org: 'Waymo', region: '国外', route: '像素生成式', form: '仿真与数据工厂', t: '2026.02', open: '内部使用', src: 'Waymo' },
    { n: 'FSD V15 / Reality View', org: '特斯拉', region: '国外', route: '像素生成式*', form: '车端世界模型', t: '2026.11', open: '量产推送', src: 'EET-China' },
    { n: 'Atlas', org: 'World Labs（AMD）', region: '国外', route: '3D 重建与可编辑', form: '3D 资产与场景', t: '2026.09', open: '商用', src: '研究笔记' },
    { n: 'GWM Worlds 2', org: 'Runway', region: '国外', route: '像素生成式*', form: '可交互世界生成', t: '2026.09', open: '研究预览', src: '研究笔记' },
    { n: 'H-JEPA', org: 'AMI Labs', region: '国外', route: '隐空间 / 特征预测*', form: '研究模型', t: '2026.10', open: '开源（单一来源）', src: '国元证券研报' },
    { n: '1X World Model', org: '1X', region: '国外', route: '像素生成式*', form: '具身大脑', t: '2026', open: '内部使用', src: '36氪' },
    { n: 'HY-World 2.0', org: '腾讯', region: '国内', route: '3D 重建与可编辑', form: '3D 资产与场景', t: '2026.04', open: '开源', src: '央广网' },
    { n: 'HappyOyster', org: '阿里巴巴', region: '国内', route: '像素生成式*', form: '可交互世界生成', t: '2026.09', open: '早期访问', src: 'Alibaba Cloud' },
    { n: 'Qwen-AgentWorld', org: '阿里巴巴', region: '国内', route: '语言 / 环境世界模型', form: '智能体环境', t: '2026', open: '公开数据与基准', src: '36氪' },
    { n: 'WEWA 2.0', org: '华为', region: '国内', route: '动作条件世界动作模型', form: '车端世界模型', t: '2026.04', open: '量产装车', src: '华为' },
    { n: 'NWM 3.0', org: '蔚来', region: '国内', route: '动作条件世界动作模型*', form: '车端世界模型', t: '2026.11', open: '量产推送', src: '蔚来' },
    { n: 'X-World 1.6 / WorldGPT', org: '小鹏汽车', region: '国内', route: '像素生成式', form: '车端世界模型', t: '2026.11', open: '技术发布', src: '小鹏汽车' },
    { n: 'HSD V2.0', org: '地平线', region: '国内', route: '动作条件世界动作模型*', form: '车端世界模型', t: '2026.06', open: '量产方案', src: '地平线' },
    { n: 'R7', org: 'Momenta', region: '国内', route: '动作条件世界动作模型*', form: '车端世界模型', t: '2026.04', open: '量产首发', src: 'Momenta' },
    { n: 'WAM', org: '吉利', region: '国内', route: '动作条件世界动作模型', form: '车端世界模型', t: '2026.01', open: '技术发布', src: '中国新闻网' },
    { n: 'Apollo World', org: '百度', region: '国内', route: '像素生成式*', form: '仿真与数据工厂', t: '2026.11', open: '首次披露', src: '36氪' },
    { n: '营造·万象', org: '索辰科技', region: '国内', route: '物理仿真世界模型', form: '仿真与数据工厂', t: '2026', open: '商用', src: '索辰科技半年报' },
    { n: 'GigaWorld-1', org: '极佳视界', region: '国内', route: '像素生成式*', form: '仿真与数据工厂', t: '2026.03', open: '未披露', src: '研究笔记' },
    { n: '51World Model', org: '五一视界', region: '国内', route: '物理仿真世界模型*', form: '仿真与数据工厂', t: '2026.03', open: '按训练片段订阅', src: '研究笔记' },
    { n: 'LDA-1B', org: '银河通用', region: '国内', route: '隐空间 / 特征预测', form: '具身大脑', t: '2026', open: '未披露', src: '36氪' }
  ];

  /* 模型评判标准：《看板修改方案》3.5 */
  D.rubric = [
    ['物理正确性', '在第三方物理基准上处于第一梯队，并有闭环任务验证', '官方承认存在碰撞、接触等误差，常见场景可用', '公开样例中频繁出现违反物理的现象'],
    ['长时一致', '场景持久，或一致性达到 10 分钟以上', '1–3 分钟', '不足 30 秒'],
    ['实时性', '720p、24fps 以上的实时交互已公开可用', '可交互但低于实时，或依赖高端显卡', '只能离线生成'],
    ['动作接口', '输出可执行动作，已用于车端或机器人闭环控制', '接受动作或键鼠输入', '只接受文本提示'],
    ['评测基准', '有公开的第三方基准成绩和配套评测集', '只有自报指标', '没有量化指标']
  ];

  /* 市场规模预测对比：只列原报告给出的数字，不做插值。level 为《看板修改方案》3.7 的来源级别 */
  D.forecasts = [
    { scope: '中国 AIEV 销量', v: '2024 年 230 万台 → 2030 年 1310 万台，CAGR 约 32.61%', src: '亿欧智库', via: '开源证券转引', level: '二级，待核对原报告' },
    { scope: '全球 AI 世界模型市场', v: '2025 年约 18 亿美元 → 2035 年约 527 亿美元', src: '慧博智能投研', via: '新浪财经 2026-11-23', level: '待定级' },
    { scope: '全球世界模型产业', v: '2030 年突破 3000 亿美元', src: '工信头条', via: '国元证券转引', level: '待追溯' },
    { scope: '中国物理AI仿真及数据平台', v: '2030 年 1806 亿元', src: '弗若斯特沙利文', via: '华安证券转引', level: '二级，待核对原报告' },
    { scope: '全球具身智能数据集', v: '2024 年 7.37 亿美元 → 2031 年 70.14 亿美元', src: '亿欧智库', via: '华安证券转引', level: '二级，待核对原报告' },
    { scope: '全球具身智能机器人', v: '2024 年 117.1 亿美元 → 2030 年 1010.7 亿美元', src: '未注明', via: '开源证券', level: '待追溯' },
    { scope: '全球物理AI', v: '2030 年 4300 亿欧元', src: '思略特', via: '开源证券转引', level: '二级，待核对原报告' },
    { scope: '物理AI总体机会', v: '6 万亿美元', src: 'Coatue', via: '华安证券转引', level: '机构观点' }
  ];

  /* 事件热度四个指标的口径与接入状态：《看板修改方案》3.3 */
  D.heatDefs = [
    { k: '报道量', def: '固定媒体清单内，标题或正文命中关键词的新闻条数，按周统计；转载按标题相似度去重', src: '财联社电报、东方财富资讯、36氪；海外为公司官方博客', status: '已接入，从 2026-12-01 起积累' },
    { k: '搜索指数', def: '关键词的百度指数周均值；海外用 Google Trends', src: '百度指数、Google Trends', status: '待接入，没有免费接口' },
    { k: '研报提及数', def: '标题或摘要命中关键词的研报篇数，按周统计', src: '东方财富研报库或 iFinD 研报库', status: '待接入' },
    { k: '社媒讨论量', def: '标的池个股的股吧人气和雪球关注；海外用 Hacker News 帖子数', src: '东方财富股吧人气榜、雪球、Hacker News', status: '海外已接入（下图）；国内只有当日快照' }
  ];
  D.keywords = '世界模型、物理AI、具身智能、人形机器人；world model、physical AI、embodied AI、humanoid';

  /* 估值口径：《看板修改方案》3.4 */
  D.valDefs = [
    { c: 'A 股，盈利且覆盖机构不少于 3 家', m: '2026E 预测市盈率 = 当前市值 ÷ 一致预期 2026 年净利润', src: 'iFinD 一致预期' },
    { c: '亏损、覆盖机构少于 3 家，或港股、美股', m: '市销率 TTM', src: 'iFinD' }
  ];

  /* 4.3 分形态硬指标：每个数字附出处；只收打开核对过的来源。mode：max 画“截至当时最好”，min 画“截至当时最低”，bar 画柱状 */
  D.formMetrics = [
    { id: 'fm-hum-price', form: '人形本体', title: '本体人民币起售价', unit: '万元', mode: 'min',
      pts: [
        { n: '宇树 G1', d: '2024-05', v: 9.9, src: '路透', url: 'https://www.aol.com/chinas-unitree-prices-humanoid-robot-094805849.html' },
        { n: '优必选 天工行者', d: '2025-03', v: 29.9, src: '南方都市报', url: 'https://m.mp.oeeee.com/a/BAAFRD0000202503131059251.html' },
        { n: '宇树 R1', d: '2025-07', v: 3.99, src: '路透', url: 'https://www.aol.com/chinas-unitree-prices-humanoid-robot-094805849.html' },
        { n: '智元 灵犀X2 青春版', d: '2025-08', v: 9.8, src: '中新经纬', url: 'https://www.jwview.com/jingwei/html/m/08-18/628688.shtml' },
        { n: '宇树 R1 降价', d: '2026-06', v: 2.99, src: '新浪财经', url: 'https://finance.sina.cn/stock/jdts/2026-06-24/detail-iniepkru2973446.d.html' },
        { n: '优必选 U1 Lite', d: '2026-06', v: 11.98, src: '21世纪经济报道', url: 'https://wap.stockstar.com/detail/IG2026070100016465' }
      ],
      note: '只画人民币标价。海外：1X NEO 预订价 2 万美元（Fortune）；特斯拉 Optimus 只有目标价。销量：宇树 2025 年卖出 5215 台（招股书）；全球 2025 年出货 Omdia 统计约 1.3 万台、IDC 约 1.8 万台。' },
    { id: 'fm-hum-ship', form: '人形本体', title: '宇树人形机器人年销量', unit: '台', mode: 'bar',
      pts: [
        { n: '2023', d: '2023', v: 5, src: '钛媒体（招股书解读）', url: 'https://www.tmtpost.com/8108156.html' },
        { n: '2024', d: '2024', v: 412, src: '钛媒体（招股书解读）', url: 'https://www.tmtpost.com/8108156.html' },
        { n: '2025', d: '2025', v: 5215, src: '钛媒体（招股书解读）', url: 'https://www.tmtpost.com/8108156.html' }
      ],
      note: '全行业 2025 年出货量各家口径不一：Omdia 约 1.3 万台（证券时报），IDC 约 1.8 万台（经济观察网）；TrendForce 预计 2026 年超过 5 万台。优必选 2025 年全尺寸人形销量 1079 台（年报）；智元累计下线 2026 年 3 月达 1 万台（官网）。' },
    { id: 'fm-vla', form: '机器人基础模型（VLA）', title: 'VLA 的 LIBERO 平均成功率', unit: '%', mode: 'max',
      pts: [
        { n: 'OpenVLA', d: '2024-06', v: 76.5, src: 'OpenVLA-OFT 论文', url: 'https://arxiv.org/html/2502.19645' },
        { n: 'π0', d: '2024-10', v: 94.2, src: 'OpenVLA-OFT 论文（第三方复测）', url: 'https://arxiv.org/html/2502.19645' },
        { n: 'π0-FAST', d: '2025-01', v: 85.5, src: 'OpenVLA-OFT 论文（第三方复测）', url: 'https://arxiv.org/html/2502.19645' },
        { n: 'OpenVLA-OFT', d: '2025-02', v: 97.1, src: 'OpenVLA-OFT 论文', url: 'https://arxiv.org/html/2502.19645' },
        { n: 'GR00T N1', d: '2025-03', v: 93.9, src: 'X-VLA 论文（第三方复测）', url: 'https://arxiv.org/html/2510.10274v1' },
        { n: 'π0.5', d: '2025-04', v: 96.85, src: 'openpi GitHub', url: 'https://github.com/Physical-Intelligence/openpi/blob/main/examples/libero/README.md' },
        { n: 'SmolVLA', d: '2025-06', v: 87.3, src: 'SmolVLA 论文', url: 'https://arxiv.org/html/2506.01844v1' },
        { n: 'SimpleVLA-RL', d: '2025-09', v: 99.1, src: 'SimpleVLA-RL 论文', url: 'https://arxiv.org/html/2509.09674' },
        { n: 'X-VLA', d: '2025-10', v: 98.1, src: 'X-VLA 论文', url: 'https://arxiv.org/html/2510.10274v1' }
      ],
      note: 'LIBERO 是仿真基准，2025 年起已接近饱和（96% 以上），各家微调方式和输入不同，只能看大致趋势；真实场景能力差距更大。谷歌 Gemini Robotics 未报告 LIBERO 分数。' },
    { id: 'fm-rt-week', form: '端到端智驾 / Robotaxi', title: 'Robotaxi 每周单量', unit: '万单/周', mode: 'lines',
      series: [
        { name: 'Waymo', pts: [
          { n: 'Waymo', d: '2024-05', v: 5, src: 'TechCrunch', url: 'https://techcrunch.com/2026/03/27/waymo-skyrocketing-ridership-in-one-chart/' },
          { n: 'Waymo', d: '2024-08', v: 10, src: 'TechCrunch', url: 'https://techcrunch.com/2024/08/20/waymo-is-now-giving-100000-robotaxi-rides-week' },
          { n: 'Waymo', d: '2024-10', v: 15, src: 'Forbes（Alphabet 财报会）', url: 'https://www.forbes.com.au/news/innovation/waymo-logging-150000-robotaxi-rides-and-1-million-miles-a-week/' },
          { n: 'Waymo', d: '2025-02', v: 20, src: 'TechCrunch', url: 'https://techcrunch.com/2025/02/27/waymo-has-doubled-its-weekly-robotaxi-rides-in-less-than-a-year/' },
          { n: 'Waymo', d: '2025-04', v: 25, src: 'Entrepreneur', url: 'https://www.entrepreneur.com/business-news/waymo-reports-robotaxis-are-booked-250000-times-a-week/490644' },
          { n: 'Waymo', d: '2026-02', v: 40, src: 'Fortune', url: 'https://fortune.com/2026/10/30/waymo-126-billion-alphabet-372-million-2-05-billion-google/' },
          { n: 'Waymo', d: '2026-03', v: 50, src: 'TechCrunch', url: 'https://techcrunch.com/2026/03/27/waymo-skyrocketing-ridership-in-one-chart/' },
          { n: 'Waymo', d: '2026-09', v: 50, src: 'TechCrunch', url: 'https://techcrunch.com/2026/09/24/waymo-is-scaling-fast-heres-what-the-fleet-data-shows/' }
        ] },
        { name: '萝卜快跑', pts: [
          { n: '萝卜快跑', d: '2025-10', v: 25, src: '百度 2025Q3 财报', url: 'https://www.sec.gov/Archives/edgar/data/1329099/000119312525285391/d52736dex991.htm' },
          { n: '萝卜快跑', d: '2025-12', v: 30, src: '百度 2025Q4 财报', url: 'https://www.sec.gov/Archives/edgar/data/1329099/000119312526076505/d117608dex991.htm' },
          { n: '萝卜快跑', d: '2026-03', v: 35, src: '百度 2026Q1 财报', url: 'https://www.sec.gov/Archives/edgar/data/1329099/000119312526228123/d156481dex991.htm' }
        ] }
      ],
      note: 'Waymo 为付费单量；萝卜快跑为全无人运营单量（周峰值）。萝卜快跑 2026Q2 财报会称因部分城市监管调整，单季降到约 100 万单，之后的财报不再披露单量。' },
    { id: 'fm-rt-fleet', form: '端到端智驾 / Robotaxi', title: 'Robotaxi 车队规模', unit: '辆', mode: 'lines',
      series: [
        { name: 'Waymo', pts: [
          { n: 'Waymo', d: '2025-05', v: 1500, src: 'Waymo 博客', url: 'https://waymo.com/blog/2025/05/scaling-our-fleet-through-us-manufacturing' },
          { n: 'Waymo', d: '2025-12', v: 3067, src: 'TechCrunch（NHTSA 数据）', url: 'https://techcrunch.com/2026/03/27/waymo-skyrocketing-ridership-in-one-chart/' },
          { n: 'Waymo', d: '2026-09', v: 4000, src: 'TechCrunch（估计）', url: 'https://techcrunch.com/2026/09/24/waymo-is-scaling-fast-heres-what-the-fleet-data-shows/', approx: true }
        ] },
        { name: '小马智行', pts: [
          { n: '小马智行', d: '2023-12', v: 252, src: '小马智行港股招股文件', url: 'https://www.sec.gov/Archives/edgar/data/1969302/000110465925100645/tm2527562d1_ex99-1.htm' },
          { n: '小马智行', d: '2024-12', v: 270, src: '小马智行港股招股文件', url: 'https://www.sec.gov/Archives/edgar/data/1969302/000110465925100645/tm2527562d1_ex99-1.htm' },
          { n: '小马智行', d: '2025-11', v: 961, src: '小马智行 2025Q3 财报', url: 'https://www.sec.gov/Archives/edgar/data/1969302/000110465925115594/tm2532036d1_ex99-1.htm' },
          { n: '小马智行', d: '2026-03', v: 1446, src: '小马智行 2025Q4 财报', url: 'https://www.sec.gov/Archives/edgar/data/1969302/000110465926034888/tm269906d1_ex99-1.htm' },
          { n: '小马智行', d: '2026-06', v: 1975, src: '小马智行 2026Q2 财报', url: 'https://www.sec.gov/Archives/edgar/data/1969302/000110465926098113/tm2623382d1_ex99-1.htm' },
          { n: '小马智行', d: '2026-09', v: 2768, src: '小马智行 2026Q3 财报', url: 'https://www.sec.gov/Archives/edgar/data/1969302/000110465926129308/tm2629888d1_ex99-1.htm' }
        ] },
        { name: '文远知行', pts: [
          { n: '文远知行', d: '2025-10', v: 750, src: '文远知行 2025Q3 财报', url: 'https://www.sec.gov/Archives/edgar/data/1867729/000117184325007506/exh_991.htm' },
          { n: '文远知行', d: '2026-03', v: 1125, src: '文远知行 2025 年报', url: 'https://www.sec.gov/Archives/edgar/data/1867729/000110465926033075/tm269345d1_ex99-1.htm' },
          { n: '文远知行', d: '2026-04', v: 1300, src: '文远知行 2026Q1 财报', url: 'https://www.sec.gov/Archives/edgar/data/1867729/000110465926059704/tm2614059d1_ex99-1.htm' },
          { n: '文远知行', d: '2026-07', v: 1800, src: '文远知行 2026Q2 财报', url: 'https://www.sec.gov/Archives/edgar/data/1867729/000110465926094852/tm2622690d1_ex99-1.htm' },
          { n: '文远知行', d: '2026-10', v: 2300, src: '文远知行 2026Q3 财报', url: 'https://www.sec.gov/Archives/edgar/data/1867729/000110465926130438/tm2630019d1_ex99-1.htm' }
        ] }
      ],
      note: 'Waymo 没有定期公布车队数：2025.12 来自 NHTSA 数据，2026.09 为 TechCrunch 估计（虚线圈）。小马智行 2026.03 起为“已生产 Robotaxi 数”。特斯拉未公布 Robotaxi 车队和单量。' },
    { id: 'fm-fsd', form: '端到端智驾 / Robotaxi', title: '特斯拉 FSD（有监督）累计里程', unit: '亿英里', mode: 'max', labV: true,
      pts: [
        { n: '2024.10', d: '2024-10', v: 20, src: '特斯拉 2024Q3 股东信', url: 'https://www.sec.gov/Archives/edgar/data/1318605/000162828024043432/exhibit.htm' },
        { n: '2025.01', d: '2025-01', v: 30, src: '特斯拉 2024Q4 股东信', url: 'https://www.sec.gov/Archives/edgar/data/1318605/000162828025002993/exhibit991.htm' },
        { n: '2026.01', d: '2026-01', v: 70, src: 'Carscoops', url: 'https://www.carscoops.com/2026/05/tesla-fsd-unsupervised-threshold/' },
        { n: '2026.03', d: '2026-03', v: 80, src: 'Interesting Engineering', url: 'https://interestingengineering.com/transportation/tesla-full-self-driving-reaches-8-billion-milestone' },
        { n: '2026.05', d: '2026-05', v: 100.3, src: 'Carscoops（特斯拉安全页）', url: 'https://www.carscoops.com/2026/05/tesla-fsd-unsupervised-threshold/' },
        { n: '2026.11', d: '2026-11', v: 170, src: 'TeslaNorth（特斯拉安全页）', url: 'https://teslanorth.com/2026/11/02/fsd-fleet-17-billion-miles/' }
      ],
      note: '2025 年以后的数字多为媒体读取特斯拉官网实时计数。截至 2026Q3，Robotaxi 无人监督累计里程近 200 万英里（股东信）。' }
  ];

  window.DASH = D;
})();
