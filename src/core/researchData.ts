export interface ResearchPaper {
  id: string;
  name: string;
  venue: string;
  year: number;
  authors: string;
  institution: string;
  direction: '手工捕捉与流式编辑' | '3D 网格转钩针' | '拓扑建模与仿真' | '横机棒针参考' | '多模态评测';
  inputType: string;
  outputType: string;
  coreIdea: string;
  takeawayForUs: string;
  url?: string;
  highlighted?: boolean;
}

export const RESEARCH_PAPERS: ResearchPaper[] = [
  {
    id: 'stitchflow',
    name: 'StitchFlow',
    venue: 'ACM UIST',
    year: 2025,
    authors: 'Zofia Marciniak, Punn Lertjaturaphat, Andrea Bianchi',
    institution: 'KAIST make::lab',
    direction: '手工捕捉与流式编辑',
    inputType: '传感器钩针手部动作 + 实时微调',
    outputType: '可编辑图解流 / 传统文字与符号图解',
    coreIdea:
      '解决手工钩织「边钩边数针、记录打断心流」的痛点：通过内置惯性传感器的钩针后台追踪针法，将即兴创作自动转译成可回溯、可合并变体的数字图解流。',
    takeawayForUs:
      '启发了本工具的「逐圈进度流 + 实时可交互符号图」：图解不应是死板 PDF，而应是随时能停在任意一圈、修改局部加减针并立刻看到成品形态的活文档。',
    url: 'https://make.kaist.ac.kr/project/2025-stitchflow',
    highlighted: true,
  },
  {
    id: 'amigo',
    name: 'AmiGo: Computational Design of Amigurumi Crochet Patterns',
    venue: 'ACM SCF (Symposium on Computational Fabrication)',
    year: 2022,
    authors: 'Michal Edelstein, Hila Peleg, Shachar Itzhaky, Mirela Ben-Chen',
    institution: 'Technion',
    direction: '3D 网格转钩针',
    inputType: '封闭 3D 三角网格 + 起针种子点',
    outputType: 'Crochet Graph + 一体/边钩边连（Join-as-you-go）图解',
    coreIdea:
      '最直接面向玩偶钩针（Amigurumi）的算法论文：从种子点计算表面测地线等值线，沿弧长逐圈生成短针/加针/减针图；面对分叉造型自动分片并规划「边钩边连」以消灭手工缝合。',
    takeawayForUs:
      '本工坊的 3D 弧长等距切片（ds = √(dr²+dy²)）、曲率约束（每圈针数变化 ≤ 2× / ≥ 0.5×）与 Crochet Graph 父子针连接拓扑正是沿着 AmiGo 路线工程化落地。',
    highlighted: true,
  },
  {
    id: 'stitch-meshes-crochet',
    name: 'Representing Crochet with Stitch Meshes',
    venue: 'ACM SCF / SIGGRAPH Community',
    year: 2020,
    authors: 'Runbo (Michelle) Guo, Jenny Lin, Vidya Narayanan, James McCann',
    institution: 'CMU Textiles Lab',
    direction: '拓扑建模与仿真',
    inputType: '3D 曲面 / 标准钩针针法瓦片库',
    outputType: '带纱线穿插拓扑的 Stitch Mesh 三维模型',
    coreIdea:
      '将 AutoKnit 团队的 Stitch Mesh 思想拓展到钩针：钩针与棒针本质区别在于始终只挂「一根活线圈」，可以在空间中任意方向延伸，因而用标准化几何瓦片边连接即可表达短针、中长针、长针与加减针。',
    takeawayForUs:
      '为「钩针 3D 纱线级渲染」提供几何基础：每个针目都是带局部切向量与法向量的独立线圈瓦片，可直接映射到 InstancedMesh 做高性能 3D 预览。',
  },
  {
    id: 'autoknit',
    name: 'AutoKnit: Automatic Machine Knitting of 3D Meshes',
    venue: 'ACM SIGGRAPH',
    year: 2018,
    authors: 'Vidya Narayanan, Lea Albaugh, Jessica Hodgins, Stelian Coros, James McCann',
    institution: 'CMU Textiles Lab',
    direction: '横机棒针参考',
    inputType: '任意 3D 网格 + 编织时间函数',
    outputType: 'V-Bed 电脑横机针床调度指令（Knitout）',
    coreIdea:
      '计算编织里程碑：在网格上定义测地线时间场 → 提取等值线 → 构图离散化为针目 → 求解工业横机前后针床移圈规划。算法 70% 的复杂度都在解决工业横机「不能翻面、移圈受限」的硬件约束。',
    takeawayForUs:
      '手工钩针天然绕开了横机针床约束！我们保留 AutoKnit 前半段优雅的「时间场 + 等值线切片 + 均匀加减针分布」，彻底舍弃繁琐的移圈调度器，让算法轻量 10 倍。',
    highlighted: true,
  },
  {
    id: 'crochetparade',
    name: 'CrochetPARADE & STL Remesher',
    venue: 'Open Source Craft Compiler',
    year: 2024,
    authors: 'Svetlin Tassev',
    institution: 'Independent Research',
    direction: '拓扑建模与仿真',
    inputType: 'DSL 钩针语法 或 3D STL 网格',
    outputType: '弹簧质点物理松弛 3D 形态 + 逐圈图解',
    coreIdea:
      '把钩针图解当成编程语言来编译、调试和做 3D 物理松弛（弹簧质点力平衡）：哪怕你手写错了加减针导致织物卷边或起荷叶边，3D 物理仿真会直接暴露变形！附带的 Remesher 可把 STL 网格直接编译成圈钩图解。',
    takeawayForUs:
      '验证了「双向工作流」的价值：不仅能 3D→图解，未来还可以做「曲率预警 + 物理松弛检查」，帮用户提前发现加针过猛导致的波浪起皱。',
  },
  {
    id: 'knitty',
    name: 'Knitty: 3D Modeling of Knitted Animals',
    venue: 'ACM SIGGRAPH',
    year: 2008,
    authors: 'Yuki Igarashi, Takeo Igarashi, Hiromasa Suzuki',
    institution: 'University of Tokyo',
    direction: '3D 网格转钩针',
    inputType: '2D 手绘轮廓草图（Teddy 充气生成 3D）',
    outputType: '玩偶手工编织图解与交互助手',
    coreIdea:
      '最早探索「给普通人用的 2D 草图 → 3D 玩偶 → 手工图解」闭环，证明了把复杂 CAD 建模换成轮廓绘制或参考图解析，才能真正让手工爱好者用起来。',
    takeawayForUs:
      '直接对应本工坊的「图片转 3D 参数化轮廓 + 一键像素提花」双路径：普通玩家没有 STL 文件，只有手机里一张照片或草图。',
  },
  {
    id: 'crochetbench',
    name: 'CrochetBench',
    venue: 'Multimodal Reasoning Benchmark',
    year: 2025,
    authors: 'Open Fiber-AI Community',
    institution: 'Cross-University',
    direction: '多模态评测',
    inputType: '成品照片 / 符号图 / 文本图解',
    outputType: '3D 空间推理与程序化针法验证',
    coreIdea:
      '专门评测多模态大模型理解钩针图解和空间拓扑的能力，结论非常明确：纯 LLM 直接吐出 30 圈短针图解极易算错总针数和比例，必须结合「几何求解器 / 符号验证器」。',
    takeawayForUs:
      '这就是为什么本工坊不用 AI 直接瞎编文字图解，而是让多模态模型只负责「理解图片形态 → 输出参数化 3D 轮廓与配色」，再交由确定性几何引擎编译 100% 针数精确的图解！',
  },
];

