# DS Bot 鸿蒙版移植方案（HarmonyOS NEXT / 纯血鸿蒙）

> 基线：本仓库 `origin/main` `bce851a`（v0.2.6，2026-12-05 拉取）的手机端为 React Native + Expo 客户端，协议 `@ds-bot/mobile-sdk` v1。
> 用户实际运行的电脑端是官方 **DS Bot 0.4.7**（`wss://relay.dsbot.app/v1/link` 中继＋Noise 加密＋RPC），与本仓库的 `/mobile/v1` 直连协议**不兼容**。因此默认页 `RelayIndex` 走 0.4.7 中继兼容层；旧 `/mobile/v1` 页面 `Index` 保留但不再是入口。
> 目标：在保留 protocol v1 的前提下，把手机端功能逐步移植为 ArkTS / ArkUI Stage 原生应用，可安装在 Mate70 Pro 等 HarmonyOS NEXT 设备。
> 约束：Bot/模型/工具/团队数据仍运行在用户的 DSH 主机；手机只做连接与呈现。不改变 Harness，不替代现有 Android/iOS 客户端。

## 技术路线

- 语言/框架：ArkTS + ArkUI 声明式 UI，Stage 模型（EntryAbility）。
- HTTP：`@kit.RemoteCommunicationKit`（rcp），默认禁用重定向；HTTPS 必选。
- 长连接：`@kit.NetworkKit` webSocket，用于 `/mobile/v1/events` 流式事件。
- 本地证书固定（TLS pin）：`rcp` 自定义 TLS 校验 / 安全传输，对应手机端 `DSBotLocalTLS` 原生模块。
- 持久化：设备凭据必须经过 HUKS 加密后存储；preferences 仅作为密文和普通缓存的持久层。单独使用 preferences 不等于安全存储。凭据绑定 serverId + serverUrl + tlsPin。
- 分层：
  - `network/`：`Types` + `Protocol`（纯函数）+ `MobileClient`（完整协议客户端）+ `TransportKit`（rcp/ws 适配）。
  - `logic/`：消息合并、提交状态机、工具结果、Markdown、导出、视图等（从 `apps/mobile/src/logic` 移植）。
  - `model/`：TeamState、Bot/Room/Conversation/Message 数据模型。
  - `components/`：可复用 UI（消息气泡、头像、Markdown、工具卡、审批卡等）。
  - `pages/`：配对、会话、聊天、团队、设置、创建等页面。

## 功能阶段（对齐 `apps/mobile/README.md`）

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| 0 | 拉取最新代码、备份、协议核对；确认电脑端为 0.4.7 中继协议 | 完成 |
| R1 | 中继协议：Noise IK 加密、WSS 传输、RPC、扫码/粘贴配对、HUKS 身份与未决消息、重连 | 完成（隔离互通 146 项测试通过，原生构建+签名通过） |
| R2 | 默认页 `RelayIndex`：扫码/粘贴配对、Bot/群列表、历史、发送（稳定 requestId 去重）、重试、停止 | 已完成，待 Mate70 Pro 真机验收 |
| R3 | 新版协议下的审批、提问、视图、记忆、任务、用量、设置、团队管理、附件、语音、通知 | 部分完成：设置、团队管理、用量、连接器、记忆、定时任务已实现（见 `FEATURE_PARITY.md:43-50`）；审批、提问、视图、附件、语音、通知、桌面浏览器、插件安装仍未实现。旧 `Index`/`HostPanels` 属旧 `/mobile/v1` 协议，不能用于当前电脑 |
| 7 | 中文本地化、主题、字体缩放、无障碍、真机验收 | 部分（页面中文；真机待验收） |

## 与电脑端 0.4.7 的对应关系

- 电脑端 DS Bot 0.4.7 在 **设置 → 连接 → 手机 → 显示二维码** 生成 `dsbot://pair?...` 链接，其中 `server` 是 `wss://relay.dsbot.app/v1/link`，`host`/`key` 是电脑身份与公钥，`code` 是短期配对码。
- 手机默认页 `RelayIndex` 用系统 ScanKit 扫码或粘贴该链接；`parsePhoneOffer` 校验 `wss:`、`deviceIdFor(hostKey) === host`，并拒绝浏览器链接。
- `RelayConnection` 用 `RelayTransport → SecureTransport(Noise IK) → RpcClient` 与电脑建立端到端加密通道；业务端点沿用 0.4.7 的 `bot` RPC（`hello`/`state`/`chat`/`room-chat`/`send`/`stop-chat` 等）。
- 加密算法直接复用官方 `link` 包快照 `vendor/ds-bot-link-v047`（Apache-2.0，见 `NOTICE`），只把随机数、编码、WebSocket 换成鸿蒙实现（`relay/NativeRuntime.ts`、`relay/NativeRelaySocket.ts`）。
- 发送：电脑端 0.4.7 用 `requestId` 做 durable 去重，而不是旧版 `/submissions` 回执端点；手机保留原 `requestId` 重试，绝不另建新消息。

## 安全不变式（必须保持）

1. HTTPS 必选；开发用 HTTP 仅限 loopback，且仅用于非生产构建。
2. 主机身份（serverId）+ 配对二维码固定公钥（tlsPin）双重校验；凭据绑定 serverUrl/tlsPin，不匹配则拒绝使用。
3. 认证前先验 `/info` 身份，绝不在验明前发送凭据。
4. `requestId` 生成一次并保留；重发先查回执，仅在明确 404 时重发。
5. 拒收保留草稿；未决提交期间禁止新发与切换会话。
6. 不禁用证书校验；重定向一律拒绝。

## 验证方式

- 纯逻辑与协议层：`node --test`（Node 22.18+，`stripTypeScriptTypes` 去掉 ArkTS 类型后 mock kit 运行）。
- 原生工程：DevEco Studio 执行 `assembleHap` / `CompileArkTS`（需 HarmonyOS SDK 6.1.1 / API 24）。
- 本机工具链：已确认 `D:\program files\Huawei\DevEco Studio` 存在，使用其中 SDK 与 hvigor 做原生编译。此前仅检查常见路径得出的“无 SDK”判断已更正。
- 真机：安装需用户自己的签名证书和配对的设备；原生编译成功也不等于完成签名安装或真机验收。
- 说明：mock 测试不覆盖真实证书、系统生命周期、键盘与设备安装；这些仍需真机验证。

## 相关文件

- 手机端源码：`apps/mobile/src/`（约 45 万字节）
- 协议 SDK：`packages/mobile-sdk/index.js`（548 行）、`index.d.ts`
- 现有鸿蒙预览：`apps/harmonyos/`（本目录）
- 备份：`D:\deepseekbot_ws\ds-bot-app-backup-20261205-100727`
