import { toDateKey, type CalendarDraft } from '@deskalendar/core';

export type AiProtocol = 'openai-compatible' | 'gemini';

export interface AiProviderConfig {
  enabled: boolean;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AiPreset {
  id: string;
  label: string;
  protocol: AiProtocol;
  baseUrl: string;
  defaultModel: string;
  note: string;
}

export const AI_PRESETS: AiPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI / 兼容中转',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    note: '标准 OpenAI 协议，支持任意兼容代理与第三方中转',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    note: '中文日程提取性价比极高',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    note: '支持免费额度与原生多模态',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地模型（完全离线）',
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    note: '日程隐私 100% 不出本机，无需 API Key',
  },
];

export const DEFAULT_AI_CONFIG: AiProviderConfig = {
  enabled: false,
  protocol: 'openai-compatible',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
};

export interface ExtractContext {
  now?: Date;
  availableCalendars: Array<{ id: string; name: string; providerId: string }>;
}

function buildSystemPrompt(ctx: ExtractContext): string {
  const now = ctx.now ?? new Date();
  const todayKey = toDateKey(now);
  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
  const calendarsDesc = ctx.availableCalendars
    .map((c) => `- id="${c.id}" name="${c.name}" (${c.providerId})`)
    .join('\n');

  return `你是 Deskalendar 的极简日程解析引擎。把用户输入的一句话或一段聊天记录提取为 1 到多条日程草稿。
当前本地日期：${todayKey}（${weekday}），当前本地时间：${now.toTimeString().slice(0, 5)}。
用户可用的可写日历本：
${calendarsDesc || '- 默认日历'}

严格输出如下 JSON 格式（不要输出任何额外解释）：
{
  "drafts": [
    {
      "title": "完整清晰的事件标题",
      "displayAlias": "用于桌面简洁模式的 2~6 字极简短标题",
      "isAllDay": true 或 false,
      "startAt": "全天填 YYYY-MM-DD；小时日程填带本地时区的 ISO8601 如 2026-12-29T15:00:00+08:00",
      "endAt": "全天填闭区间结束日期 YYYY-MM-DD；小时日程填 ISO8601（未提时长默认 +1 小时）",
      "location": "可选地点",
      "description": "可选补充备注",
      "calendarId": "匹配最合适的日历 id，不确定则省略"
    }
  ]
}
规则：如果用户没提具体几点，isAllDay 必须为 true；如果提了具体小时，isAllDay 为 false。`;
}

function extractJsonObject(rawText: string): { drafts?: CalendarDraft[] } {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : rawText).trim();
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace < firstBrace) {
    throw new Error('模型未返回有效 JSON 日程结构');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as { drafts?: CalendarDraft[] };
}

/**
 * 模型中立的通用 AI 日程抽取器：
 * 永远只返回待确认草稿列表，由用户预览确认后再写入目标日历
 */
export async function extractDraftsWithAi(
  userInput: string,
  config: AiProviderConfig,
  context: ExtractContext,
  fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args),
): Promise<CalendarDraft[]> {
  if (!config.enabled) {
    throw new Error('AI 录入助手未开启，请使用手动/本地规则录入或先在设置中配置任意 AI API');
  }

  const systemPrompt = buildSystemPrompt(context);
  const base = config.baseUrl.replace(/\/+$/, '');
  let contentText = '';

  if (config.protocol === 'gemini') {
    if (!config.apiKey) throw new Error('请填写 Gemini API Key');
    const url = `${base}/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userInput }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
      }),
    });
    if (!res.ok) throw new Error(`Gemini API 请求失败 (${res.status})`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    contentText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  } else {
    const url = `${base}/chat/completions`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userInput },
        ],
      }),
    });
    if (!res.ok) throw new Error(`AI API 请求失败 (${res.status})`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    contentText = data.choices?.[0]?.message?.content ?? '';
  }

  const parsed = extractJsonObject(contentText);
  const drafts = (parsed.drafts ?? []).filter((d) => d && d.title && d.startAt);
  if (drafts.length === 0) {
    throw new Error('未能从该段描述中识别出明确日程');
  }

  return drafts.map((d) => ({
    ...d,
    endAt: d.endAt || d.startAt,
    isAllDay: Boolean(d.isAllDay),
    source: 'ai',
  }));
}
