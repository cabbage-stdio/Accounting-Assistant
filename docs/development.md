# 开发与测试

[项目首页](../README.md) · [使用指南](guide.md) · [产品需求](PRD.md) · [规则索引](rules/README.md) · [阶段记录](rules/stages.md)

以下命令在仓库根目录使用 PowerShell 执行。提交前请先阅读 [AGENTS.md](../AGENTS.md) 和[架构约束](rules/architecture.md)。测试只使用虚构数据。

## 代码入口

| 场景 | 主要文件 |
| --- | --- |
| 页面加载、导航和图表 | [index.html](../index.html)、[app.js](../src/ui/app.js)、[chart.js](../src/ui/chart.js)、[样式](../src/styles) |
| 账单解析与预览 | [bill-parser.js](../src/import/bill-parser.js)、[pdf-reader.js](../src/import/pdf-reader.js)、[preview.js](../src/ui/preview.js) |
| 金额、统计和对账 | [ledger.js](../src/domain/ledger.js)、[balances.js](../src/domain/balances.js)、[accounts.js](../src/ui/accounts.js) |
| 校验、查重和单笔增删改 | [book.js](../src/domain/book.js)、[transactions.js](../src/domain/transactions.js)、[dialogs.js](../src/ui/dialogs.js) |
| 本地写入、备份与恢复 | [book-store.js](../src/storage/book-store.js)、[files.js](../src/ui/files.js)、[LedgerStore.cs](../desktop/LedgerStore.cs) |

## 构建 Windows 桌面版

使用 Windows x64、系统 .NET Framework C# 编译器及 WebView2 运行时。首次构建下载并验证固定版本的 WebView2 SDK，之后可使用本地缓存。

```powershell
.\desktop\build.ps1
```

输出为 `output\记账助手.exe`。构建脚本读取根目录 HTML，按相对路径嵌入样式、脚本和图标，另外打包按需加载的 PDF 引擎与许可证。修改前端后需要重新构建。脚本不会自动覆盖桌面上的应用。

## 运行测试

**单元测试**只需 Node.js 24。性能脚本比较两种单笔修改方式的内存耗时和输出一致性，不包含 WebView2 通信、磁盘读写或渲染。

```powershell
node --test "tests/unit/*.test.cjs"
node tests/tools/save-benchmark.cjs
```

**浏览器回归**使用本机 Edge 和 Playwright。XLSX 测试用 JSZip，PDF 测试用 pdf-lib。若本机没有这些依赖，可先在项目根目录运行 `npm install --no-save --no-package-lock playwright jszip pdf-lib`。运行应用本身无需这些测试依赖。

```powershell
node --test "tests/browser/*.test.cjs"
node tests/browser/browser.cjs
node tests/browser/acceptance.cjs
node tests/browser/bill-parser-browser.cjs
node tests/browser/pdf-reader-browser.cjs
```

**桌面回归**在完成构建后运行。脚本会在临时目录创建测试账本。自行启动测试程序时必须将 `ACCOUNTING_ASSISTANT_TEST_ROOT` 设置为独立临时目录，单独更换浏览器配置不能隔离本机文件。

```powershell
node tests/desktop/native-ledger.cjs
.\tests\desktop\native-store.ps1
.\tests\desktop\window-start.ps1 -Launcher .\output\记账助手.exe
```

如本机留存 1.6.0 程序，可运行 `.\tests\desktop\compatibility.ps1 -Launcher .\output\记账助手.exe` 核对内嵌资源和旧账本的兼容边界。默认读取 `output\记账助手-1.6.0.exe`，也可用 `-Legacy` 指定副本。仓库不含历史 EXE。

## PDF 组件

仓库内含 [PDF.js 5.6.205](../vendor/pdfjs/pdf-engine.js) 及 [Apache 2.0 许可证](../vendor/pdfjs/pdfjs-LICENSE.txt)。仅在重建此组件时需要相同版本的 `pdfjs-dist` 和 `node tests/tools/pdf-reader-build.cjs`。重建后复测离线解析和桌面打包。
