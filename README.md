# 飞书文档 → Markdown 转换工具

将飞书文档转化为**脱敏的、可开源的 Markdown 文档**，由 AI 自动完成格式优化与敏感信息处理。

![截图示意](https://img.shields.io/badge/Node.js-18%2B-green) ![License](https://img.shields.io/badge/license-MIT-blue)

## 功能特性

- **两种输入模式**：粘贴飞书文档链接自动拉取，或直接粘贴文档文本
- **AI 智能脱敏**：自动替换人名、删除手机/邮件、模糊内部地址和公司专有名词
- **Markdown 格式优化**：标题层级、代码块语言标注、表格、引用块等规范化处理
- **实时进度展示**：SSE 推流，逐步显示「解析链接 → 飞书授权 → 读取内容 → AI 处理」各阶段状态
- **结果预览与导出**：渲染预览 / 源码双视图，一键复制或下载 `.md` 文件
- **配置持久化**：API 凭证自动保存到浏览器本地，刷新后无需重新填写
- **响应式设计**：完美适配桌面端与移动端

## 快速开始

### 环境要求

- Node.js 18+

### 安装与启动

```bash
git clone <repo-url>
cd feishu-doc-markdown
npm install
cp .env.example .env   # 按需修改配置
npm start
```

浏览器打开 `http://localhost:<你配置的端口>`

> 所有配置项均在 `.env` 中管理，详见 `.env.example`。

## 使用方式

### 模式一：链接模式（自动拉取）

需要配置飞书自建应用凭证，工具会自动调用飞书 API 获取文档内容。

**配置项：**

| 字段              | 说明                          |
| ----------------- | ----------------------------- |
| Feishu App ID     | 飞书开放平台自建应用的 App ID |
| Feishu App Secret | 自建应用的 App Secret         |
| AI API Key        | LLM 服务的 API Key            |
| API Base URL      | 可选，默认值在 `.env` 中配置  |
| 模型名称          | 可选，默认值在 `.env` 中配置  |

**支持的链接格式：**

```
https://xxx.feishu.cn/docx/Abc123
https://xxx.feishu.cn/wiki/Abc123
https://xxx.feishu.cn/docs/Abc123
```

### 模式二：文本模式（直接粘贴）

无需配置飞书应用，将文档内容复制粘贴到输入框即可，只需填写 AI API Key。

## 飞书应用配置指南

### 1. 创建自建应用

前往 [飞书开放平台](https://open.feishu.cn) → 网页应用 → 创建企业自建应用

### 2. 开通 API 权限

应用后台 → **权限管理** → 添加以下权限：

- `docx:document:readonly` — 读取文档内容
- `wiki:wiki:readonly` — 读取 Wiki 内容

### 3. 开启机器人能力

应用后台 → **添加应用能力** → 机器人（开启后才能在文档分享中搜到该应用）

### 4. 发布应用

**版本管理与发布** → 创建版本 → 申请发布（权限变更必须重新发版才生效）

### 5. 文档授权

有两种方式让应用获得文档访问权：

**方式 A（推荐）：** 将文档分享设置为「知道链接的企业成员可阅读」，应用无需单独授权。

**方式 B：** 文档右上角「分享」→ 搜索应用名称 → 设为「可阅读」（需逐篇操作）。

## 技术架构

```mermaid
flowchart TD
    subgraph Browser["🌐 浏览器 (index.html)"]
        UI["用户界面\nTailwind CSS + marked.js + highlight.js"]
    end

    subgraph Server["🖥️ Node.js / Express 服务端"]
        Router["POST /api/convert"]
        Parser["URL 解析器\n支持 docx / wiki / docs"]
        SSE["SSE 进度推送\ntext/event-stream"]
    end

    subgraph Feishu["🗂️ 飞书开放平台"]
        AuthAPI["Auth API\n获取 tenant_access_token"]
        DocAPI["Document API\n读取文档原始内容"]
    end

    subgraph LLM["🤖 LLM API"]
        AIProcess["AI 处理\n脱敏 + Markdown 格式化"]
    end

    UI -->|"POST /api/convert"| Router
    Router --> Parser
    Parser -->|"App ID + Secret"| AuthAPI
    AuthAPI -->|"access_token"| DocAPI
    DocAPI -->|"文档原文"| AIProcess
    AIProcess -->|"Markdown 结果"| SSE
    SSE -->|"Server-Sent Events 实时推流"| UI
```

**后端依赖：**

- [express](https://expressjs.com/) — HTTP 服务
- [axios](https://axios-http.com/) — HTTP 客户端

**前端（全部走 CDN，无需构建）：**

- [Tailwind CSS](https://tailwindcss.com/) — 样式
- [marked.js](https://marked.js.org/) — Markdown 渲染
- [highlight.js](https://highlightjs.org/) — 代码高亮

## AI 脱敏规则

| 类型                   | 处理方式                                            |
| ---------------------- | --------------------------------------------------- |
| 真实人名               | 替换为角色描述（"张三" → "开发者"）                 |
| 手机号 / 邮箱 / 身份证 | 完全删除                                            |
| 内部 IP / 域名         | 替换为示例地址（`192.168.x.x`、`example.internal`） |
| 公司 / 产品专有名词    | 替换为通用描述（"XX 公司"、"该系统"）               |
| 商业敏感数据           | 删除或模糊化                                        |
| 内部链接 / 附件        | 删除                                                |

## 安全说明

- 所有 API 凭证仅保存在**浏览器的 localStorage** 中，不会上传到服务器
- 服务端不持久化任何文档内容或凭证信息
- 建议在本地或内网环境运行，不要将服务暴露到公网

## License

MIT
