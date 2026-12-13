# 霓虹贪吃蛇 · NEON SNAKE

![霓虹贪吃蛇封面](./cover.png)

**▶ 在线试玩：<https://lijiaxin9527.github.io/neon-snake/>**

**▶ 离线单文件版：[`offline.html`](./offline.html)** —— 全部 CSS/JS 内联，双击就能玩，不需要服务器。

用 OpenGame Studio 自带的开源代码搭出来的经典贪吃蛇小游戏。

- 棋盘 17 × 23，固定 30 Hz 确定性规则
- 滑动 / 方向键 / WASD 转向，空格或 P 暂停，R 重开
- 绿色光点 +10 变长；每吃 4 个苹果出现一个金色光点，+30，8 秒后消失
- 分数到 150 通关，之后可以「继续挑战」进入无尽模式
- 最高分走 OpenGame SDK 存储（`storage.getJson/setJson`），没有 SDK 时回落到 localStorage

## 抄了哪些 OpenGame 代码

| 来源 | 用途 |
|---|---|
| `templates/game-kits/arcade-2d/logic.js` | 规则模块的接口约定：`meta / setup / validateAction / applyAction / isGameOver / viewFor` + `referenceRoute / summarize`，让 Studio 的确定性模拟器能直接跑 |
| `templates/game-kits/arcade-2d/client.js` | 固定步长循环 + 亚帧插值、`window.__omGame` 测试钩子、SDK 生命周期（ready / gameplayStart / gameplayStop）、合成音效写法 |
| `templates/game-kits/arcade-2d/kits/OneHandInput.js` | 触屏滑动识别（`onSwipe`）+ 点击（`onTap`） |
| `templates/games/xhu8jgxommyetduju0kri1-sv/src/sdk.js` | 宿主音频/暂停回调、云端存档的异步 hydrate 与回落策略 |

规则、渲染、粒子与关卡节奏都是为本作新写的；`provenance.json` 里记了引用路径。

## 文件

```
index.html          页面骨架 + HUD + 三张卡（开始 / 暂停 / 结算）
style.css           霓虹界面样式
logic.js            规则引擎（无 import、无 Math.random，供模拟器复用）
src/client.js       渲染、输入、音效、SDK 接线、自测
kits/OneHandInput.js 触屏手势
```

## 调参

所有手感参数都在 `logic.js` 的 `config` 里：

- `stepsPerMove: [6, 3]` — 起步 ~5 格/秒，最快 ~10 格/秒
- `rampSegments: 24` — 长到 24 节时到达最快
- `score` / `goldEvery` / `goldTicks` — 计分与金色光点的频率、存活时间
- `winScore: 150` — 首通分数

## 验证状态

| 检查 | 结果 |
|---|---|
| Studio `validate` | ✅ 通过，无 error，已识别 `hasLogicModule` |
| Studio `simulate`（参考路线） | ✅ 999 tick 拿到 150 分通关（14 节） |
| Studio `simulate`（空转） | ✅ 98 tick 撞墙失败 |
| 无头 Chromium 自测 | ✅ 5/5：吃食计分、撞墙、咬自己、禁反向、金苹果与通关 |
| 真实按键 | ✅ ArrowUp → `up`，ArrowLeft → `left` |
| 死亡与结算 | ✅ 结算卡显示「撞墙了」/ 得分 / 最高分 |
| 暂停 / 继续 | ✅ 暂停卡出现，继续后 tick 继续推进 |
| 像素级渲染 | ✅ 蛇头格 (76,255,184)、食物格亮、空格暗 |
| 帧率 | ✅ 51–61 fps（430×932 @2x 软件渲染） |
| 控制台错误 | ✅ 0 条 |

封面见 `cover.png`。

## 本地跑

```bash
python3 -m http.server 8080     # 在项目目录里
# 浏览器打开 http://127.0.0.1:8080/
```

或用 Studio：`opengame` 启动后访问 <http://127.0.0.1:4173>，项目列表里的「霓虹贪吃蛇」。

## 许可

代码以 **Apache-2.0** 发布，见 [LICENSE](./LICENSE)。其中 `kits/OneHandInput.js` 原样来自 OpenGame / OpenMotion，规则模块接口与固定步长循环参考其 `arcade-2d` 底盘，版权与改动说明见 [NOTICE](./NOTICE)。
