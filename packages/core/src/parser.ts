import { addDays, buildLocalIso, pad2, toDateKey } from './date';
import type { CalendarDraft } from './models';

const WEEKDAY_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 0,
  天: 0,
};

function nextWeekday(base: Date, targetDay: number, forceNextWeek: boolean): Date {
  const current = base.getDay();
  // 周一为起点计算本周偏移
  const currentMon = (current + 6) % 7;
  const targetMon = (targetDay + 6) % 7;
  let delta = targetMon - currentMon;
  if (forceNextWeek) {
    delta += 7;
  } else if (delta < 0) {
    delta += 7;
  }
  return addDays(base, delta);
}

/**
 * L0 零依赖本地自然语言快速解析器
 * 支持如：
 * - "明天 下午3点 看牙医 #个人"
 * - "下周三 14:00-15:30 产品架构评审 #工作"
 * - "1月5日 交年终总结"
 * - "2027-01-12 09:30 晨会"
 * - "周五 晚上7点半 健身"
 */
export function parseQuickInputLocal(
  rawInput: string,
  now: Date = new Date(),
  defaultDateKey?: string,
): CalendarDraft {
  let working = rawInput.trim();
  let calendarHint: string | undefined;

  // 1. 提取 #标签 或 @日历 路由提示
  const hintMatch = working.match(/(?:^|\s)[#@]([\u4e00-\u9fa5A-Za-z0-9_-]+)/);
  if (hintMatch) {
    calendarHint = hintMatch[1];
    working = working.replace(hintMatch[0], ' ').trim();
  }

  let targetDateKey = defaultDateKey || toDateKey(now);

  // 2. 提取显式 YYYY-MM-DD / YYYY/MM/DD
  const isoDateMatch = working.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoDateMatch) {
    const [, y, m, d] = isoDateMatch;
    targetDateKey = `${y}-${pad2(Number(m))}-${pad2(Number(d))}`;
    working = working.replace(isoDateMatch[0], ' ').trim();
  } else {
    // 提取 X月X日 / X月X号
    const zhDateMatch = working.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
    if (zhDateMatch) {
      const month = Number(zhDateMatch[1]);
      const day = Number(zhDateMatch[2]);
      let year = now.getFullYear();
      const candidate = new Date(year, month - 1, day);
      // 若月份已过且跨度超过 2 个月，自动顺延到下一年
      if (candidate.getTime() < now.getTime() - 60 * 86_400_000) {
        year += 1;
      }
      targetDateKey = `${year}-${pad2(month)}-${pad2(day)}`;
      working = working.replace(zhDateMatch[0], ' ').trim();
    } else if (/大后天/.test(working)) {
      targetDateKey = toDateKey(addDays(now, 3));
      working = working.replace(/大后天/, ' ').trim();
    } else if (/后天/.test(working)) {
      targetDateKey = toDateKey(addDays(now, 2));
      working = working.replace(/后天/, ' ').trim();
    } else if (/明天/.test(working)) {
      targetDateKey = toDateKey(addDays(now, 1));
      working = working.replace(/明天/, ' ').trim();
    } else if (/今天/.test(working)) {
      targetDateKey = toDateKey(now);
      working = working.replace(/今天/, ' ').trim();
    } else {
      const weekMatch = working.match(/(下?)(?:周|星期)([一二三四五六日天])/);
      if (weekMatch) {
        const forceNext = weekMatch[1] === '下';
        const wd = WEEKDAY_MAP[weekMatch[2]];
        targetDateKey = toDateKey(nextWeekday(now, wd, forceNext));
        working = working.replace(weekMatch[0], ' ').trim();
      }
    }
  }

  // 3. 提取精确时间区间，如 14:00-15:30 或 9:30~11:00
  let startHour: number | null = null;
  let startMin = 0;
  let endHour: number | null = null;
  let endMin = 0;

  const rangeMatch = working.match(
    /(\d{1,2})[:：](\d{2})\s*[-~至到]\s*(\d{1,2})[:：](\d{2})/,
  );
  if (rangeMatch) {
    startHour = Math.min(23, Number(rangeMatch[1]));
    startMin = Math.min(59, Number(rangeMatch[2]));
    endHour = Math.min(23, Number(rangeMatch[3]));
    endMin = Math.min(59, Number(rangeMatch[4]));
    working = working.replace(rangeMatch[0], ' ').trim();
  } else {
    // 4. 提取单一数字时间，如 下午15:30 / 09:00
    const singleColonMatch = working.match(/(早上|上午|中午|下午|傍晚|晚上)?\s*(\d{1,2})[:：](\d{2})/);
    if (singleColonMatch) {
      const period = singleColonMatch[1];
      let h = Number(singleColonMatch[2]);
      const m = Number(singleColonMatch[3]);
      if ((period === '下午' || period === '傍晚' || period === '晚上') && h < 12) {
        h += 12;
      }
      startHour = Math.min(23, h);
      startMin = Math.min(59, m);
      working = working.replace(singleColonMatch[0], ' ').trim();
    } else {
      // 5. 提取中文口语时间，如 下午3点半 / 晚上8点15分 / 上午10点
      const zhTimeMatch = working.match(
        /(早上|上午|中午|下午|傍晚|晚上)?\s*(\d{1,2})\s*点\s*(半|(\d{1,2})\s*分?)?/,
      );
      if (zhTimeMatch) {
        const period = zhTimeMatch[1];
        let h = Number(zhTimeMatch[2]);
        const minToken = zhTimeMatch[3];
        let m = 0;
        if (minToken === '半') {
          m = 30;
        } else if (zhTimeMatch[4]) {
          m = Math.min(59, Number(zhTimeMatch[4]));
        }
        if ((period === '下午' || period === '傍晚' || period === '晚上') && h < 12) {
          h += 12;
        }
        if (period === '中午' && h < 11) {
          h += 12;
        }
        startHour = Math.min(23, h);
        startMin = m;
        working = working.replace(zhTimeMatch[0], ' ').trim();
      }
    }
  }

  const cleanedTitle = working.replace(/\s+/g, ' ').trim() || rawInput.trim() || '未命名日程';

  if (startHour === null) {
    return {
      title: cleanedTitle,
      startAt: targetDateKey,
      endAt: targetDateKey,
      isAllDay: true,
      calendarHint,
      confidence: 0.9,
      source: 'local-nlp',
    };
  }

  const startAt = buildLocalIso(targetDateKey, startHour, startMin);
  let endAt: string;
  if (endHour !== null) {
    const startObj = new Date(startAt);
    const endObj = new Date(buildLocalIso(targetDateKey, endHour, endMin));
    endAt =
      endObj.getTime() > startObj.getTime()
        ? endObj.toISOString()
        : new Date(startObj.getTime() + 60 * 60_000).toISOString();
  } else {
    endAt = new Date(new Date(startAt).getTime() + 60 * 60_000).toISOString();
  }

  return {
    title: cleanedTitle,
    startAt,
    endAt,
    isAllDay: false,
    calendarHint,
    confidence: 0.92,
    source: 'local-nlp',
  };
}
