import { productionLimit } from './production-limit';

// Only a fixed message and a known action leave the server. Provider errors may
// contain private file paths, prompts, identifiers or signed resource URLs.
type Kind = 'owner' | 'rate' | 'budget' | 'input' | 'retrieve' | 'receipt' | 'quota' | 'provider' | 'paused' | 'retry';
export const recoveryLabel: Record<Kind, string> = {
  owner: '仅制片人可重投',
  rate: '请求限流',
  budget: '预算拦截',
  input: '原输入需调整',
  retrieve: '原结果取回失败',
  receipt: '受理情况待核对',
  quota: '额度不足',
  provider: '引擎或授权不可用',
  paused: '暂停提交',
  retry: '请检查后重试',
};
export type Recovery = { kind: Kind; advice: string; retry: boolean; waitSeconds?: number };
export function jobRecovery(error: string, updatedAt: string, now = Date.now()): Recovery {
  const stop = (kind: Kind, advice: string): Recovery => ({ kind, advice, retry: false });
  if (error==='JOB_OWNER_REQUIRED')return stop('owner','项目付费权限已收紧。请由制片人核对后重新发起制作。');
  const text = (error || '').slice(0, 2000);
  if (/VIDEO_SUBMISSION_PENDING|可能已受理|受理状态不明|核对回执|待核对视频/i.test(text))
    return stop('receipt', '上游可能已接受订单。请到监看台核对视频提交回执和账单。');
  if (
    /取回失败|转存失败|视频转存中断|下载视频失败|(?:fetch_failed|store_failed|download_failed|VIDEO_TRANSFER_FAILED)\b|video (?:download|transfer) failed/i.test(
      text,
    )
  )
    return stop('retrieve', '生成可能已完成。请在视频提交回执中检查转存状态，只重新取回原结果。');
  if (/VIDEO_SUBMISSION_PAUSED|暂停新视频提交|暂停新提交/.test(text))
    return stop('paused', '创作队列已暂停，请由项目所有者在监看台核对状态。');
  const delays = text.split(/\bretry-after\s*[:=]\s*/i);
  // A delay of 400 seconds is not an invalid input response.
  const reason = text.replace(/\bretry-after\s*[:=]\s*\d+/gi, '');
  const limit = productionLimit(reason);
  if (limit === 'budget' || /预算(?:不足|拦截|超限)|HARD_BUDGET|超出预算/i.test(reason))
    return stop('budget', '预算拦截。请先核对当月用量、单次预算和计划时长。');
  if (limit === 'quota' || /平台额度不足|PROVIDER_ARREARS/i.test(reason))
    return stop('quota', '请核对服务商余额和额度刷新时间。');
  if (
    /敏感词|输入(?:不合法|无效|为空)|无效(?:参数|输入)|参数(?:无效|错误)|格式不支持|原稿.{0,6}(?:缺少|为空)|请修改|请手动调整|节奏拦下|PACING_GATE_BLOCKED|SENSITIVE_INPUT|INVALID_(?:INPUT|ARGUMENT)|invalid (?:input|parameter|argument)|\b(?:400|422)\b/i.test(
      reason,
    )
  )
    return stop('input', '原输入需要修改。请回到项目核对原稿、时长和素材，再提交修改后的内容。');
  if (limit === 'unavailable' || /引擎不可用|接口已对本账号停用|未授权|\b(?:401|403)\b/i.test(reason))
    return stop('provider', '当前引擎或授权不可用，请先检查配置和模型状态。');
  if (limit === 'rate' || /rate_limited|请求太频繁/i.test(reason)) {
    const deadline = delays.length === 2 ? retryDeadline(delays[1], updatedAt, now) : NaN;
    const wait = Math.ceil((deadline - now) / 1000);
    if (delays.length > 1 && (!Number.isSafeInteger(deadline) || !Number.isSafeInteger(wait)))
      return stop('rate', '服务商正在限流，请核对等待时间。');
    if (wait > 0)
      return { ...stop('rate', '请求过于频繁。请等待服务商指定的冷却时间。'), waitSeconds: wait };
    return { kind: 'rate', retry: true, advice: '服务商限流。确认限制已解除且上次没有受理，再重投一次。' };
  }
  return {
    kind: 'retry',
    retry: true,
    advice: '请先核对失败原因、回执和剩余额度。重投会从已保存的阶段继续。',
  };
}

// Retry-After may contain seconds or an HTTP date (RFC 9110 §§ 10.2.3, 5.6.7).
// Never ask Date.parse to guess a time zone or normalize a broken calendar date.
function retryDeadline(value: string, updatedAt: string, now: number) {
  const seconds = /^(\d+)(?=$|[\s;])/.exec(value);
  if (seconds) return Date.parse(updatedAt) + Number(seconds[1]) * 1000;
  const modern = /^([A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT)(?=$|[\s;])/.exec(value);
  const old = /^([A-Za-z]+), (\d{2})-([A-Za-z]{3})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT(?=$|[\s;])/.exec(value);
  const ascii = /^([A-Za-z]{3}) ([A-Za-z]{3}) ([ \d]\d) (\d{2}:\d{2}:\d{2}) (\d{4})(?=$|[\s;])/.exec(value);
  let utc = modern?.[1];
  if (old) {
    const current = new Date(now).getUTCFullYear();
    const year = current + 50 - ((current + 50 - Number(old[4])) % 100);
    utc = old[1].slice(0, 3) + ', ' + old[2] + ' ' + old[3] + ' ' + year + ' ' + old[5] + ' GMT';
  } else if (ascii) {
    utc = ascii[1] + ', ' + ascii[3].replace(' ', '0') + ' ' + ascii[2] + ' ' + ascii[5] + ' ' + ascii[4] + ' GMT';
  }
  if (!utc) return NaN;
  const date = new Date(utc);
  if (old && ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][date.getUTCDay()] !== old[1])
    return NaN;
  return date.toUTCString() === utc ? date.getTime() : NaN;
}
