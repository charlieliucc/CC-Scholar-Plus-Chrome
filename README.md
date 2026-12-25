# CC Scholar Plus for Chrome

CC 学术助手是一款 Chrome Manifest V3 扩展，支持划词检索、论文信息查询、PDF 阅读与引文跳转、待读列表、划线摘录和网页快照。

## 支持网站

下表列出插件内置适配的网站。不同网站支持的功能有所区别，部分适配仅在检索结果页、论文详情页或期刊页生效。

| 类别 | 网站 |
| --- | --- |
| 学术搜索与文献发现 | Google Scholar（谷歌学术）、Scholar Labs、Semantic Scholar、Connected Papers |
| 综合数据库与索引 | 中国知网（CNKI）、Web of Science（国际站及中国站）、Scopus、EBSCOhost、ProQuest、JSTOR |
| 医学、计算机与工程 | PubMed、DBLP、IEEE Xplore |
| 出版平台与学协会 | ScienceDirect、SpringerLink、Wiley Online Library、Taylor & Francis Online、SAGE Journals（含 sage.cnpereading.com）、Oxford Academic、Cambridge Core、Emerald Insight、De Gruyter、De Gruyter Brill |
| 期刊与开放获取平台 | Nature、Science、Cell Press、PLOS、Frontiers、MDPI |
| 化学与物理出版平台 | ACS Publications、Royal Society of Chemistry（RSC）、IOPscience、AIP Publishing、APS Journals |

- **快捷检索** — 在 Chrome 地址栏输入 `s` 并按 Tab，再输入 `sc climate change` 可检索谷歌学术。也可使用 `sl` 调用 Scholar Labs、`wos` 检索 Web of Science 核心合集，或用 `doi` 打开 DOI 链接。
- **期刊标注** — 导入期刊数据后，插件会在适配页面上尝试匹配刊名或 ISSN。未匹配到的期刊不会显示对应分区。
- **其他网站** — 可在设置中添加自定义出版商或配置镜像站点。实际效果取决于页面结构和浏览器授予的访问权限。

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
