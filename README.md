# CC Scholar Plus for Chrome

CC 学术助手是一款 Chrome Manifest V3 扩展，支持划词检索、论文信息查询、PDF 阅读与引文跳转、待读列表、划线摘录和网页快照。

## 安装

1. 在 GitHub 点击 **Code → Download ZIP**，解压到固定目录。
2. 打开 `chrome://extensions/`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择包含 `manifest.json` 的目录。无需编译。
4. 在地址栏输入 `s` 后按 Tab，再输入关键词即可检索。也可以点击扩展图标打开面板。

更新时请将新版本解压到原目录，再到扩展管理页点击重新加载。卸载前请备份需要保留的记录。

## 期刊数据

仓库不提供期刊分区、影响因子或评级数据库。需要标注时，请在设置中导入自行取得且有权使用的数据。自定义目录可参考 [CSV 表头](data/custom-journal-template.csv)。

PubMed 缩写索引仅用于识别刊名和 ISSN。可下载 [NLM 期刊列表](https://ftp.ncbi.nlm.nih.gov/pubmed/J_Medline.txt)，运行 `node scripts/build-pubmed-journals.mjs /path/to/J_Medline.txt` 重新生成。

## 隐私与权限

仓库不含个人检索历史、待读条目、摘录、快照或设置备份。使用时，扩展在浏览器本地保存记录。请勿将个人导出文件提交到仓库或附在公开 Issue 中。

扩展需要网页访问权限以识别论文、显示标注和提供阅读功能。在线检索和元数据查询会向对应服务发送关键词、DOI 等信息。下载管理权限按需申请。

## 许可证

本项目原创代码采用 [GNU GPL v3.0](LICENSE)（SPDX `GPL-3.0-only`）。第三方组件保留各自的版权声明与许可，详见 [licenses](licenses/) 和 [vendor](vendor/)。
