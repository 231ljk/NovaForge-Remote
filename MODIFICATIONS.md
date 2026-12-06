---
AIGC:
    Label: "1"
    ContentProducer: 001191440300708461136T1XGW3
    ProduceID: 698792bbe4e82ee6ccb56d3c5baba08b_f1f2ebecf12611f1ba5f525400ffa3eb
    ReservedCode1: AbI9XFfJdGsuJ+7yLJJNV8NvBboTcX2HvtQ867qPGHyJnh3TXrIdj9EpfstQ0Fc92UI0f0yENmYh2YrqMxu1MxJUckbMxhb/lQHXQQkxhotn64M+ZbXq5ZPpr2s4TRDuiLrfpdnP4M0qkcTiIVOcLVywlisLlHVCsfWxaVN1CrZwD5gu5luO8uDJc6U=
    ContentPropagator: 001191440300708461136T1XGW3
    PropagateID: 698792bbe4e82ee6ccb56d3c5baba08b_f1f2ebecf12611f1ba5f525400ffa3eb
    ReservedCode2: AbI9XFfJdGsuJ+7yLJJNV8NvBboTcX2HvtQ867qPGHyJnh3TXrIdj9EpfstQ0Fc92UI0f0yENmYh2YrqMxu1MxJUckbMxhb/lQHXQQkxhotn64M+ZbXq5ZPpr2s4TRDuiLrfpdnP4M0qkcTiIVOcLVywlisLlHVCsfWxaVN1CrZwD5gu5luO8uDJc6U=
---

# NovaForge Remote 改造说明

本文档记录本仓库相对上游 CrossDesk 的改造范围、品牌与端点映射、保留项与合规说明。

- 上游项目：`kunkundi/crossdesk`，分支 `dev`，基线提交 `3d26873f`
- 本项目：NovaForge Remote，自有仓库 `231ljk/NovaForge-Remote`
- 许可证：GPL-3.0-only（继承上游，分发衍生版本须保留版权与许可证声明并公开源码）

## 1. 品牌映射

| 项目 | 上游 | 现用 |
| --- | --- | --- |
| 产品名 | CrossDesk | NovaForge Remote |
| 官网 | https://crossdesk.cn | https://231ljk.github.io/NovaForge-Studio/ |
| 主仓库 | kunkundi/crossdesk | 231ljk/NovaForge-Remote |
| 信令服务默认地址 | api.crossdesk.cn:9099 | signal.novaforge.dev:9099 |
| 版本清单地址 | version.crossdesk.cn | version.novaforge.dev |
| 下载源 | downloads.crossdesk.cn | downloads.novaforge.dev |
| 服务端镜像/服务名 | crossdesk-server | novaforge-signal |
| 服务端环境变量前缀 | CROSSDESK_* | NOVAFORGE_* |
| npm CLI 包 | @chunkdash/crossdesk-cli | @novaforge/remote-cli |
| npm MCP 包 | @chunkdash/crossdesk-mcp | @novaforge/remote-mcp |
| Android applicationId | cn.crossdesk.mobile | com.novaforge.remote |
| Harmony bundleName | com.chunkdash.crossdesk | com.novaforge.remote |
| iOS bundle id | com.chunkdash.crossdesk | com.novaforge.remote |
| macOS bundle id | cn.crossdesk.app | com.novaforge.remote |
| Windows 服务名 / 管道 | CrossDeskService | NovaForgeRemoteService |

### 可执行产物文件名

xmake 内部 target 名保持上游不变（避免大量依赖引用失效），仅通过 `set_filename` 改变输出文件名：

| target | 输出文件 |
| --- | --- |
| `crossdesk` | `NovaForgeRemote(.exe)` |
| `crossdesk_updater` | `NovaForgeRemoteUpdater` |
| `crossdesk_service` | `NovaForgeRemoteService` |
| `crossdesk_session_helper` | `NovaForgeRemoteHelper` |
| `crossdesk_privacy_cursor_helper` | `NovaForgeRemoteCursor` |

Windows 安装器（NSIS）的可执行引用、服务名、注册表键、安装目录、`OutFile` 均已对齐上述产物名与产品名。

## 2. 有意保留的标识

以下内容**不做替换**，原因分别是技术风险或合规要求：

1. **C++ 命名空间 `crossdesk::`、xmake target 名、文件名（如 `CrossDeskRTCBridge.mm`）、宏前缀、测试用例名** —— 属内部符号，全量重命名需同步改 include / 构建依赖，编译风险高于收益，不影响用户可见品牌。
2. **上游依赖来源**：`deps/submodules/minirtc`、libyuv、openfec 仍指向上游 `kunkundi/*` 仓库，第三方许可证与 `ThirdPartyLicenses.json` / `sources.json` 中的上游地址保留原样（合规必需）。
3. **旧版本迁移识别**：`mac_permission_migration.mm` 中保留旧 bundle id 判断，用于升级时迁移权限。
4. **GPL 版权声明**：`LICENSE` 及各文件版权头不做删改。

## 3. 已清理的上游运营内容

- README 各语言版本中的 Trendshift 徽章、特别赞助商区块、赞助者头像墙、爱发电 / Ko-fi 赞助入口
- GUI 特别赞助商卡片（`SponsorDirectory.special` 置空）；赞助条目仅保留 GitHub Sponsors，指向 `https://github.com/sponsors/231ljk`
- `.github/FUNDING.yml` 仅保留自有 GitHub Sponsors
- Issue 模板中的上游 FAQ / 用户指南链接改指本项目 `dev` 分支

> GUI 中 `SponsorPlatform` 枚举与 `open-afdian` / `open-kofi` 回调仍留有代码，但渲染范围已收束为仅 `github`，运行期不会显示；彻底删除需同步修改 `gui_application.cpp` 绑定，留待有编译环境时处理。

## 4. 服务端

自有信令服务端位于 `server/novaforge-signal`（独立仓库，`.git/info/exclude` 已排除，不并入客户端仓库）。

- 组成：信令服务（`novaforge-signal`）+ Coturn（TURN 中继）+ 管理后台 + 更新器脚本
- 部署：Docker Compose，配置见 `compose.yaml` 与 `.env.example`（环境变量前缀 `NOVAFORGE_`）
- 端口：信令 `9099`，管理后台默认绑定 `127.0.0.1`
- 文档：`docs/DEPLOYMENT.md`、`docs/OPERATIONS.md`、`docs/ADMIN.md`

### 上线前必须完成

1. 注册并解析 `signal.novaforge.dev`（或改用自有域名），部署信令服务并签发证书
2. 注册 `version.novaforge.dev` 版本清单与 `downloads.novaforge.dev` 下载分发，或把 `update_version_manifest.py` 的 `DOWNLOAD_BASE` 与客户端版本检查地址改为实际地址
3. 发布 npm 包（需创建 `@novaforge` scope）
4. 在 `231ljk/NovaForge-Remote` 发布 Releases，使客户端更新检查可用

## 5. 本轮改造的技术校验

- 全部 JSON 文件解析通过
- 全部 JS/CJS/MJS 通过 `node --check`
- 全部 Python 文件通过 `py_compile`
- `compose.yaml` YAML 解析通过，服务名与环境变量前缀已统一
- 文本类文件中已无 `crossdesk.cn`、`CROSSDESK_*`、`trendshift`、`hualong`、`zhenapi` 残留

> 本机无 MSVC / Rust / Slint 构建环境，C++ 与 Slint 侧改动未做编译验证，需在具备工具链的机器上跑一次完整构建。
*（内容由AI生成，仅供参考）*
