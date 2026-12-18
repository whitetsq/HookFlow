# Third-Party Notices & Research Attributions

HookFlow is implemented in TypeScript using clean-room engineering inspired by published academic research in computational fabrication and open-source craft tools.

## Direct Runtime Dependencies
All npm runtime and build dependencies are declared in `package.json` (including React, Three.js, Lucide icons, Tailwind CSS, Vite, and TypeScript) under their respective permissive open-source licenses.

## Academic & Open-Source Algorithm References (Clean-Room Implementations)
No source files from GPL-licensed or external native C++/Python repositories are copied or bundled into HookFlow:

1. **AutoKnit** — Vidya Narayanan, Lea Albaugh, Jessica Hodgins, Stelian Coros, James McCann (*ACM SIGGRAPH 2018*, CMU Textiles Lab, MIT License). Reference for geodesic time-field slicing and continuous execution tracing (`executionPlanner.ts`).
2. **AmiGo** — Michal Edelstein, Hila Peleg, Shachar Itzhaky, Mirela Ben-Chen (*ACM SCF 2022*, Technion, MIT License). Reference for amigurumi crochet graph discretization and gauge constraints.
3. **Representing Crochet with Stitch Meshes** — Runbo (Michelle) Guo, Jenny Lin, Vidya Narayanan, James McCann (*ACM SCF 2020*, CMU Textiles Lab). Reference for stitch-mesh polygon face representation.
4. **CrochetPARADE** — Svetlin Tassev (2024, GPL-3.0). Conceptual reference only for explicit crochet program replay and physical relaxation; **zero source code copied** to preserve license compliance.
5. **Knitty** — Yuki Igarashi, Takeo Igarashi, Hiromasa Suzuki (*EUROGRAPHICS 2008 Short Papers*, University of Tokyo). Reference for 2D silhouette-to-3D amigurumi workflows.
6. **StitchFlow** — Zofia Marciniak, Punn Lertjaturaphat, Andrea Bianchi (*ACM UIST 2025*, KAIST make::lab). Reference for interactive follow-along craft workflows.
7. **CrochetBench** — Peiyu Li, Xiaobao Huang, Nitesh V. Chawla (2025, University of Notre Dame). Reference for separating multimodal perception from deterministic pattern compilation.
