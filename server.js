"use strict";

/**
 * 飞书文档 → Markdown 转换服务
 *
 * 启动方式:
 *   cp .env.example .env  # 填写配置
 *   npm install
 *   npm start
 */

require("dotenv").config();

const express = require("express");
const axios = require("axios");
const path = require("path");

/* ─── Env Config ─────────────────────────────────────────────────────────── */

const REQUIRED_ENV = ["PORT", "AI_API_BASE", "SENSITIVE_KEYWORDS"];
const missing = REQUIRED_ENV.filter((k) => !process.env[k]?.trim());
if (missing.length) {
  console.error(`\n❌  缺少必要的环境变量: ${missing.join(", ")}`);
  console.error("   请复制 .env.example 为 .env 并填写配置\n");
  process.exit(1);
}

const AI_API_BASE = process.env.AI_API_BASE.replace(/\/$/, "");
const AI_MODEL = process.env.AI_MODEL || "";
const SENSITIVE_KEYWORDS = process.env.SENSITIVE_KEYWORDS.split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const SENSITIVE_DOMAINS = (process.env.SENSITIVE_DOMAINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const app = express();
app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.join(__dirname, "public")));

/* ─── Feishu URL Parser ──────────────────────────────────────────────────── */

function parseFeishuUrl(url) {
  const matchers = [
    {
      re: /(?:feishu\.cn|larksuite\.com)\/docx\/([A-Za-z0-9_-]+)/,
      type: "docx",
    },
    {
      re: /(?:feishu\.cn|larksuite\.com)\/docs\/([A-Za-z0-9_-]+)/,
      type: "docs",
    },
    {
      re: /(?:feishu\.cn|larksuite\.com)\/wiki\/([A-Za-z0-9_-]+)/,
      type: "wiki",
    },
  ];
  for (const { re, type } of matchers) {
    const m = url.match(re);
    if (m) return { token: m[1], type };
  }
  return null;
}

/* ─── Feishu API ─────────────────────────────────────────────────────────── */

async function getFeishuToken(appId, appSecret) {
  const { data } = await axios.post(
    "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
    { app_id: appId, app_secret: appSecret },
    { timeout: 15000 },
  );
  if (data.code !== 0) throw new Error(`飞书授权失败: ${data.msg}`);
  return data.tenant_access_token;
}

async function fetchDocContent(token, docType, bearer) {
  const headers = { Authorization: `Bearer ${bearer}` };

  if (docType === "docx") {
    const { data } = await axios.get(
      `https://open.feishu.cn/open-apis/docx/v1/documents/${token}/raw_content`,
      { headers, timeout: 30000 },
    );
    if (data.code !== 0) throw new Error(`读取文档失败: ${data.msg}`);
    return data.data.content;
  }

  if (docType === "wiki") {
    const { data: nd } = await axios.get(
      `https://open.feishu.cn/open-apis/wiki/v2/spaces/get_node?token=${token}`,
      { headers, timeout: 15000 },
    );
    if (nd.code !== 0) throw new Error(`读取 Wiki 节点失败: ${nd.msg}`);
    const { obj_token, obj_type } = nd.data.node;
    if (obj_type === "docx") return fetchDocContent(obj_token, "docx", bearer);
    throw new Error("暂不支持该类型的 Wiki 文档（仅支持 docx 类型）");
  }

  if (docType === "docs") {
    const { data } = await axios.get(
      `https://open.feishu.cn/open-apis/doc/v2/${token}/content`,
      { headers, timeout: 30000 },
    );
    if (data.code !== 0) throw new Error(`读取文档失败: ${data.msg}`);
    try {
      const parsed = JSON.parse(data.data.content);
      return extractLegacyText(parsed.body);
    } catch {
      return data.data.content;
    }
  }

  throw new Error("不支持的文档格式");
}

function extractLegacyText(body) {
  if (!body) return "";
  const buf = [];
  function walk(node) {
    if (!node) return;
    if (node.text) buf.push(node.text);
    if (Array.isArray(node.children)) node.children.forEach(walk);
    if (Array.isArray(node.elements)) node.elements.forEach(walk);
    if (/^heading[1-6]$|^paragraph$/.test(node.type)) buf.push("\n");
  }
  (body.blocks || []).forEach(walk);
  return buf.join("");
}

/* ─── AI Processing ──────────────────────────────────────────────────────── */

