# 迷雾群岛（Mist Isles）

基于 **Three.js + React + TypeScript** 与本地 **Node.js** 服务端构建的 3D 低多边形浮岛探索与创造游戏。

操控一只水滴史莱姆在浮岛与海底之间自由漫游；配置好 **AI 模型** 且检测到 **Blender 4.3+** 后，即可在迷雾边界或海图许愿开拓新岛，由 Blender 实时生成 3D 模型并自动进行视觉自检。

---

## 快速开始

### 环境要求

- **Node.js 22+**
- 支持 **WebGL2** 的现代浏览器
- **开拓造岛前置**（仅浏览出生岛与海底无需配置）：需配置 **AI 模型 API**（OpenAI 兼容 / Anthropic / Gemini），并保持 **Blender 4.3+** 就绪（启动时自动检测，缺失则后台下载便携版至 `tools/blender/`，无需手动安装）

### 安装与运行

在仓库根目录执行：

```bash
# 安装依赖
npm install

# 开发模式：单端口同时启动前端（热更新）与本地 API 服务（默认 :5173，被占用自动随机切换）
npm run dev
```

启动后访问终端提示的地址（默认 `http://localhost:5173`）即可进入游戏。

### 生产构建与启动

```bash
npm run build   # TypeScript 检查并打包前端到 app/dist
npm start       # 由 server/index.mjs 同时托管前端静态资源与 /api、/generated 接口
npm test        # 运行统一测试套件（test.mjs：服务端/造岛 + 本地小模型 + 预制模型库）
```

### 端口与前置配置

- 开发模式与生产模式均只需占用 **1 个端口**（默认监听 `127.0.0.1:5173`）；若端口已被占用，服务端会自动切换为一个随机可用端口并在终端打印实际地址。如需手动指定端口，可传入环境变量 `PORT`（或 `MIST_SERVER_PORT`）。
- 仅浏览出生岛与海底世界无需配置 Key；如需许愿开拓新岛，需在游戏内按 `C` →「打开配置」填写接口地址、模型名与 API Key（保存于本地未入库的 `runtime/secrets.json`），并等待 Blender 就绪。

---

## 操作说明

| 按键 / 输入 | 功能 |
|---|---|
| `W A S D` / 方向键 | 相对镜头方向移动 |
| `鼠标 / 触控` | 单击画面锁定指针并 360° 环视，`Alt` 释放鼠标 |
| `鼠标滚轮` | 平滑拉近或推远镜头距离 |
| `Shift` / 鼠标右键 | 奔跑（消耗体力）；点击体力条向前小段冲刺 |
| `Space` | 跳跃；在水下向上浮起 |
| 按住 `左 Ctrl` | 潜入深海探索海底世界 |
| `E` | 面向未开拓海域许愿开拓新岛 |
| `M` | 打开/关闭全屏海图（右下角可切换「创造模式」点击造岛） |
| `I` | 打开/关闭《旅人手册》 |
| `C` | 打开/关闭设置与 AI 模型配置 |
| `Esc` | 关闭当前打开的界面 |

---


## 核心特性

- **13 种连续气候群系**：无缝拼接的浮岛与海域，覆盖草甸、森林、雪原、冰川、沙漠、火山、沼泽等 13 种地貌。
- **水滴史莱姆与深海探索**：支持移动、跳跃、冲刺、游泳与潜海（`左 Ctrl` 下潜），探索海底海带、鱼群、水母与蝠鲼。
- **动态昼夜与生态**：24 小时昼夜光照变化，以及 7 种带独立作息与行为的岛屿动物。
- **AI 许愿开拓 + Blender 实时建模 + 自动视觉自检**：
  - 在迷雾边界按 `E`，或在全屏海图（`M`）中开启「创造模式」许愿开拓新岛。
  - **前置要求**：游戏内开拓要求已配置 **OpenAI 兼容 / Anthropic / Gemini** 模型且 **Blender 4.3+ CLI** 就绪（启动时自动检测或后台下载便携版）。
  - **按需建模与自检**：三层生成管线匹配 156 项预制模型库，由大模型自主决定是否调用 Blender 铸造自定义 GLB；造物完成后自动默认开启双视角 VLM 构图自检（纯文本模型自动跳过，无需手动开关）。
