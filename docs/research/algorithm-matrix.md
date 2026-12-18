# HookFlow 算法研究与开源能力对照矩阵

本文档用于记录 HookFlow 在计算编织与三维钩针方向参考的学术论文、开源项目、实际代码映射、已完整重写的能力与当前明确缺失的边界，避免后续迭代出现“概念混淆”或“局部片段式自实现”。

> **重要工程原则**：HookFlow 在浏览器端采用自主 TypeScript 实现，不直接拷贝 GPL 等强传染性许可证源码；每一项能力迁移均需明确标注「参考来源」「实际实现文件」「完整覆盖项」「已知边界与待补项」。

---

## 1. 核心参考项目与实现映射

| 参考项目 / 论文 | 原始出处与作者 | 许可证 | HookFlow 实现文件 | 已完整重写 / 落地的能力 | 尚未实现 / 明确边界 |
|---|---|---|---|---|---|
| **AutoKnit** | Vidya Narayanan et al., *ACM SIGGRAPH 2018*, CMU Textiles Lab ([GitHub](https://github.com/textiles-lab/autoknit)) | MIT | `src/core/reebTopologySolver.ts`, `src/core/geodesicReebEngine.ts`, `src/core/executionPlanner.ts` | 1. 测地时间场与针距无关 Reeb 分支识别<br>2. 逐分支离散化与均匀加减针分布<br>3. **M3.4 完整执行规划器（Tracing & Scheduling）**：分支依赖 DAG、零交错连续分支执行段、最小断线/留线圈规划、显式断线/重新接线/合并衔接计划 | 不引入 V-Bed 工业横机针床移圈调度（手工钩针无双针床硬件约束） |
| **AmiGo** | Michal Edelstein, Hila Peleg, Shachar Itzhaky, Mirela Ben-Chen, *ACM SCF 2022*, Technion ([GitHub](https://github.com/karinsifri/AmiGo)) | MIT | `src/core/heatGeodesicSolver.ts`, `src/core/reebTopologySolver.ts`, `src/core/geodesicReebEngine.ts`, `src/core/crochetEngine.ts` | 1. 三角网格/参数轮廓转逐圈玩偶图解与曲率倍率夹紧<br>2. **M4.1 余切拉普拉斯热传导测地线求解器（Crane et al. Heat Method）**：真实余切权重 CSR 稀疏矩阵 + Jacobi-PCG 热扩散/泊松求解<br>3. **M4.1 多候选起针种子点自动寻优**：在 6 组几何/测地极值候选中最小化分叉数、曲率超限与等值线圆度能量 | 与 AmiGo 原论文实物样品的毫米级激光扫描对照基准留待 M5.0 |
| **CrochetPARADE** | Svetlin Tassev, 2024 ([GitHub](https://github.com/stassev/CrochetPARADE)) | **GPL-3.0**（严禁直接复制源码） | `src/core/crochetDslCompiler.ts`, `src/core/pbdPhysics.ts`, `src/core/crochetProgram.ts`, `src/components/PatternDslStudio.tsx` | 1. **M4.0–M4.1 双向图解 DSL 编译器**：中/美双语、贝壳扇形 `[2F, E, 2F]`、锁针链桥 `ch`、跳针 `sk`、长长针 `E/tr`、`BLO/FLO`、**外钩/内钩立体罗纹 `FPdc/BPdc` (`外钩F/内钩F`)**、**跨圈深钩 `@r-2` (`深钩X/长脚F`)**<br>2. **无目标自由 XPBD 物理求解器**：2-hop 抗弯刚度、O(N) 空间哈希防穿模、闭口充棉自膨、FP/BP 径向凹凸起伏解算<br>3. 显式原子操作程序与三层独立虚拟钩手回放校验 | 任意命名标签跨圈跳转与用户自定义宏针法函数留待后续版本 |
| **Representing Crochet with Stitch Meshes** | Runbo (Michelle) Guo, Jenny Lin, Vidya Narayanan, James McCann, *ACM SCF 2020*, CMU Textiles Lab ([Project](https://textiles.cs.cmu.edu/publications/2020-crochet-meshes/)) | Academic Publication | `src/core/crochetDslCompiler.ts`, `src/core/crochetEngine.ts`, `src/core/svgExporter.ts`, `src/components/CrochetViewport3D.tsx` | 1. 四边/五边/三角 Stitch-Mesh 面片（含 `1→k` 贝壳扇形、`k→1` 聚合与跨圈深钩长纵边）<br>2. 3D 立体拓扑渲染（含 FP/BP 凹凸针柱位移）与 **Wavefront Stitch-Mesh `.obj` 导出** | 微观单股纱线穿插几何接触与摩擦仿真（计划 M5.0） |
| **Crochet Charts** | 经典圆形/自由符号图解排版范式 | Reference Workflow | `src/core/svgExporter.ts`, `src/components/CircularSymbolChart.tsx` | 1. **M4.0–M4.1 全量同心圆放射 JIS 矢量 SVG 导出**（自适应防重叠环距、父子入针连线、含 `E/tr`、`ch`、**外钩 `⊂` / 内钩 `⊃` JIS 针柱符号**、多分支并排子图）<br>2. 逐行展开标准 JIS 矢量 SVG 导出与交互联动 | 自由画布手工拖拽排版与自定义图块库（计划 M4.2） |
| **Knitty** | Yuki Igarashi, Takeo Igarashi, Hiromasa Suzuki, *EUROGRAPHICS 2008 Short Papers*, University of Tokyo ([PDF](https://www-ui.is.s.u-tokyo.ac.jp/~takeo/papers/yuki_eg08_knitty.pdf)) | Academic Publication | `src/components/SilhouetteEditor.tsx`, `src/components/ImageToCrochetStudio.tsx` | 2D 截面轮廓交互微调、图片辅助解构参数轮廓、像素提花方格图解 | 实物成品尺寸标定与物理偏差回传（计划 M5.0） |
| **StitchFlow** | Zofia Marciniak, Punn Lertjaturaphat, Andrea Bianchi, *ACM UIST 2025*, KAIST make::lab ([Project](https://make.kaist.ac.kr/project/2025-stitchflow)) | Academic Publication | `src/core/followAlongEngine.ts`, `src/components/FollowAlongPanel.tsx`, `src/components/FocusFollowAlongView.tsx` | 逐针/逐组/逐圈跟钩、查看/工作双游标、设计版本指纹绑定、结构节点强门控、移动端 100dvh 专注视图、**M4.1 无手键盘单键/Enter 节点确认与 Web Speech 语音播报** | 跟钩现场微调记录（计划 M5.1）；IMU 传感器硬件识别暂缓 |
| **CrochetBench** | Peiyu Li, Xiaobao Huang, Nitesh V. Chawla, 2025, University of Notre Dame | Academic Benchmark | 架构边界参考 | 确立「视觉理解与确定性求解分离」原则，所有图解经独立程序回放校验 | 尚未接入自动化多模态基准评测集 |

---

## 2. M3.4 执行规划子系统（AutoKnit Tracing 完整重写规格）

**核心文件**：`src/core/executionPlanner.ts`

### 解决的根因问题
在 M3.3 及之前，`geodesicReebEngine.ts` 使用按 `(isoValue, branchId)` 排序的 Kahn 拓扑队列生成 `orderedLoops`。当多条兄弟分支（如双耳小兔的左右耳 `B1`、`B2`，或马克杯身与把手）处于相近高度区间时，会产出高度碎片化的交替执行顺序（如 `B1 → B2 → B1 → B2 → ...`），现实手工钩织完全不可行。

### 完整算法流水线
1. **阶段 1：分支依赖 DAG 分析**：构建分支级前驱/后继图，计算各分支是否终端封闭、是否汇入合流节点、预计末端针数与子树深度。
2. **阶段 2：零交错分支整段调度**：保证每条分支一旦开始即连续钩完整条分支（`interleavedBranchCount === 0`），严格满足全部 DAG 边前驱约束。
3. **阶段 3：多目标手工钩织代价优化**：
   - **优先延续当前工作线（0 断线）**：优先选择当前活跃分支的直接子分支（如 `B0 → B1`）或刚满足全部前驱条件的合流目标分支（如 `最后一条父分支 → 合流躯干`）。
   - **最小化暂存活线圈数（`maxHeldLiveLoops`）**：当多条兄弟分支共同汇入同一合流节点（如马克杯 `杯身 + 把手 → 杯口`）时，优先钩织末端针数较小的分支并暂存其活线圈，最后钩织主干大分支，从而直接以主干工作线无缝进入合流圈。
   - **深度优先收口终端分支**：对分叉后的终端分支（如双耳、多角）逐一钩完并明确断线收口，再返回分叉父圈指定针位重新接线。
4. **阶段 4：显式纱线与钩针生命周期事件**：在每个执行段边界产出结构化的 `ExecutionTransition`（`continue_split_branch`、`fasten_off`、`hold_live_loops`、`reattach_yarn`、`start_independent_branch`、`merge_join_continue`、`finish_work`），确保任意时刻并发工作线束数 `maxWorkingStrands === 1`。
5. **阶段 5：单一真相源贯通**：`executionPlan` 直接驱动 `geodesicReebEngine.ts` 圈序与分叉 `create`/`consume_back` 角色分配，并同步贯通 `crochetProgram.ts`（显式程序与三层校验）、`crochetEngine.ts`（Markdown 导出）、`followAlongEngine.ts`（断线/留线圈/接线节点提醒）及前端界面。

---

## 3. M4.0 双向图解 DSL 编译器与无目标自由 XPBD 物理引擎（CrochetPARADE 洁净室重写）

**核心文件**：`src/core/crochetDslCompiler.ts`, `src/core/pbdPhysics.ts`, `src/core/svgExporter.ts`, `src/components/PatternDslStudio.tsx`

### 核心能力升级
1. **中/美双语递归下降 DSL 编译器**：完整支持 `MR / ch` 起针、`X/sc`、`T/hdc`、`F/dc`、`E/tr`（长长针）、`SL`、`V/FV/EV/W` 加针、`A/FA/M` 减针、`[2F, E, 2F]` 单孔多针贝壳扇形、`ch` 锁针链桥、`sk` 跳针、`BLO/FLO` 锚点、`@color #HEX` 换色以及行号级父针目闭合检查。
2. **真正无目标自由 XPBD 物理成型（`mode: 'free'`）**：彻底去除对输入 3D 目标网格的拉回作弊约束，引入 **2-hop 抗弯刚度**、**O(N) 三维空间哈希防穿模碰撞解算**、以及**闭口充棉内部压强自膨**；平面欧氏圆保持平坦，双曲指数加针自发屈曲为立体波浪，闭口纯文字玩偶自发膨胀为立体圆球。
3. **专业全量矢量输出**：新增完整无截断的 **同心圆放射 JIS 符号图 (`generateRadialCrochetSvg`)** 与 **Wavefront Stitch-Mesh `.obj` (`exportStitchMeshObj`)**，并原生支持直接进入逐针跟钩模式。

---

## 4. M4.1 深度算法迁入：余切热传导测地线 + 内外钩/深钩 + 无手跟钩

**核心文件**：`src/core/heatGeodesicSolver.ts`, `src/core/reebTopologySolver.ts`, `src/core/sampleMeshes.ts`, `src/core/crochetDslCompiler.ts`, `src/core/pbdPhysics.ts`, `src/components/FollowAlongPanel.tsx`

### 核心能力升级
1. **AmiGo 风格余切拉普拉斯热传导测地线与多候选起针寻优**：
   - 在任意闭合三角网格上构造标准离散外微分（DEC）余切拉普拉斯矩阵 $L_C$ 与重心面积质量矩阵 $M$，通过零 GC 预分配 Jacobi-PCG 稀疏求解器完整执行 Crane et al. 三步热传导测地距离求解（短时热扩散 → 归一化梯度场 → 散度泊松重建）。
   - 自动提取 6 组候选起针种子点（底部、顶部、PCA 第一主轴正负端、两趟热传导测地直径两端），在 22 层快速等值切片上综合评估**分叉合流次数、周长曲率超限与等值环圆度**，选出物理最易钩织的起针点与测地场；在新增的 `弯月牛角包 (curved-croissant)` 弯曲基准网格上自动发现端到端零分叉连续圈钩解。
2. **CrochetPARADE 内外钩立体罗纹（`FP`/`BP`）与跨圈深钩（`@r-N`）**：
   - DSL 编译器、Stitch-Mesh 拓扑图、XPBD 物理引擎、3D 视口、JIS 矢量符号图（`⊂` / `⊃`）与跟钩向导全链路打通外钩/内钩（`FPdc/BPdc`、`外钩F/内钩F`）与跨圈深钩（`X@r-2`、`深钩X`、`长脚F`），并内置 `立体凹凸罗纹筒` 范例。
3. **StitchFlow 无手跟钩交互增强**：
   - 在跟钩面板中增加 `Backspace` 回退、`Enter` 确认关键结构节点，以及可随时开关的 **Web Speech API 语音播报**（自动适配中/美文术语与分叉/断线节点播报）。