export interface KnitVsCrochetRow {
  dimension: string;
  knitting: string;
  crochet: string;
  engineeringWin: string;
}

export const KNIT_VS_CROCHET_COMPARISON: KnitVsCrochetRow[] = [
  {
    dimension: '成型拓扑',
    knitting: '常需拆分为前片/后片/袖片等二维裁片，织完再对目缝合',
    crochet: '天然螺旋三维一体成型，单根活线圈可在空间任意起增减',
    engineeringWin: '无需复杂 UV 展平或裁片排料，直接沿曲面等值线生成',
  },
  {
    dimension: '硬件/物理约束',
    knitting: '横机（AutoKnit）受限于前后针床移圈步长、翻面与张力碰撞',
    crochet: '纯手工一根钩针，只要相邻圈针数比在 [0.5×, 2.0×] 内即可稳定成型',
    engineeringWin: '求解器从 NP-hard 调度降维成 O(N) 弧长采样 + 均匀布针',
  },
  {
    dimension: '局部曲率表达',
    knitting: '依赖引返（Short Rows）与复杂收放针，对新手认知负担重',
    crochet: '短针(X)/加针(V)/减针(A) 三个原语即可逼近绝大部分球面与双曲曲面',
    engineeringWin: '图解极简可读，一套 Bresenham 调度即可生成标准 (nX, V)*6 句式',
  },
  {
    dimension: '图解可视化',
    knitting: '以方格编织图为主，较难直观反映三维弧度变化',
    crochet: '天然适配「圆形辐射符号图 + 逐圈 3D 纱线生长动画」',
    engineeringWin: '边钩边拖动圈数滑块，彻底解决 StitchFlow 指出的数针断流问题',
  },
];