function buildSystemPrompt() {
  const keywordRules = SENSITIVE_KEYWORDS.length
    ? `- 与${SENSITIVE_KEYWORDS.map((k) => `"${k}"`).join(
        "、",
      )}相关的公司名称、产品名称、品牌词 → 替换为通用描述（如"某公司"、"该系统"、"该平台"）
- 包含${SENSITIVE_KEYWORDS.map((k) => `"${k}"`).join(
        "或",
      )}（大小写不限）的内部系统名、项目名、域名、链接 → 替换为通用名称或删除`
    : '- 公司名称、产品名称、品牌词 → 替换为通用描述（如"某公司"、"该系统"、"该平台"）';

  const domainRules = SENSITIVE_DOMAINS.length
    ? `- 包含${SENSITIVE_DOMAINS.map((d) => `"${d}"`).join(
        "、",
      )}的域名和链接 → 替换为示例地址或删除`
    : "";

  return `你是一个专业的技术文档处理专家，擅长将企业内部文档转化为高质量的开源 Markdown 文档。

请严格按照以下规则处理文档内容：

**一、脱敏处理（强制执行）**
${keywordRules}
${domainRules}

**二、Markdown 格式规范**
- 文档标题使用 # 一级标题
- 章节用 ## 二级标题，小节用 ### 三级标题
- 代码片段用 \`\`\`语言名\`\`\` 包裹，标注正确语言（如 bash、python、java、sql 等）
- 命令 / 路径 / 变量 用 \`行内代码\` 标注
- 关键技术概念用 **粗体** 强调
- 注意事项 / 警告用 > 引用块
- 列表保持统一缩进风格

**三、内容质量**
- 保留技术干货和知识价值
- 结构清晰，由浅入深，段落层次分明
- 确保在无内部背景下也能被外部读者理解
- 适当补充缺失的背景上下文
- 删除无技术价值的纯内部流程内容

请直接输出 Markdown 内容，不要加任何前言或后记。`;
}

async function callAI({ content, apiKey, apiBase, model }) {
  const base = (apiBase || "").replace(/\/$/, "") || AI_API_BASE;
  const isAnthr = base.includes("anthropic.com");
  const modelId = model?.trim() || AI_MODEL || "gpt-4o";
  const timeout = 180_000; // 3 min
  const systemPrompt = buildSystemPrompt();

  if (isAnthr) {
    const { data } = await axios.post(
      `${base}/v1/messages`,
      {
        model: modelId,
        max_tokens: 8192,
        system: systemPrompt,
        messages: [
          { role: "user", content: `请处理以下文档内容：\n\n${content}` },
        ],
      },
      {
        headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        timeout,
      },
    );
    return data.content[0].text;
  }

  // OpenAI-compatible
  const { data } = await axios.post(
    `${base}/v1/chat/completions`,
    {
      model: modelId,
      max_tokens: 8192,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: `请处理以下文档内容：\n\n${content}` },
      ],
    },
    {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout,
    },
  );
  return data.choices[0].message.content;
}

/* ─── SSE Helper ─────────────────────────────────────────────────────────── */

function sseSetup(res) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  return function send(event, data) {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
}

/* ─── Route ──────────────────────────────────────────────────────────────── */

// 提供前端需要的非敏感配置
app.get("/api/config", (req, res) => {
  res.json({
    aiApiBase: AI_API_BASE || "",
  });
});

app.post("/api/convert", async (req, res) => {
  const send = sseSetup(res);
  const {
    feishuUrl,
    appId,
    appSecret,
    rawContent,
    aiApiKey,
    aiApiBase,
    aiModel,
  } = req.body;

  try {
    if (!aiApiKey) {
      send("error", { message: "请先在 API 配置中填写 AI API Key" });
      return res.end();
    }

    let content = rawContent?.trim();

    if (!content) {
      // ── URL 模式: 从飞书 API 拉取 ──────────────────────────────────────
      if (!feishuUrl) {
        send("error", { message: "请输入飞书文档链接" });
        return res.end();
      }
      if (!appId || !appSecret) {
        send("error", { message: "链接模式需要配置飞书 App ID 和 App Secret" });
        return res.end();
      }

      const parsed = parseFeishuUrl(feishuUrl);
      if (!parsed) {
        send("error", {
          message: "无法识别该飞书链接格式，支持 /docx/、/docs/、/wiki/ 类型",
        });
        return res.end();
      }
      send("progress", { step: 1, label: "解析文档链接", status: "done" });

      send("progress", { step: 2, label: "获取飞书授权", status: "loading" });
      const token = await getFeishuToken(appId, appSecret);
      send("progress", { step: 2, label: "获取飞书授权", status: "done" });

      send("progress", { step: 3, label: "读取文档内容", status: "loading" });
      content = await fetchDocContent(parsed.token, parsed.type, token);
      send("progress", { step: 3, label: "读取文档内容", status: "done" });
    } else {
      // ── 文本模式 ────────────────────────────────────────────────────────
      send("progress", { step: 3, label: "读取文档内容", status: "done" });
    }

    if (!content?.trim()) {
      send("error", {
        message: "文档内容为空，请检查文档是否有内容或应用是否有访问权限",
      });
      return res.end();
    }

    send("progress", { step: 4, label: "AI 智能处理中", status: "loading" });
    const markdown = await callAI({
      content,
      apiKey: aiApiKey,
      apiBase: aiApiBase,
      model: aiModel,
    });
    send("progress", { step: 4, label: "AI 智能处理完成", status: "done" });

    send("result", {
      success: true,
      markdown,
      stats: { inputChars: content.length, outputChars: markdown.length },
    });
  } catch (err) {
    const msg =
      err.response?.data?.error?.message ||
      err.response?.data?.msg ||
      err.message ||
      "转换失败，请重试";
    console.error("[convert error]", msg, err.response?.status);
    send("error", { message: msg });
  }

  res.end();
});

/* ─── Start ──────────────────────────────────────────────────────────────── */

const PORT = process.env.PORT;
app.listen(PORT, () => {
  console.log(`\n✅  飞书文档转换工具已启动`);
  console.log(`   访问地址: http://localhost:${PORT}\n`);
});