- **轻量界面与音频**：极简 HUD、全屏海图、翻页《旅人手册》、集中式设置弹窗与程序化五声音阶配乐。

---


## 目录结构

```text
.
├── package.json              # 根工作区配置与常用脚本
├── test.mjs                  # 统一测试脚本（npm test：服务端/造岛 + 本地小模型 + 预制模型库）
├── app/                      # 前端游戏应用（Three.js + React + TypeScript + Vite）
│   ├── public/
│   │   ├── models/           # 打包后的预制模型库（prefabs.glb / prefabs.json，共 156 项模型）
│   │   └── terrain/          # 出生岛地形网格与碰撞高度数据（birth.glb / birth_heights.bin）
│   ├── scripts/              # 开发启动与可选地形/Blender 导出脚本
│   └── src/
│       ├── game/             # 核心引擎：地形、群系、史莱姆、水体/深海、昼夜、野生动物 AI 等
│       ├── lib/              # 数学与渲染辅助：噪声、海图绘制与数学、书本卷边翻页计算等
│       └── ui/               # HUD、加载页、小地图、全屏海图、旅人手册、设置与 AI 配置弹窗
├── server/                   # 本地 Node.js 服务端
│   ├── index.mjs             # HTTP 接口（单端口托管 dev/prod、前置校验、Blender 自动安装、/api/*、/generated/*）
│   ├── ai.mjs                # OpenAI / Anthropic / Gemini 协议适配与安全校验
│   ├── region.mjs            # 分层区域规划、场景图生成、约束校验与 VLM 自检
│   ├── blender.mjs           # Blender CLI 自动探测与进程调度（附 Node 兜底）
│   ├── blender-real.py       # 无头 Blender bmesh 3D 建模与 GLB 导出脚本
│   ├── blender-builtin.mjs   # 零外部依赖的 Node 3D 建模兜底脚本
│   └── install-blender.mjs   # 便携版 Blender 4.3.2 多镜像自动下载与解压器
├── training/                 # 离线中文语义路由小模型组件（供直调/测试与回退使用，含 bge_model/ 与融合权重）
├── tools/blender/            # （运行期自动生成，不入库）自动下载的便携版 Blender 4.3.2
├── runtime/                  # （运行期自动生成，不入库）secrets.json 与生成的 GLB 模型
├── models/                   # 3D 预制模型源工程与打包脚本
│   ├── scripts/              # build-prefabs-glb.mjs（纯 Node 打包）、fetch-majo-assets.mjs
│   ├── blender/              # build_prefabs.py（可选 Blender 重建脚本）
│   ├── cc0/                  # 标准化 CC0 资产与索引
│   ├── majo_sculpt/          # 风格化雕刻源模型（含多级 LOD）
│   ├── majo_refined/         # 细分与 AO 烘焙源模型
│   ├── renders/              # build_report.json（模型校验脚本读取的构建清单）
│   └── prefabs.blend         # 可编辑预制模型 Blender 源工程
├── terrain/                  # 出生岛地形 Blender 源工程
│   ├── terrain.blend         # 出生岛地形可编辑工程
│   └── blender/              # build_terrain.py（高度采样与分块 GLB 导出）
└── docs/                     # 合并整理后的模块化设计提示词（00～08，含 MC 对比与 Phase 2 宇宙规划）
```

---

## 设计文档

合并整理后的模块化设计提示词保存在 [`docs/`](docs/) 目录下，总入口见 [`docs/00_总纲与路线图.md`](docs/00_总纲与路线图.md)（含 Phase 1 主世界与 Phase 2 宇宙规划），MC 地形与生物对比见 [`docs/07_MC对比与差距分析.md`](docs/07_MC对比与差距分析.md)，宇宙扩展完整规范见 [`docs/08_宇宙扩展规划与规范.md`](docs/08_宇宙扩展规划与规范.md)。
