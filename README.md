# Web Agent

用网页版 DeepSeek / Gemini 驱动本机编程循环，不接 API Key，不按 token 付费。

[![License](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/Version-V1.2.0-blue.svg)](package.json)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?logo=windows&logoColor=white)](#环境要求)
[![UI](https://img.shields.io/badge/UI-Vue%203-42b883?logo=vuedotjs&logoColor=white)](ui/src/App.vue)

Web Agent 不转发请求，也不是反向代理。它会自己启动一个独立的 Edge / Chrome 窗口，打开 `chat.deepseek.com` 或 `gemini.google.com`，通过 CDP 把提示词填进网页版 AI 的输入框、读取回答；回答里如果有工具调用，就交给本地执行，再把结果贴回去，直到模型不再调用工具为止。

> DeepSeek 和 Gemini 的规定里都明文禁止 CDP 和反代，一般认为 CDP 的封号概率比反代低不少。这不是官方支持的使用方式，使用前请自行判断风险。

## 功能

- **网页端**：支持 DeepSeek 和 Gemini，运行中可在侧栏切换。
- **浏览器**：支持 Edge 和 Chrome，各用独立的 profile，不影响你平时的浏览器；运行中也可切换。
- **工具**：`shell`、`read`、`write`、`edit`、`list`、`grep`、`fetch`、`ask`，一轮可以调用多个。
- **安全边界**：文件访问限制在工作区，危险命令默认审批，可选影子 Git 快照。
- **界面**：独立的 WebView2 窗口，通过本地 HTTP + SSE 通信，只绑 `127.0.0.1`，接口带随机令牌鉴权。
- **发布**：提供轻量 exe（不到 1 MB，依赖系统已装的 Node.js 22+），也可以直接跑源码。

## 环境要求

- Windows 10/11。Linux 版本还没做。
- Node.js 22 或更新（用到内置 `WebSocket` 和 `fetch`）。
- Edge 或 Chrome。界面窗口需要 WebView2 Runtime，Windows 10/11 一般自带。
- 一个能登录 DeepSeek 或 Gemini 的账号。

## 快速开始

### 方式一：下载 exe

到 [Releases](https://github.com/mi20st11/Web-Agent/releases) 下载 `Web Agent.exe`，双击运行即可（需要本机已装 Node.js 22+）。

首次启动会打开两个窗口：

1. **网页版 AI（DeepSeek / Gemini）**：在这里登录一次。登录态存在 `~/.web-agent/browser-profile`（Chrome 是 `~/.web-agent/chrome-profile`）。
2. **Web Agent**：选工程目录、看对话和工具调用。

以后启动直接可用。

### 方式二：从源码运行

```bash
git clone https://github.com/mi20st11/Web-Agent.git
cd Web-Agent
npm install
npm run build:ui
npm start
```

启动参数跟在后面即可，例如：

```bash
node web-agent.mjs --workspace "D:\project"
```

输入要在 **Web Agent 界面里** 输入，它会自动填到网页版 AI 的输入框。

## 使用

### 界面

- **工作区**：选工程目录、打开最近工程、在文件管理器里打开当前目录。
- **运行设置**：切换网页端和浏览器、开关 Git 快照、是否自动批准危险命令、设置最大工具步数、选择提示词对应的系统。
- **会话区**：发送消息、处理危险命令审批、查看每次工具调用和输出。

### 切换浏览器

侧栏「运行设置」里的浏览器下拉框可在 Edge 和 Chrome 之间切换。切换会关闭当前浏览器、用另一个浏览器的独立 profile 重新连接；界面窗口不受影响。用 `--profile` 或 `--cdp` 启动时不能运行时切换。第一次切到某个浏览器要登录一次。

Chrome 136 以后不允许默认 profile 开调试端口，所以程序用的是隔离 profile。登录态保存在隔离 profile 里，之后会一直记住。

### 切换网页端

侧栏「运行设置」里的「网页端」下拉框可在 DeepSeek 和 Gemini 之间切换。当前对话窗口会直接导航到另一个站点，不用重开浏览器；没登录会提示「还没登录」，登录一次就会记住。选择记在 `~/.web-agent/config.json`。

用 `--url`、`--match` 或 `--cdp` 启动时不能切换网页端。

### 退出

界面窗口就是主窗口：关闭它等于退出，会同时停掉本地服务和本次启动的浏览器；加 `--keep-browser` 可保留浏览器。如果启动时加了 `--no-window`，程序会打印界面地址，手动打开即可。

### 单实例

同一时间只跑一个实例。重复启动会把已有界面叫到前面；要并行请加 `--force`。

### 自定义指令

默认提示词在 `src/prompt.mjs`。想给某个工程加补充要求，可以写 `<工作区>/.web-agent/instructions.md`。首次使用（或内容变化）时会弹窗请你确认信任；确认后作为「工程自定义指令」追加在内置纪律后面，不能覆盖安全约束。程序不会替你创建这个文件。

## 工具

模型通过代码块调用工具，一轮可以调用多个：

````text
```tool
write {"path":"src/hello.js"}
export const hello = () => 'hi';
```
````

| 工具 | 作用 |
| --- | --- |
| `shell` | 在工作区跑命令。Windows 用 PowerShell，其它平台用 bash |
| `read` | 读文本文件，支持 `offset` / `limit` |
| `write` | 整文件写入 |
| `edit` | 用 `<<<<<<< SEARCH` / `=======` / `>>>>>>> REPLACE` 块做精确替换 |
| `list` | 列目录树 |
| `grep` | 在工作区按正则搜内容（支持 `path` / `glob` / `limit`） |
| `fetch` | 抓 http(s) 页面，HTML 转文本 |
| `ask` | 反过来问用户一个问题 |

首行是工具名和可选的一行 JSON 参数，其余是正文。解析器还认两种写法：围栏直接写工具名（正文就是命令），或者没有块标签但首行正好是工具名。普通代码块不会执行。

## 安全边界

- 文件工具只能访问工作区。路径先 realpath 再判断，`..` 和符号链接逃逸会被拒绝。
- 危险命令默认弹审批：递归删除、格式化、改注册表、`git reset --hard` 之类。也可以在审批框里勾选本次会话放行该类命令，或用 `--auto` 全部自动批准。拒绝后模型会收到结果，自己换办法。
- shell 工具会把常见凭据类环境变量（`*_API_KEY`、`TOKEN`、`SECRET`、`PASSWORD` 等）过滤掉，不传给子进程。
- 工具输出超过 8000 字符会截断，全文落在 `~/.web-agent/workspaces/<目录名-短哈希>/out/` 里。
- `fetch` 只支持 http(s)，会拦截内网和回环地址并防止 DNS rebinding。
- 网页内容按不可信数据处理。
- Git 快照、完整输出和调用记录都在 `~/.web-agent/workspaces/<目录名-短哈希>/`，不动工程目录里自己的 `.git`。
- 本地服务只绑 `127.0.0.1`，接口带随机令牌；未鉴权的 `/api/health` 不返回浏览器 profile 路径。

它能让网页版 AI 在你机器上跑命令。别把不想被读到的密钥放进工作区。

### Git 快照

快照功能默认关闭，可在「运行设置」里打开（需要本机装有 Git）。打开后，模型每次动手改文件前，程序会在一个影子仓库里存一次快照；在回答下面可以把它恢复到那条回答之前。快照仓库和工程目录分开，不会在项目里多出一个 `.git`。

恢复前会先自动存一份当前状态的快照（before restore），之后还能找回。

## 命令行参数

| 参数 | 说明 |
| --- | --- |
| `-w, --workspace <dir>` | 工程目录。不给就用上次的，没有就在界面里选 |
| `--port <n>` | 界面端口，默认随机 |
| `--site <deepseek\|gemini>` | 选网页端，默认 DeepSeek；会记住上次的选择 |
| `--browser <edge\|chrome>` | 选浏览器，默认 Edge；也可以给浏览器可执行文件路径 |
| `--profile <dir>` | 换一个浏览器 profile 目录 |
| `--auto` | 自动批准危险命令。默认关闭，会停下来问你 |
| `--max-steps <n>` | 一轮任务最多执行多少步工具调用，默认 30 |
| `--no-window` | 不自动打开界面窗口，只打印地址 |
| `--force` | 忽略单实例检查，再开一个独立实例 |
| `--keep-browser` | 退出时保留浏览器窗口 |
| `--no-recover` | 兼容旧参数；浏览器被关掉后本来就不会自动重开 |
| `--headless` | 无头浏览器，仅调试用 |
| `--cdp <port>` | 接入已经开着调试端口的浏览器，不自己启动 |
| `--url <url>` | 覆盖站点地址，测试用 |
| `--match <substr>` | 用 URL 片段找页面，测试用 |
| `--version` | 打印版本号 |
| `-h, --help` | 显示全部参数 |

可用环境变量：

- `WEB_AGENT_BROWSER`：指定浏览器可执行文件的完整路径。
- `WEB_AGENT_STATE_DIR`：改变工程状态文件（快照、输出、调用记录）的根目录，默认 `~/.web-agent/workspaces`。
- `WEB_AGENT_DEBUG`：启动失败时打印错误堆栈。

## 数据目录

运行数据都在 `~/.web-agent/` 下：

- `config.json`：上次的浏览器、网页端、工作区、Git 快照开关等。
- `browser-profile/`、`chrome-profile/`：两个浏览器各自的登录态。
- `app.log`：运行日志，超过 2 MB 会滚动成 `app.log.1`。
- `workspaces/<目录名-短哈希>/`：该工程的 Git 快照、调用日志、完整工具输出。

`~/.web-agent/workspaces/` 随时可以整个删掉，只丢快照和调用记录。

## 测试

```bash
npm run test:unit # 只跑不启浏览器的部分
npm test          # 再加上真实 CDP 端到端
```

`npm run test:unit` 跑 8 个测试文件，覆盖工具协议、路径策略、shell、Git 快照、提示词和站点续接等。`npm test` 会再跑 2 条端到端链路，开一个无头浏览器对着 `test/mock-deepseek.html` 跑完「解析工具 → 写文件 → 回传结果」和「危险命令被拒绝」。端到端需要本机有 Edge / Chrome。

## 构建

```bash
npm run build:ui   # Vue 界面 → ui/dist
npm run build:exe  # 打包 → build/Web Agent.exe（不到 1 MB，需要系统 Node.js 22+）
```

`build:exe` 会把 `web-agent.mjs`、`src/`、`ui/dist` 和 WebView2 界面宿主一起打包进 exe，并顺带重编界面宿主。所以改完源码要重新执行 `npm run build:ui && npm run build:exe`，否则 exe 和源码就对不上了。exe 不发到仓库，只放在 Releases。

`npm run build:host` 只重编 WebView2 界面宿主，单独调试界面时用。

`一键打包.bat`（`npm run pack:md`）是另一件事：用 repomix 把整个项目打成一个 Markdown（`打包输出/Web-Agent.md`），方便丢给网页版模型当上下文。第一次运行会下载 repomix。

## 目录

```text
web-agent.mjs        入口：参数、启动浏览器、起本地服务
src/
  cdp.mjs            CDP 客户端（Node 内置 WebSocket）
  browser.mjs        找浏览器、启动、连页面、切换
  site.mjs           对话页公共流程 + DeepSeek 适配
  gemini.mjs         Gemini 页面适配
  agent.mjs          任务循环、审批、时间线、切换工作区
  tools.mjs          八个工具
  protocol.mjs       工具块解析与结果格式化
  policy.mjs         工作区边界、危险命令
  exec.mjs           shell 执行
  git.mjs            影子 Git 仓库：动手前存底、按快照恢复
  server.mjs         本地 HTTP 与 SSE
  prompt.mjs         系统提示词
  config.mjs         选择记忆、状态目录
  env.mjs            检测系统、shell、Python 等本机环境
  pick.mjs           原生文件夹选择框（Windows）
  log.mjs            运行日志
  grep-worker.mjs    grep 正则匹配的 worker 线程
ui/
  src/               Vue 3 界面源码
  dist/              构建产物（npm run build:ui 生成）
test/                单元测试和端到端
build/               exe 与 WebView2 界面宿主的构建脚本
一键打包.bat          把整个项目打成一份 Markdown（repomix），输出到 打包输出/Web-Agent.md
```

## 已知限制

- 依赖网页的 DOM，站点改版可能让发送或提取失效。DeepSeek 的选择器在 `src/site.mjs`，Gemini 的在 `src/gemini.mjs`，站点更新后可能需要跟进修改。
- 一次只跑一个任务。
- 浏览器窗口被关掉后不会自动重开；点界面上的「打开对话窗口」重新连接。
- Edge 登录微软账号后，同步可能把「阻止所有 Cookie」带到专用 profile，导致网页白屏。启动参数带了 `--disable-sync`；仍然白屏就删掉 profile 目录重新登录。
- 目前只支持 Windows 10/11。

## 灵感来源

最早是蹲厕所时想到的。做到一半刷抖音，发现已经有人做了同样的事并传到了 GitHub：[YaoGaoChaoLe/EAgent](https://github.com/YaoGaoChaoLe/EAgent)。我看了看，思路和我的差不多，但那位老师做得更好，于是借鉴他的思路重新做了这一版。前后用了九千万 token 左右；DSH 加了几个省 token 的插件，加上用的是中转站的 DeepSeek V4.1，花了将近三块钱。

## 写在最后

网页版 AI 肯定比不过 API，这点没什么好争的。不过对钱包空空的学生来说，它还是挺有用的。

以后有时间会继续加功能，平时要上学，更新慢，见谅。

- 博客：<https://blog.wumist.top>
- 邮箱：<w2274194310@outlook.com>
- 问题反馈：[GitHub Issues](https://github.com/mi20st11/Web-Agent/issues)

## 许可证

本项目以 GNU AGPL v3.0 发布，全文见 [LICENSE](LICENSE)。任何人都可以复制和分发原样副本；修改后再分发需要遵守 AGPL-3.0 的开源要求。

界面里的第三方素材（鲸鱼娘看板娘序列帧）与许可证说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
