import { NextRequest, NextResponse } from 'next/server';
import { operatorAccess } from '@/lib/operator-access';
import { requireUser } from '@/lib/auth-guard';
import {
  isPlaceholder, classifyHttp, classifyMinimax, extractGatewayBalance, overallHealth,
  type ProviderHealth, type ProviderKind,
} from '@/lib/provider-health';
import { probeMinimaxVideo } from '@/lib/minimax-video-probe';
import { probeSeedanceArk } from '@/lib/seedance-ark-probe';
import { probeTripo } from '@/lib/tripo-probe';
import { API_CONFIG, DEFAULT_MINIMAX_TTS_MODEL } from '@/lib/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PROBE_TIMEOUT = 10_000;
const CACHE_TTL = 60_000;
type HealthReport = { providers: ProviderHealth[]; overall: string; checkedAt: string };
let cache: { at: number; payload: HealthReport } | null = null;

async function timedFetch(url: string, opts: RequestInit = {}): Promise<{ httpStatus?: number; body?: string; error?: string }> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), PROBE_TIMEOUT);
  try {
    const res = await fetch(url, { ...opts, redirect: 'error', cache: 'no-store', signal: ctl.signal });
    return { httpStatus: res.status, body: await res.text() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  } finally { clearTimeout(t); }
}

function tryJson(s?: string): any { try { return s ? JSON.parse(s) : null; } catch { return null; } }

