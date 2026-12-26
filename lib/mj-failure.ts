/** 只输出固定文案。上游错误可能含凭据、签名链接和用户原文。 */
export function mjFailure(reason: unknown, status?: number): Error {
  const message = reason instanceof Error ? reason.name + ' ' + reason.message : String(reason);
  const prefix = status ? `MJ HTTP ${status}，` : 'MJ ';
  let hint = '请求失败，请检查网关状态或切换图像引擎';
  if (message === 'missing configuration') hint = '未配置，请设置服务端密钥或切换图像引擎';
  else if (/no available channel|no channel|无可用渠道|渠道不可用|distributor/i.test(message))
    hint = '当前网关无可用渠道，请检查模型分组或切换图像引擎';
  else if (status === 402 || /insufficient (credits?|balance|quota)|quota exhausted|余额不足|额度不足|欠费/i.test(message))
    hint = '额度不足，请核对网关余额或切换图像引擎';
  else if (status === 401 || status === 403)
    hint = '鉴权失败，请检查服务端密钥及模型权限';
  else if (status === 429)
    hint = '请求过于频繁，请稍后再试';
  else if (status === 408 || status === 504 || /aborterror|timeout|timed out|超时/i.test(message))
    hint = '请求超时，请先核对网关任务记录，避免重复计费';
  return new Error(prefix + hint);
}