export interface IRBridgeRow {
  layer: string;
  ksnReference: string;
  csnImplementation: string;
  meshSourceNote: string;
}

export const KSN_VS_CSN_BRIDGE: IRBridgeRow[] = [
  {
    layer: '前端几何入口（网格离散）',
    ksnReference: '无通用 3D 网格输入（偏参数化版型 JSON / 空白棒针画布）',
    csnImplementation: 'OBJ / STL 三角网格切片 + 参数化轮廓 + 多模态图片轮廓解构',
    meshSourceNote: '重点参考 AutoKnit / AmiGo / CrochetPARADE 的时间场等值线与弧长重采样',
  },
  {
    layer: 'Block 1 元数据与覆写',
    ksnReference: 'schema_version、carrier_overrides、presentation 零拷贝重编',
    csnImplementation: 'CSN-v1 元数据 + carrierOverrides 单针换色表 + stitchOverrides 针高表',
    meshSourceNote: '参考 KSN v1 元数据与拓扑解耦思想，换色不破坏底层拓扑',
  },
  {
    layer: 'Block 2 唯一拓扑真值 (Loop DAG)',
    ksnReference: 'loops、loop_edges、yarn_paths、open_loops（含针床/针位属性）',
    csnImplementation: 'loops + Wale loopEdges + Course yarnPath + Stitch-Mesh 多边形面片 + openLoops',
    meshSourceNote: '融合 CMU Stitch Meshes 四边/五边/三角面片与 KSN 拓扑不变量校验',
  },
  {
    layer: '1:1 交互编辑写回',
    ksnReference: 'cell_loops 严格 1:1 映射，编辑后校验并自动失效 Block 3 缓存',
    csnImplementation: '拓扑图视图点击任意 loop_id 即时写回颜色或 X/T/F 针法，同步刷新 3D 与用线量',
    meshSourceNote: '无需针床排布校验，仅需守恒 parentIds ≤ 2 / childIds ≤ 2 与 DAG 无环',
  },
  {
    layer: 'Block 3 后端编译输出',
    ksnReference: 'LiveLoopInventory + TransferPlanner → 四层机器色码 BMP',
    csnImplementation: '完全舍弃横机移圈调度，直接派生 CN/US 文字图解、圆形 SVG 与 3D InstancedMesh',
    meshSourceNote: '面向手工玩家而非横机，编译延迟控制在毫秒级',
  },
];

export interface PipelineStage {
  step: string;
  title: string;
  input: string;
  method: string;
  actionTab: 'studio3d' | 'image';
  actionLabel: string;
}

export const PIPELINE_STAGES: PipelineStage[] = [
  {
    step: '01',
    title: '输入形态：图片 / 3D 网格 / 轮廓',
    input: '手机照片、手绘草图，或任意 .OBJ / .STL 网格',
    method: '若为照片，由多模态视觉模型提取参数化 3D 截面轮廓（或直接 K-Means 量化为提花像素）；若为 3D 网格，直接做水平截面求交与轮廓重构。',
    actionTab: 'image',
    actionLabel: '去试图片转图解',
  },
  {
    step: '02',
    title: '测地弧长等距切片',
    input: '连续截面曲线 + 用户线材/钩针密度（Gauge）',
    method: '沿母线弧长 ds = √(dr² + dy²) 按单针行高均匀切片，避免顶部和底部极点塌陷，精确计算每一圈周长对应的目标针数。',
    actionTab: 'studio3d',
    actionLabel: '去调钩针密度',
  },
  {
    step: '03',
    title: '曲率约束与错位布针',
    input: '每圈目标针数序列',
    method: '施加物理钩织倍率夹紧（0.5× ~ 2.0×）并标记陡峭预警；用 Bresenham 误差扩散均匀排布 V/A，并在偶数圈自动错位偏移消除六边形棱角。',
    actionTab: 'studio3d',
    actionLabel: '体验错位加减针',
  },
  {
    step: '04',
    title: '多视图编译与交互伴钩',
    input: 'Crochet Graph（针目父子连接图）',
    method: '同步编译中文(X/V/A)与美式(sc/inc/dec)周期压缩图解、标准圆形 SVG 符号图、3D 实体纱线逐圈生长视图，并估算线量与耗时。',
    actionTab: 'studio3d',
    actionLabel: '查看 3D 逐圈预览',
  },
];
