# 外部 AI 读取课程资料

在 Windows 桌面版「API 设置 → 外部连接」选择客户端和课程，勾选最多 30 份资料，创建连接。复制片段并合入目标客户端配置，保留现有服务。重载 MCP，返回设置核对资料名称，只确认本人刚发起的配对。若目标客户端无法使用本机标准输入输出，可在右栏复制模式 B 提示词。

| 客户端 | 接入方式与实测边界 |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | TOML 的 mcp_servers。官方 Windows CLI 0.178.0-alpha.5 实测发现 7 个工具、查找、按页与标题读取。 |
| [OpenCode](https://opencode.ai/docs/mcp-servers/) | JSON 的 mcp 和 type=local。桌面版自带 CLI 2.0.32 在隔离目录实际启动桥，官方本机服务的 MCP 状态为 connected。单次 mcp list 曾显示空，未验证对话调用。 |
| [Antigravity](https://antigravity.google/docs/cli/mcp/) | 提供 mcp_config.json 片段，未在本机账户加载。 |
| [Claude Code](https://code.claude.com/docs/en/mcp) | 提供 mcpServers 片段，未验证 Claude 桌面版。 |
| [Kimi Code](https://moonshotai.github.io/kimi-cli/en/customization/mcp) | 提供 CLI stdio 配置，未验证网页或移动端。 |
| [WorkBuddy](https://www.workbuddy.cn/docs/cli/mcp) | 提供通用 stdio JSON，CLI 文档不能证明桌面版兼容，待实测。 |
| [Open Design](https://github.com/nexu-io/open-design) | 其 MCP 服务和外部 AI 客户端是不同角色。暂通过底层客户端或复制提示词使用，未启用直接配对。 |
| DeepSeek API | 保留 P4 的右栏 API 问答，独立于外部 MCP。 |

## 数据边界

桥接程序只读写 stdio 与固定前缀的 Windows 命名管道。复制配置仅含启动命令、参数与非秘密连接标识。每个新进程重新确认，客户端名称只作标签，不能验证发起者身份。仅在可信本机使用。调用上限 100 次、时限 15 分钟。暂停断开会话，恢复后需重连。撤销、退出登录、锁屏、休眠或关闭应用使授权失效，重新创建需更新客户端片段。调用记录仅在当前运行期间保留最近 100 条，不记录问题和原文。

每次读库校验课程、版本、回收状态。排除试卷分类及题库接口，但不会自动识别普通笔记里的答案和个人信息。只授权愿意交给外部模型的资料。搜索按已索引切片匹配，标题读取只支持唯一 ATX 标题。当前页需单独授权，不返回鼠标选区。外部客户端已有的本机权限不受此桥控制。

## 验收与回退

- pytest 33 项，Vitest 25 项，Electron 编译、PyInstaller 两个程序、Windows x64 目录包通过。
- 隔离登录、合成资料、临时客户端目录。授权前拒绝，授权后仅显示指定笔记。另一路 stdio 单独授权，只看到第二份笔记。撤销第一路不影响第二路，退出登录后第二路也拒绝。没有修改用户客户端配置。未实测系统锁屏、超时、NSIS 升级。
- 回退时撤销所有连接、移除外部配置中本工具的片段。无数据库结构变化，关闭应用后可使用 f960b45 对应版本。
