<!-- @author houjinbao -->
# MyBatis Live Log

[OpenIDEA](https://github.com/l0ng-ai/openidea) 的 MyBatis 实时 SQL 工具窗口，作者 [Hlmove](https://github.com/Hlmove)。插件从 Run 和 Debug 控制台读取 MyBatis 或 MyBatis-Plus 输出，把参数填入 SQL 模板，方便排查重复查询、核对参数和统计一次请求产生的 SQL 数量。

## 安装和使用

1. 使用支持插件 API 1.23 的 OpenIDEA，例如 0.1.60。可在插件市场搜索 **MyBatis Live Log**，或在 [Releases](https://github.com/Hlmove/openidea-mybatis-live-log/releases) 下载 `.oiplugin`，通过 **设置 → 插件 → 齿轮 → 从插件包文件安装** 导入。
2. 允许 `run.output` 权限，在受信任的项目中打开 **工具 → MyBatis Live Log · 查看实时 SQL**。
3. 在插件启用后通过 **Run** 或 **Debug** 启动应用。若应用已启动，请重新运行。插件不读取终端、历史控制台或磁盘上的日志。
4. 触发一次 Mapper 查询。应用需要在同一输出流打印 `Preparing:` 和 `Parameters:`，例如下面两行。

```text
==>  Preparing: SELECT id, name FROM users WHERE id = ? AND active = ?
==> Parameters: 42(Long), true(Boolean)
```

面板会显示还原后的语句。

```sql
SELECT id, name FROM users WHERE id = 42 AND active = TRUE
```

如果没有这两行，请检查应用的 MyBatis 日志实现和 Mapper 日志级别。使用 Spring Boot 和 SLF4J 时，可在本地开发环境把对应 Mapper 包的日志级别设为 `DEBUG`。日志可能包含个人信息或业务参数，请谨慎选择开启范围。

## 统计查询次数

调用接口前点击 **重置计数**。旧记录保留，新一轮从 1 开始编号。每对匹配的日志计一次，重复 SQL 分别计数。**清空** 会移除全部轮次、草稿和筛选条件并将计数归零。**暂停** 期间的日志会跳过，恢复后不补录。

如果有定时任务或并发请求，可以按 SQL 类型筛选，再搜索 Mapper、线程名或 SQL 片段。顶部显示本轮总数，底部显示本轮和全部历史的匹配数。统计依据是控制台中能配对的日志，无法自动判断 Java 方法边界或数据库是否提交成功。

## 核对和修改参数

右侧可以修改 SQL、切换分行、恢复原文。点击 **选中 SQL** 后按 `Ctrl+C` 或 `⌘C` 复制。草稿随记录保留，编辑时新日志不会覆盖当前内容。筛选、列表和统计始终使用原始日志。

插件按运行实例、输出流及可用的线程和 Mapper 标识匹配。日志缺失、截断或并发输出无法区分时，可能跳过记录。参数数量不符或类型无法还原时，面板显示模板和提示。还原结果用于调试，执行前请核对数据库方言、转义和参数类型。

## 权限与数据

唯一申请的权限 `run.output` 用于接收受信任项目中 Run 和 Debug 的标准输出及错误输出，以便从中识别 MyBatis 日志。插件在本机内存中处理日志，不联网、不执行 SQL、不写入项目文件，也不自动读取剪贴板。面板历史没有固定条数上限，长时间大量输出会增加内存占用。可以主动清空，面板重新加载或 IDE 退出后不保留草稿和记录。

## 从源码构建

使用支持 Rust 2024 的工具链、`wasm32-wasip2` 目标和 [OpenIDEA 插件 CLI](https://openidea.sh/zh/plugins/quickstart)。本仓库已经包含对应的 SDK 源码。以下命令在仓库根目录执行。

```sh
rustup target add wasm32-wasip2
openidea-plugin build
openidea-plugin pack .
openidea-plugin check hlmove.mybatis-live-log-1.2.0.oiplugin
```

Windows 本地开发也可用 PowerShell 7 执行 `./build.ps1` 生成未签名的安装包。SQL 解析用例可通过 `node tests/sql.test.js` 运行。市场发布包需另行使用发布者密钥签名，参见 [OpenIDEA 社区插件登记规则](https://github.com/l0ng-ai/openidea-plugins#publishing-a-plugin)。

## 许可证

Copyright 2026 Hlmove. 本插件采用 [Apache-2.0](LICENSE) 许可证。`vendor/openidea-plugin` 中的 SDK 和 WIT 来自 [OpenIDEA v0.1.60](https://github.com/l0ng-ai/openidea/tree/v0.1.60/sdk/rust/openidea-plugin)，原始许可证保存在 [vendor/openidea-plugin/LICENSE](vendor/openidea-plugin/LICENSE)。
