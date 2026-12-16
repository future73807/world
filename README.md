# 迷雾群岛（Mist Isles）

浏览器全屏 3D 风格化低多边形开放世界浮岛探索与创造游戏，基于 **Three.js + React + TypeScript** 与本地 **Node.js** 服务端构建。

玩家操控一只半透明果冻水滴史莱姆，在由 13 种连续气候群系构成的浮岛与海底世界中自由探索；走到迷雾边界或打开全屏海图，可以许下愿望让 AI 规划新地块，并由内置 3D 建模管线实时生成全新模型。

---

## 核心特性

- **连续气候地形与 13 种群系**：以 `40 BU × 40 BU` 地块组织的连续气候场，涵盖草甸、森林、雨林、高地、雪原、冰川、苔原、沙漠、恶地、沼泽、火山、海滩与海洋；出生岛地形由 Blender 工程导出并预采碰撞高度，地块边界无缝融合。
- **水滴史莱姆与自由第三人称控制**：定制穹体几何、弹簧挤压/拉伸形变与坡面贴合；支持移动、跳跃、冲刺、游泳与深潜；第三人称相机具备 360° 环视、滚轮缩放、地形避障与逐实例遮挡虚化。
- **深海海底生态**：按住左 `Ctrl` 潜入海底、`Space` 上浮，探索海带林、发光海葵、巨型珍珠贝、绕礁游动并躲避玩家的鱼群、发光水母、巡游蝠鲼、体积阳光光束与海底气泡口。
- **动态昼夜与野生动物 AI**：24 小时连续昼夜循环（日月光源切换、星空、天空/海面/云雾联动色板）；7 种岛屿动物（鹿、狐狸、刺猬、猫、鸡、牛、青蛙）具备独立状态机（待机/漫步/奔跑/进食/睡眠/惊逃）、昼夜作息与避障导航。
- **AI 许愿开拓与内置 3D 建模器**：
  - 面向未开拓海域按 `E`，或在全屏海图（`M`）中开启「创造模式」直接点击造岛。
  - 服务端采用三层生成流水线（地形规划 → 匹配 156 项预制模型库 → 调用 `server/blender-builtin.mjs` 动态生成自定义 GLB），无需本机安装 Blender。
  - 支持 **OpenAI 兼容 / Anthropic / Gemini** 三类 API 格式，可配置思考模式与上下文长度；API Key 仅保存在未入库的 `runtime/secrets.json`（或环境变量 `AI_API_KEY`），服务端仅监听 `127.0.0.1`；未配置 Key 时自动降级为本地确定性配方。
- **游戏 UI 与环境音频**：云团散开式实时加载页、极简半透明 HUD、支持缩放/平移/造岛的全屏海图、带 60fps 卷边翻页与矢量插画的《旅人手册》、集中式设置与 AI 配置弹窗，以及程序化五声音阶背景音乐。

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

# 开发模式：同时启动前端 Vite（默认 :3000）与本地 API 服务端（默认 :8787）
npm run dev
```

启动后访问 `http://localhost:3000` 即可进入游戏。

### 生产构建与启动

```bash
npm run build   # TypeScript 检查并打包前端到 app/dist
npm start       # 由 server/index.mjs 同时托管前端静态资源与 /api、/generated 接口
```

### 端口与 AI 配置

- 游戏前端默认运行在 `:3000`，本地后端默认监听 `127.0.0.1:8787`；如需更改端口，可在启动命令前传入环境变量 `PORT`（前端）或 `MIST_SERVER_PORT` / `API_PORT`（后端）。
- AI 接口地址、模型名与 API Key 直接在游戏内按 `C` 打开设置页填写，保存于本地 `runtime/secrets.json`（不入库）。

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

## 目录结构

