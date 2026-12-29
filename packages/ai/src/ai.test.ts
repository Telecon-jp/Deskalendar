import { describe, expect, it, vi } from 'vitest';
import { extractDraftsWithAi, type AiProviderConfig } from './index';

describe('模型中立 AI 抽取器', () => {
  it('支持任意 OpenAI-Compatible API（含 Markdown 代码块兼容）', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content:
                '```json\n{"drafts":[{"title":"和老王讨论开源架构","displayAlias":"架构讨论","isAllDay":false,"startAt":"2026-12-30T15:00:00+08:00","endAt":"2026-12-30T16:00:00+08:00","calendarId":"cal_work"}]}\n```',
            },
          },
        ],
      }),
    });

    const config: AiProviderConfig = {
      enabled: true,
      protocol: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
      model: 'deepseek-chat',
    };

    const drafts = await extractDraftsWithAi(
      '后天下午三点和老王讨论开源架构',
      config,
      { availableCalendars: [{ id: 'cal_work', name: '工作', providerId: 'caldav' }] },
      mockFetch as unknown as typeof fetch,
    );

    expect(drafts).toHaveLength(1);
    expect(drafts[0].displayAlias).toBe('架构讨论');
    expect(drafts[0].calendarId).toBe('cal_work');
    expect(drafts[0].source).toBe('ai');
  });

  it('支持 Gemini 原生协议', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: '{"drafts":[{"title":"元旦家庭聚餐","displayAlias":"家庭聚餐","isAllDay":true,"startAt":"2027-01-01","endAt":"2027-01-01"}]}',
                },
              ],
            },
          },
        ],
      }),
    });

    const config: AiProviderConfig = {
      enabled: true,
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'gm-test',
      model: 'gemini-2.5-flash',
    };

    const drafts = await extractDraftsWithAi(
      '元旦家庭聚餐',
      config,
      { availableCalendars: [] },
      mockFetch as unknown as typeof fetch,
    );
    expect(drafts[0].isAllDay).toBe(true);
    expect(drafts[0].startAt).toBe('2027-01-01');
  });
});