/** 一个 provider 探测 — 返回 ProviderHealth, 永不回传 key. */
async function probeChatLLM(id: string, label: string, baseUrl: string, key: string | undefined, model: string): Promise<ProviderHealth> {
  const base = { id, label, kind: 'llm' as ProviderKind, baseUrl };
  if (isPlaceholder(key)) return { ...base, status: 'not_configured', detail: '未配置 key' };
  const t0 = Date.now();
  const r = await timedFetch(`${baseUrl}/chat/completions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }], max_tokens: 1 }),
  });
  const j = tryJson(r.body);
  const cls = j?.base_resp ? classifyMinimax(j.base_resp) : classifyHttp(r);
  return { ...base, ...cls, latencyMs: Date.now() - t0 };
}

async function probeMinimaxTTS(): Promise<ProviderHealth> {
  const base = { id: 'minimax-tts', label: 'MiniMax TTS (兜底·主走 vectorengine)', kind: 'tts' as ProviderKind, baseUrl: process.env.MINIMAX_BASE_URL };
  const key = process.env.MINIMAX_API_KEY;
  if (isPlaceholder(key)) return { ...base, status: 'not_configured', detail: '未设置 MINIMAX_API_KEY' };
  // v7.0.1: 新 sk-cp- key 走 t2a_v2 无需 GroupId。
  // 探的型号要和运行时真用的一致(此前这里写死 speech-02-hd,而运行时默认早已是 speech-2.8-hd)。
  const t0 = Date.now();
  const ttsModel = process.env.MINIMAX_TTS_MODEL || DEFAULT_MINIMAX_TTS_MODEL;
  const r = await timedFetch(`${process.env.MINIMAX_BASE_URL || 'https://api.minimaxi.com'}/v1/t2a_v2`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: ttsModel, text: '测试', stream: false, voice_setting: { voice_id: 'male-qn-qingse', speed: 1, vol: 1, pitch: 0 }, audio_setting: { format: 'mp3' } }),
  });
  const j = tryJson(r.body);
  const cls = j?.base_resp ? classifyMinimax(j.base_resp) : classifyHttp(r);
  return { ...base, ...cls, latencyMs: Date.now() - t0 };
}

async function probeGateway(id: string, label: string, baseUrl: string, key?: string): Promise<ProviderHealth> {
  const base = { id, label, kind: 'gateway' as ProviderKind, baseUrl };
  if (isPlaceholder(key)) return { ...base, status: 'not_configured', detail: '未设置 API Key' };
  const auth = { Authorization: `Bearer ${key}` };
  const t0 = Date.now();
  const [models, sub, usage] = await Promise.all([
    timedFetch(`${baseUrl}/v1/models`, { headers: auth }),
    timedFetch(`${baseUrl}/v1/dashboard/billing/subscription`, { headers: auth }),
    timedFetch(`${baseUrl}/v1/dashboard/billing/usage?start_date=2020-01-01&end_date=2099-01-01`, { headers: auth }),
  ]);
  const cls = classifyHttp(models);
  const subJ = tryJson(sub.body);
  const usageJ = tryJson(usage.body);
  const balance = extractGatewayBalance(subJ, typeof usageJ?.total_usage === 'number' ? usageJ.total_usage : undefined);
  return { ...base, ...cls, balance, latencyMs: Date.now() - t0 };
}

/**
 * v12.428 —— MJ 通道可用性探测。
 *
 * 病象:网关本身 HTTP 200、健康页报 `ok`,而 **MJ 通道其实一个都没有**。
 * 实测提交 imagine 得到的是「模型 mj_imagine 无可用渠道(distributor)」——
 * 注意这**不是参数问题**:一条不带任何特殊参数的 prompt 报同样的错。
 * 而 `optionalProvider` 对已配置的 key 直接返回 null(注释写着「已配置的会单独探测」),
 * 偏偏 MJ 从来没有那个「单独探测」—— 于是它连一行都不出现在健康页上。
 * 结果:用户看到网关全绿、看不到 MJ 任何信息,**只有真去生成才知道它是死的**。
 *
 * 判据用网关的模型清单,不用提交任务:
 * 提交是要花钱的,通道**可用**时它会真出图 —— 健康检查绝不能是个会扣费的动作。
 * 实测 `/v1/models` 返回 629 个模型、MJ 相关 0 个,与那条报错完全吻合。
 */
async function probeMidjourney(baseUrl: string, key?: string): Promise<ProviderHealth> {
  const base = { id: 'midjourney', label: 'Midjourney (图像)', kind: 'image' as ProviderKind, baseUrl };
  if (isPlaceholder(key)) return { ...base, status: 'not_configured', detail: '未接入 (可选)' };
  const t0 = Date.now();
  const res = await timedFetch(`${baseUrl}/v1/models`, { headers: { Authorization: `Bearer ${key}` } });
  const latencyMs = Date.now() - t0;
  if (res.httpStatus !== 200) return { ...base, ...classifyHttp(res), latencyMs };
  const j = tryJson(res.body);
  const ids: string[] = Array.isArray(j?.data)
    ? j.data.map((m: any) => String(m?.id || '')).filter(Boolean)
    : [];
  const mj = ids.filter((i) => /(^|[^a-z])mj([^a-z]|$)|midjourney/i.test(i));
  if (mj.length === 0) {
    return {
      ...base, status: 'down', latencyMs,
      detail: `网关无 MJ 渠道(模型清单 ${ids.length} 项,无一 MJ)—— 提交会得到「无可用渠道」`,
    };
  }
  return { ...base, status: 'ok', latencyMs, detail: `可用渠道 ${mj.length} 个` };
}

/** 可选/未接入的 provider — 仅看 key 是否配置, 不打网络. */
function optionalProvider(id: string, label: string, kind: ProviderKind, key?: string): ProviderHealth | null {
  if (!isPlaceholder(key)) return null; // 已配置的会单独探测
  return { id, label, kind, status: 'not_configured', detail: '未接入 (可选)' };
}

function pending(id: string, label: string, kind: ProviderKind, key?: string): ProviderHealth {
  return { id, label, kind, status: isPlaceholder(key) ? 'not_configured' : 'unchecked', detail: '' };
}

// Upstream bodies, signed URLs and network errors can contain credentials.
// Never cache them, even for the operator. Preserve the allowlisted diagnostics.
function displayHealth(item: ProviderHealth): ProviderHealth {
  const { baseUrl, detail, ...safe } = item;
  if (['auth_error', 'down', 'out_of_credits', 'misconfigured'].includes(item.status)) {
    if (item.id === 'midjourney' && detail.startsWith('网关无 MJ 渠道(')) return { ...safe, detail: '网关模型清单中没有 MJ 渠道' };
    if (item.id === 'tripo' && /^只剩 [0-9.]+ 积分/.test(detail)) return { ...safe, detail };
    return { ...safe, detail: '' };
  }
  return { ...safe, detail };
}

function result(report: HealthReport, admin: boolean, cached: boolean) {
  const providers = admin ? report.providers : report.providers.map(({balance, detail, ...rest}) => ({ ...rest, detail: '' }));
  return NextResponse.json({ ...report, providers, admin, cached }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(request: NextRequest) {
  return check(request, false);
}

export async function POST(request: NextRequest) {
  return check(request, true);
}

async function check(request: NextRequest, live: boolean) {
  // 登录用户可查看服务状态，显示余额和执行付费探测需要当前管理员授权。
  const _g = requireUser(request);
  if (!_g.ok) return NextResponse.json({ message: _g.message }, { status: _g.status });
  // 在缓存读取之前拦截，避免演示部署显示生产余额或发出计费探针。
  if (process.env.MOCK_ENGINES === '1') {
    return NextResponse.json({ overall: 'demo', providers: [], checkedAt: new Date().toISOString(), cached: false });
  }
  const admin = (await operatorAccess(request)) === 200;
  if (live && (!admin || request.headers.get('sec-fetch-site') === 'cross-site' || request.headers.get('x-confirm-paid-probes') !== 'yes')) {
    return NextResponse.json({ message: 'Operator confirmation required' }, { status: 403 });
  }
  const fresh = live || (admin && request.nextUrl.searchParams.get('fresh') === '1');
  if (!fresh && cache && Date.now() - cache.at < CACHE_TTL) {
    return result(cache.payload, admin, true);
  }

  // v6.9: vectorengine = 补全网关 (TTS/MJ/Kling). 探测用 VECTORENGINE_* (回退 KELING_*)
  const veBase = process.env.VECTORENGINE_BASE_URL || process.env.KELING_BASE_URL || 'https://api.vectorengine.ai';
  const veKey = process.env.VECTORENGINE_API_KEY || process.env.KELING_API_KEY || process.env.VEO_API_KEY;

  // v7.0: 三条 LLM 线 —— 通用(主网关) / 创意(编剧/导演) / MiniMax 全局兜底
  // ⚠️ 探针的 base/key 解析必须与 lib/config.ts 的 creativeBaseURL/creativeApiKey 同序,
  // 否则探针用错 key 会误报 auth_error(实际生成是好的)。两处都是 CREATIVE_* 优先。
  const creativeBase = process.env.CREATIVE_BASE_URL || process.env.DEEPSEEK_BASE_URL || process.env.OPENAI_BASE_URL || 'https://api.deepseek.com/v1';
  const creativeKey = process.env.CREATIVE_API_KEY || process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY;
  const fbBase = process.env.LLM_FALLBACK_BASE_URL || 'https://api.minimaxi.com/v1';
  const fbKey = process.env.LLM_FALLBACK_API_KEY || process.env.MINIMAX_API_KEY;

  const fbModel = API_CONFIG.openai.fallbackModel;

  const chat = live ? probeChatLLM : (id: string, label: string, _base: string, key?: string) => pending(id, label, 'llm', key);
  const probes = await Promise.all([
    chat('primary-llm', `通用 LLM · ${process.env.OPENAI_MODEL || '?'}`, process.env.OPENAI_BASE_URL || 'https://api.minimaxi.com/v1', process.env.OPENAI_API_KEY, process.env.OPENAI_MODEL || 'claude-sonnet-4-6'),
    chat('creative-llm', `创意 LLM · ${process.env.OPENAI_CREATIVE_MODEL || 'deepseek-v4-pro'} (编剧/导演)`, creativeBase, creativeKey, process.env.OPENAI_CREATIVE_MODEL || 'deepseek-v4-pro'),
    chat('minimax-llm-fallback', `MiniMax LLM 兜底 · ${fbModel}`, fbBase, fbKey, fbModel),
    live ? probeMinimaxTTS() : pending('minimax-tts', 'MiniMax TTS', 'tts', process.env.MINIMAX_API_KEY),
    // v12.452:MiniMax 只探 TTS 时,Token Plan 上 TTS 是好的 → 页面一片绿,而视频默认模型 H3 根本调不动。
    // 零成本:只发缺必填参数的请求(套餐校验先于参数校验,两种拒都不建任务);万一建了任务探针当场自停。
    // 钥匙与地址直接取出片代码用的那份(API_CONFIG.minimax:MINIMAX_API_KEY + 归一化去掉 /v1 的 base)——
    // 探针自己读环境变量的话,配成 `…/v1` 时探针打错地址报红、出片却是好的。
    live ? probeMinimaxVideo({
      baseUrl: API_CONFIG.minimax.baseURL,
      key: API_CONFIG.minimax.apiKey,
      fetch: (url, init) => timedFetch(url, init),
    }) : pending('minimax-video', 'MiniMax 视频', 'video', API_CONFIG.minimax.apiKey),
    probeGateway('qingyuntop', 'qingyuntop 网关 (Vidu/聚合视频)', process.env.QINGYUNTOP_BASE_URL || 'https://api.qingyuntop.top', process.env.QINGYUNTOP_API_KEY),
    probeGateway('vectorengine', 'vectorengine 网关 (补全: TTS/MJ/Kling/图像)', veBase, veKey),
  ]);

  // MJ 要真探一次(它是 async)。**不能塞进下面那个不 await 的数组** ——
  // Promise 是 truthy,能过 filter(Boolean),再被序列化成 `{}`,
  // 于是「加了探测」和「没加」在接口输出上一模一样(第一版就是这么废的)。
  const mjHealth = await probeMidjourney(process.env.MJ_BASE_URL || veBase, process.env.MJ_API_KEY);
  // v13.31:配了就探(零成本 GET,不建任务);没配算可选,不进整体判定
  const [seedHealth, tripoHealth] = await Promise.all([probeSeedanceArk((url, init) => timedFetch(url, init)), probeTripo((url, init) => timedFetch(url, init))]);

  // 未接入的可选 provider (仅提示)
  const optionals = [
    mjHealth,
    seedHealth,
    tripoHealth,
    optionalProvider('fal-flux', 'fal / FLUX (图像一致性)', 'image', process.env.FAL_KEY),
    optionalProvider('elevenlabs', 'ElevenLabs (配音)', 'tts', process.env.ELEVENLABS_API_KEY),
    optionalProvider('runway', 'Runway (视频)', 'video', process.env.RUNWAY_API_KEY),
  ].filter(Boolean) as ProviderHealth[];

  const providers = [...probes, ...optionals].map(displayHealth);
  const payload = {
    overall: overallHealth(seedHealth.status === 'not_configured' ? probes : [...probes, seedHealth]), // 整体只看已配置的核心 provider(配了 Seedance 它就是整片视频的第一档)
    checkedAt: new Date().toISOString(),
    providers,
  };
  if (!live) cache = { at: Date.now(), payload };
  return result(payload, admin, false);
}