```text
.
├── package.json              # 根工作区配置与常用脚本
├── app/                      # 前端游戏应用（Three.js + React + TypeScript + Vite）
│   ├── public/
│   │   ├── models/           # 打包后的预制模型库（prefabs.glb / prefabs.json，共 156 项模型）
│   │   └── terrain/          # 出生岛地形网格与碰撞高度数据（birth.glb / birth_heights.bin）
│   ├── scripts/              # 开发启动、模型校验、地形导出与分析脚本
│   └── src/
│       ├── game/             # 核心引擎：地形、群系、史莱姆、水体/深海、昼夜、野生动物 AI 等
│       ├── lib/              # 数学与渲染辅助：噪声、海图绘制与数学、书本卷边翻页计算等
│       └── ui/               # HUD、加载页、小地图、全屏海图、旅人手册、设置与 AI 配置弹窗
├── server/                   # 本地 Node.js 服务端
│   ├── index.mjs             # HTTP 接口（/api/status、/api/ai/*、/api/jobs/region、/generated/*）
│   ├── ai.mjs                # OpenAI / Anthropic / Gemini 协议适配与安全校验
│   ├── region.mjs            # 分层区域规划、尺度判断与约束校验
│   ├── blender.mjs           # 内置 3D 建模器进程调度
│   ├── blender-builtin.mjs   # 零外部依赖的内置 3D GLB 模型生成器
│   ├── mock-llm.mjs          # 无 Key 调试用的本地模拟大模型端点
│   └── server.test.mjs       # 服务端与区域生成单元测试
├── models/                   # 3D 预制模型源工程与 Node 打包管线
│   ├── scripts/              # build-prefabs-glb.mjs（纯 Node 打包）、fetch-majo-assets.mjs、prefabs.test.mjs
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

## 常用脚本与测试

### 根目录命令

| 命令 | 说明 |
|---|---|
| `npm run dev` | 同时启动前端开发服务器与本地后端 |
| `npm run build` | 类型检查并构建前端生产包 |
| `npm start` | 启动生产服务（托管 `app/dist` 与 API） |
| `npm run typecheck` | 运行 TypeScript 严格类型检查（`tsc -b`） |

### 资产管线命令（在 `app/` 下或配合 `--workspace=mist-isles` 执行）

| 命令 | 说明 |
|---|---|
| `npm run assets:pack --workspace=mist-isles` | 使用纯 Node.js 脚本将 `models/` 打包为 `app/public/models/prefabs.glb` 与 `prefabs.json` |
| `npm run assets:validate --workspace=mist-isles` | 校验模型库完整性（156 项模型、顶点色、LOD、碰撞与接地） |
| `npm run assets:prefabs --workspace=mist-isles` | 调用 Blender 重建风格化预制模型 |
| `npm run assets:terrain --workspace=mist-isles` | 导出出生岛高度并在 Blender 中重建与导出地形 |
| `npm run assets:terrain:export --workspace=mist-isles` | 仅重新导出手动编辑后的 `terrain/terrain.blend` |
| `npm run assets:gui --workspace=mist-isles` | 在 Blender 窗口中打开 `models/prefabs.blend` |
| `npm run world:analyze --workspace=mist-isles` | 统计出生岛各地块陆地占比与海拔范围 |

### 校验与离线调试

```bash
# 校验预制模型库（GLB、清单、LOD、法线与接地）
node app/scripts/validate-prefabs.mjs
node --test models/scripts/prefabs.test.mjs

# 运行服务端单元测试
node --test server/server.test.mjs

# 无真实 API Key 时启动本地模拟模型端点（http://127.0.0.1:18080/v1）
node server/mock-llm.mjs
```

---

## 设计文档

合并整理后的模块化设计提示词保存在 [`docs/`](docs/) 目录下，总入口见 [`docs/00_总纲与路线图.md`](docs/00_总纲与路线图.md)（含 Phase 1 主世界与 Phase 2 宇宙规划），MC 地形与生物对比见 [`docs/07_MC对比与差距分析.md`](docs/07_MC对比与差距分析.md)，宇宙扩展完整规范见 [`docs/08_宇宙扩展规划与规范.md`](docs/08_宇宙扩展规划与规范.md)。
