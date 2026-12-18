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
  /** Accurate traceability of what HookFlow re-implements vs defers */
  implementationStatus?: string;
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
      '解决手工钩织「边钩边数针、记录打断心流」的痛点：通过内置运动传感器的钩针追踪手部动作并自动记录过程，支持流式编辑、变体组合与分享。',
    takeawayForUs:
      '启发了本工坊的「逐针/逐组/逐圈跟钩模式 + 移动端单屏专注视图 + 节点强门控 + M4.1 键盘单键/Enter 节点确认与 Web Speech 语音播报」；硬件 IMU 自动计针暂未引入。',
    implementationStatus: '已落地手动跟钩、专注视图、进度版本绑定与 M4.1 无手键盘/语音播报；IMU 动作捕捉暂缓。',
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
    outputType: 'Crochet Graph + 玩偶钩针图解',
    coreIdea:
      '面向玩偶钩针（Amigurumi）的计算设计论文：将三角网格离散为由短针、加针与减针构成的 Crochet Graph，在满足物理针距与曲率约束的前提下逼近三维造型。',
    takeawayForUs:
      'M4.1 已完整实现基于离散外微分的余切拉普拉斯热传导测地线求解器（heatGeodesicSolver.ts：Jacobi-PCG 稀疏求解 + 归一化梯度散度泊松重建）与多候选起针种子点自动寻优（评估底/顶/PCA 主轴/双趟测地直径端点的曲率、分叉与圆度能量），可在弯月等非竖直弯曲网格上自动发现无分叉连续圈钩路径。',
    implementationStatus: 'M4.1 已落地余切热传导测地场与多候选起针点寻优；与原论文实物的毫米级对照基准留待 M5.0。',
    url: 'https://github.com/karinsifri/AmiGo',
    highlighted: true,
  },
  {
    id: 'stitch-meshes-crochet',
    name: 'Representing Crochet with Stitch Meshes',
    venue: 'ACM SCF',
    year: 2020,
    authors: 'Runbo (Michelle) Guo, Jenny Lin, Vidya Narayanan, James McCann',
    institution: 'CMU Textiles Lab',
    direction: '拓扑建模与仿真',
    inputType: '3D 曲面 / 标准钩针针法瓦片库',
    outputType: '带纱线穿插拓扑的 Stitch Mesh 三维模型',
    coreIdea:
      '将 Stitch Mesh 范式拓展到钩针：每个针法作为带输入/输出边界的几何单元，通过局部面片（四边、五边、三角）与边界拼接表达针目连接关系与纱线穿插结构。',
    takeawayForUs:
      '本工坊已建立包含单孔多针贝壳扇形（1→k）、多并一聚合（k→1）与锁针链桥在内的 Stitch-Mesh 多边形面片，支持 3D 拓扑视图与 Wavefront Stitch-Mesh OBJ 导出；微观单股纱线穿插摩擦接触留待 M5.0。',
    implementationStatus: '已实现 Stitch-Mesh 面片、扩展针法拓扑与 OBJ 导出；微观纱线穿插接触留待 M5.0。',
    url: 'https://textiles.cs.cmu.edu/publications/2020-crochet-meshes/',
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
    outputType: 'Stitch Graph 追踪路径与 V-Bed 横机指令（Knitout）',
    coreIdea:
      '将三维网格编织拆分为「时间场求解 → 等值线离散化 → 拓扑路径追踪（Tracing） → 执行调度」四阶段；其中横机移圈调度面向工业双针床硬件，而前三个阶段对任意立体编织都具通用性。',
    takeawayForUs:
      '我们舍弃了与手工钩针无关的工业横机双针床移圈调度，并完整复现重写了「测地时间场 + Reeb 分支解耦 + M3.4 连续纱线追踪与分支执行规划器（executionPlanner.ts）」，彻底消除多分支交替钩织。',
    implementationStatus: '已完整实现时间场切片、拓扑解耦与 M3.4 连续路径执行调度；不引入机器针床后端。',
    url: 'https://github.com/textiles-lab/autoknit',
    highlighted: true,
  },
  {
    id: 'crochetparade',
    name: 'CrochetPARADE & STL Remesher',
    venue: 'Open Source Craft Compiler (GPL-3.0)',
    year: 2024,
    authors: 'Svetlin Tassev',
    institution: 'Independent Research',
    direction: '拓扑建模与仿真',
    inputType: 'DSL 钩针语法 或 3D STL 网格',
    outputType: '弹簧质点物理松弛 3D 形态 + 逐圈图解',
    coreIdea:
      '将钩针图解视为显式编程语言，支持自定义针法、复杂入针锚点（锁针空间、内外钩针柱、多针组合）以及基于弹簧质点系统的 3D 形态松弛验证。',
    takeawayForUs:
      '遵循洁净室原则以 TypeScript 自主重写：M4.0–M4.1 已落地双向图解 DSL 编译器（crochetDslCompiler.ts，支持中/美双语、贝壳扇形、锁针链桥 ch、跳针 sk、长长针 E/tr、BLO/FLO、内外钩针柱 FP/BP 凹凸罗纹以及 @r-2 跨圈深钩锚点）与无目标自由 XPBD 物理引擎（2-hop 抗弯刚度 + 空间哈希防穿模 + 闭口充棉自膨 + FP/BP 径向起伏推力）。',
    implementationStatus: 'M4.1 已实现双向 DSL、内外钩针柱 FP/BP、跨圈深钩 @r-N 与无目标 XPBD；用户自定义宏针法留待后续。',
    url: 'https://github.com/stassev/CrochetPARADE',
  },
  {
    id: 'knitty',
    name: 'Knitty: 3D Modeling of Knitted Animals',
    venue: 'EUROGRAPHICS (Short Papers)',
    year: 2008,
    authors: 'Yuki Igarashi, Takeo Igarashi, Hiromasa Suzuki',
    institution: 'University of Tokyo',
    direction: '3D 网格转钩针',
    inputType: '2D 手绘轮廓草图（充气生成 3D）',
    outputType: '玩偶手工编织图解与交互制作助手',
    coreIdea:
      '早期探索「面向普通用户的 2D 草图 → 3D 玩偶 → 手工编织图解」闭环，验证了以低门槛轮廓编辑替代专业 CAD 建模的可行性。',
    takeawayForUs:
      '对应本工坊的「2D 截面轮廓拖拽微调 + 图片轮廓解构 + 提花方格图解」工作流，让没有 3D 建模经验的手工爱好者也能从照片或轮廓快速起步。',
    implementationStatus: '已落地 2D 轮廓微调与图片解构工作流；实物形态标定计划于 M5.0 开展。',
    url: 'https://www-ui.is.s.u-tokyo.ac.jp/~takeo/papers/yuki_eg08_knitty.pdf',
  },
  {
    id: 'crochetbench',
    name: 'CrochetBench',
    venue: 'Multimodal Reasoning Benchmark',
    year: 2025,
    authors: 'Peiyu Li, Xiaobao Huang, Nitesh V. Chawla',
    institution: 'University of Notre Dame',
    direction: '多模态评测',
    inputType: '成品照片 / 符号图 / 文本图解',
    outputType: '多模态钩针结构理解与空间推理评测',
    coreIdea:
      '系统评测多模态大模型在理解钩针图解与三维空间拓扑方面的能力，揭示了纯语言模型直接生成长序列手工图解时容易出现针数漂移与结构不自洽的问题。',
    takeawayForUs:
      '指导本工坊坚持「视觉理解与确定性编译分离」：AI 仅负责辅助提炼轮廓与配色，所有针数、分叉与合流均由确定性求解器生成并经独立三层程序回放校验。',
    implementationStatus: '目前作为多模态评测参考指导架构边界，尚未内置自动化基准评测集。',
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
    knitting: '横机/棒针常需维护整排活线圈或分片对目缝合',
    crochet: '手工钩针仅在钩尖维护单个活线圈，可在空间任意方向连续起增减',
    engineeringWin: '适合沿测地等值线展开，并通过分支执行规划器减少断线与留线圈负担',
  },
  {
    dimension: '硬件与执行调度',
    knitting: '横机（AutoKnit）受限于前后针床移圈步长、翻面与针床冲突',
    crochet: '无需横机针床移圈，但多分支模型仍需依赖 DAG 排序与连续纱线追踪（Tracing）',
    engineeringWin: 'M3.4 引入独立执行规划器，将分叉/合流排成连续整段执行并最小化断线与留针数',
  },
  {
    dimension: '局部曲率表达',
    knitting: '依赖引返（Short Rows）与收放针配合张力塑形',
    crochet: '基础玩偶圈钩可用短针(X)/加针(V)/减针(A)配合变高针法逼近曲面',
    engineeringWin: '结合周期压缩与错位布针，可生成可读性良好的 (nX, V)×6 句式，并经三层回放校验',
  },
  {
    dimension: '图解与跟钩体验',
    knitting: '以方格织片图为主，空间立体对应较间接',
    crochet: '天然适配「圆形辐射符号图 + 3D 逐针定位 + 节点门控跟钩」',
    engineeringWin: '通过查看/工作双游标与专注跟钩视图，降低实际手工操作中的错针与丢进度风险',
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
    layer: '前端几何与拓扑解耦',
    ksnReference: '参数化版型或网格输入 → 拓扑图',
    csnImplementation: 'Stage 1 针距无关 Reeb 拓扑求解 + Stage 2 工艺可行性评估与逐分支离散化',
    meshSourceNote: '参考 AutoKnit / AmiGo 测地时间场与等值线思想，以 TypeScript 自主重写',
  },
  {
    layer: 'M3.4 执行规划与路径追踪',
    ksnReference: 'AutoKnit Tracing：从针目图推导连续编织路径与执行顺序',
    csnImplementation: 'executionPlanner.ts：分支依赖 DAG → 连续分支段调度 → 断线/留线圈/重新接线规划',
    meshSourceNote: '彻底消除多分支按高度交错的交替执行，产出全链路唯一执行序列',
  },
  {
    layer: 'Block 1 元数据与覆写',
    ksnReference: 'schema_version、carrier_overrides、表现层解耦',
    csnImplementation: 'CSN-v1 元数据 + carrierOverrides / stitchOverrides / anchorOverrides 单针覆写',
    meshSourceNote: '换色、针高与 BLO/FLO 覆写与底层拓扑解耦，并统一基于最终单针颜色审计',
  },
  {
    layer: 'Block 2 拓扑真值与程序回放',
    ksnReference: 'loops、loop_edges、yarn_paths、open_loops',
    csnImplementation: 'Loop DAG + Stitch-Mesh 面片 + HookFlow-Program-v1 显式操作程序 + 三层独立回放校验',
    meshSourceNote: 'Layer A 程序自洽 / Layer B 与设计一致 / Layer C 图解与导出文档严格解析校验',
  },
  {
    layer: 'Block 3 多视图与伴钩输出',
    ksnReference: '机器指令与可视化导出',
    csnImplementation: 'CN/US 教程与结构节点注释、全量矢量 SVG、3D 实体纱线预览、移动端专注跟钩模式',
    meshSourceNote: '面向手工创作者设计，所有视图均消费同一份执行计划与操作程序',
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
    title: '输入与几何拓扑求解',
    input: '照片轮廓、2D 截面或 .OBJ / .STL 三角网格',
    method: '先以针距无关的高分辨率测地 Reeb 图识别主干、分叉与把手闭环，再按目标高度与线材密度评估各分支工艺可行性。',
    actionTab: 'studio3d',
    actionLabel: '打开 3D 求解器',
  },
  {
    step: '02',
    title: 'AutoKnit 风格执行规划',
    input: '分支依赖 DAG 与离散等值圈',
    method: '通过 executionPlanner.ts 规划零交错的连续分支执行段、断线收口、留线圈与重新接线位置，将工作线束严格控制在单手单钩可行范围。',
    actionTab: 'studio3d',
    actionLabel: '查看多分支排程',
  },
  {
    step: '03',
    title: '显式程序编译与三层回放',
    input: '排程后的针目拓扑图与用户单针覆写',
    method: '编译为 HookFlow-Program-v1 原子操作程序，并经虚拟钩手三层独立回放校验（程序自洽、设计一致、导出 Markdown 结构注释一致）。',
    actionTab: 'studio3d',
    actionLabel: '查看工艺自检',
  },
  {
    step: '04',
    title: '多视图导出与可靠跟钩',
    input: '通过校验的执行计划与操作程序',
    method: '同步输出中/美文图解、圆形符号图与 3D 逐针预览，支持双游标无损查看、关键节点强门控、设计版本冲突保护与移动端专注跟钩。',
    actionTab: 'image',
    actionLabel: '体验图片转图解',
  },
];
