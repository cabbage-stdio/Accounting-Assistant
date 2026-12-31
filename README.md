# 记账助手 · Accounting Assistant

一款离线使用的 Windows 个人记账工具。把微信、支付宝和银行卡账单导入同一个账本，平时只需补记现金和漏掉的交易，就能按天查明细、按月看消费、按账户核对余额。

**Windows x64 · 1.9.0 · 本地存储 · 无需注册**

[快速开始](#快速开始) · [使用指南](docs/guide.md) · [开发与测试](docs/development.md) · [版本记录](docs/rules/stages.md)

![每日账本展示当天流水、支出趋势、分类和待核对笔数，截图使用虚构数据](docs/images/daily-ledger.png)

## 一笔午饭，为什么会出现在两份账单里？

微信扫码支付 15 元，实际从招商银行卡扣款。微信和银行各有一条记录。导入时，记账助手会把疑似重复的交易放进「待核对」。确认是同一笔后，选择「关联已有」，账本里只记一笔 15 元餐费，微信零钱不变。如果是两次独立消费，也可以分别入账。

### 按需要选择导入方式

| 想做什么 | 选择 | 对账本的影响 |
| --- | --- | --- |
| 只查看某份账单的收支 | 保存汇总 | 保留原件的日、月合计，不生成日常流水 |
| 按天看明细和分类，不重复扣减已核对的存款 | 导入每日账本 | 逐笔计入收支统计，账户余额不变 |
| 同时跟踪各账户的余额 | 核对明细入账 | 预览、勾选并确认实际账户，按余额核对时间计算变动 |

支持 CSV、单表 XLSX，以及招商银行「交易流水」和中国银行「账本明细清单」两种人民币文字版 PDF。招行流水按记账日展示，联机余额只用于检查交易是否连续。可按日期、金额和原因筛选待核对项，批量调整分类，查看日均消费、分类变化和大额支出。[查看格式限制和核对示例](docs/guide.md#文件范围)

## 快速开始

**先试用**　下载并解压整个仓库，用 Edge 打开根目录的 `index.html`，或双击 `打开记账助手.cmd`。浏览器账本与桌面账本分开保存，建议先用虚构数据体验。

**日常使用桌面版**　在装有 WebView2 运行时的 Windows x64 环境中，打开项目根目录的 PowerShell，执行以下命令。

```powershell
.\desktop\build.ps1
.\output\记账助手.exe
```

首次构建会下载并校验 WebView2 SDK。生成的 EXE 包含界面和解析组件，可以单独移动，运行时无需联网。源码仓库不包含构建产物。

**数据与备份**　桌面账本位于 `%LOCALAPPDATA%\AccountingAssistant\Data`。账本和导出的备份均为未加密文件。升级或换机前请先在「设置」里导出 JSON 备份，妥善保管。[备份、恢复与版本兼容](docs/guide.md#本地数据备份和恢复)

## 项目结构

| 目录 | 内容 |
| --- | --- |
| [src/domain](src/domain) | 金额计算、账本校验、查重、余额与交易规则 |
| [src/import](src/import) · [src/storage](src/storage) | 账单解析、持久化和并发写入保护 |
| [src/ui](src/ui) · [src/styles](src/styles) · [assets](assets) | 页面交互、图表、样式和图标 |
| [desktop](desktop) | C#、WinForms 和 WebView2 桌面程序及构建脚本 |
| [tests](tests) | 单元测试、浏览器与桌面回归、性能测量工具 |
| [docs](docs) | 使用指南、[产品需求](docs/PRD.md)、[架构与决策](docs/rules/README.md) |
| [vendor/pdfjs](vendor/pdfjs) | 本地 PDF.js 组件及其 [Apache 2.0 许可证](vendor/pdfjs/pdfjs-LICENSE.txt) |
