# 迷雾群岛（Mist Isles）

基于 **Three.js + React + TypeScript** 与本地 **Node.js** 服务端构建的 3D 低多边形浮岛探索与创造游戏。

操控一只水滴史莱姆在浮岛与海底之间自由漫游；走到迷雾边界或打开海图许愿，即可由 **本地离线小模型** 或外部大模型规划新岛，并实时生成 3D 模型。

---

## 快速开始

### 环境要求

- **Node.js 22+**（或 Bun）
- 支持 **WebGL2** 的现代浏览器
- （可选）**Blender 4.3+**：仅在需要编辑 `.blend` 源工程或重建出生岛地形时使用，运行游戏与 AI 造岛不需要安装 Blender

### 安装与运行

在仓库根目录执行：

```bash
# 安装依赖（也可使用 bun install）
npm install

# 开发模式：单端口同时启动前端（热更新）与本地 API 服务（默认 :3000，被占用自动随机切换）
npm run dev
```

启动后访问终端提示的地址（默认 `http://localhost:3000`）即可进入游戏。

### 生产构建与启动

```bash
npm run build   # TypeScript 检查并打包前端到 app/dist
npm start       # 由 server/index.mjs 同时托管前端静态资源与 /api、/generated 接口
```

### 端口与 AI 配置

- 开发模式与生产模式均只需占用 **1 个端口**（默认监听 `127.0.0.1:3000`）；若端口已被占用，服务端会自动切换为一个随机可用端口并在终端打印实际地址。如需手动指定端口，可传入环境变量 `PORT`（或 `MIST_SERVER_PORT`）。
- 未配置外部大模型时，默认由内置本地三路融合小模型离线驱动许愿造岛；如需接入外部大模型，在游戏内按 `C` 打开设置页填写接口地址、模型名与 API Key（保存于本地未入库的 `runtime/secrets.json`）。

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
- **双引擎许愿造岛 + 内置 3D 建模**：
  - 在迷雾边界按 `E`，或在全屏海图（`M`）中开启「创造模式」直接许愿造岛。
  - **内置本地小模型**：已接入基于 `BGE-small-zh-v1.5 (INT8 ONNX)` 的本地三路融合语义路由小模型，**无需配置 API Key 即可完全离线解析中文愿望**（自动判定地貌、尺度、水体、地标与特征），外接大模型不可用时也会自动回退。
  - **外接大模型与内置建模**：同时支持 **OpenAI 兼容 / Anthropic / Gemini** 三类 API；三层生成管线自动匹配 156 项预制模型库，并通过内置 3D 建模器实时铸造自定义 GLB（无需安装 Blender）。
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
│   ├── index.mjs             # HTTP 接口（/api/status、/api/ai/*、/api/jobs/region、/generated/*）
│   ├── ai.mjs                # OpenAI / Anthropic / Gemini 协议适配与安全校验
│   ├── region.mjs            # 分层区域规划、本地小模型语义路由与约束校验
│   ├── blender.mjs           # 内置 3D 建模器进程调度
│   └── blender-builtin.mjs   # 零外部依赖的内置 3D GLB 模型生成器
├── training/                 # 本地三路融合小模型（bge_model/ 离线主干模型、融合权重与推理/训练脚本）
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
