/**
 * 「消费方门禁」契约表 —— v12.240。
 *
 * ## 为什么有这个文件
 *
 * v12.218→v12.239 二十多个版本的安全加固里,**同一个病犯了五次**:
 *
 * | 版本 | 我改了(判定/解析层) | 却漏了(消费方) |
 * |---|---|---|
 * | v12.233 | `findCjkFont()` 改开源优先 | `subtitle-burn` 预设、`video-composer` 兜底、`cover-title-burn` 顺序全是硬编码 |
 * | v12.235 | 写了 `assertOutboundUrlSafe` | `fetch` 默认跟随 302,守卫只看初始 URL |
 * | v12.237 | serve-file HTTP 端点验签 | `persistAsset`/`serveFileToLocalPath` 自己解析 `?path=` 直接读盘 |
 * | v12.238 | 把 provider 注册进 registry | plugin chain 默认 off,`generate()` 一次都没被调用 |
 * | v12.239 | 补 IPv6 判定 | 又漏三类隧道写法(NAT64 local-use / Teredo / ISATAP) |
 *
 * 每一次都是**人肉对抗复检**才发现的。复检很贵(五轮 ~340 万 token),而且它只能发现
 * 「已经发生的」——下一次新代码照样可能再犯。所以把这类不变量固化成**入库门禁**:
 * 建立唯一入口,禁止绕过它的写法,新增例外必须显式登记理由。
 *
 * ## 设计原则(每一条都是踩出来的)
 *
 * 1. **每条契约必须对应真实事故** —— 空泛的最佳实践不进表,否则噪音淹没信号。
 * 2. **先剥注释再匹配** —— v12.234 和 v12.239 各踩过一次:解释病根的注释里引用了同一串字符,
 *    把自己的锁弄红了。「把问题讲清楚」不该让门禁报警。
 * 3. **白名单必须带 reason** —— 加白名单 = 显式声明「我知道我在绕过,理由是 X」。
 *    没有理由的白名单条目本身就是违规。
 * 4. **门禁只做静态能做的** —— 有些病(判定只认一种书写形式、注册了但没被调用)静态扫不出来,
 *    这些在 `runtimeGateNotes` 里注明,靠专门的运行时测试兜,不假装门禁覆盖了它们。
 */

export interface GateContract {
  /** 稳定 id(违规报告里显示,白名单按它归类)。 */
  id: string;
  /** 一句话说清这条契约要求什么。 */
  rule: string;
  /** 对应的真实事故 —— 没有事故就不该有契约。 */
  incident: string;
  /** 唯一入口(允许做这件事的地方);仅用于报错信息里的指引。 */
  entry: string;
  /** 匹配「绕过写法」的正则(在**剥掉注释与字符串字面量之后**的代码上跑)。 */
  forbid: RegExp;
  /** 扫描范围:相对仓库根的目录前缀。 */
  scope: string[];
  /**
   * 只在这些 HTTP handler 的函数体内匹配(留空 = 整个文件)。
   * v12.241 清债时发现的精度问题:sentinel 契约叫「不得放行**写**操作」,
   * 但实现是整文件扫,于是 metrics / prompt-ide 这两个**只读 GET**里的哨兵也被判违规。
   * 契约名与实现不符时,该修的是实现,不是往白名单里塞。
   */
  handlerScope?: string[];
  /** 允许的例外 —— 每条都必须写清 why。 */
  allow: Array<{ file: string; why: string }>;
}

/**
 * 静态扫不出来、必须靠运行时测试守的病 —— 在这里如实登记,
 * 避免「门禁绿了 = 这类问题不存在」的错觉(那正是 v12.238 的假绿)。
 */
export const RUNTIME_ONLY_GAPS: Array<{ gap: string; incident: string; guardedBy: string }> = [
  {
    gap: '判定函数只认某一种书写形式(同一语义的其他写法绕过)',
    incident: 'v12.236 `::ffff:7f00:1` 与 `::ffff:127.0.0.1` 同址,正则只认后者;v12.237/239 又漏 6to4/NAT64/Teredo/ISATAP',
    guardedBy: 'tests/v12-236|237|239 的变体穷举用例 —— 新增判定分支时必须同步补「同语义不同写法」的表驱动用例',
  },
  {
    gap: '组件注册了但从未被执行(链路开关默认关)',
    incident: 'v12.238 两个 image provider 注册进 registry 且排序正确,但 plugin chain 默认 off → generate() 一次没跑',
    guardedBy: 'tests/v12-243-provider-reachability.test.ts(**遍历真实注册表**,新 provider 自动纳入)' +
      ' + tests/v12-239-plugin-actually-runs.test.ts(用探针验 withXxxPlugin 的调用机制)',
  },
  {
    gap: '新付费路径未接入成本记账(记账条件与新返回形态不匹配)',
    incident: 'v12.239 两个 provider 返 data: URI,而记账正则只匹配 http(s)|/api/serve-file → 完全不记账',
    guardedBy: 'tests/v12-239-recheck5 的记账条件断言 + 本文件 cost-log-shape 契约(只能查形态,查不了「有没有真记」)',
  },
  {
    gap: '分镜提示词先赋给变量、再作为视频提示词传给引擎(video-prompt-must-be-plain 只认直接传参)',
    incident: 'v12.472 单镜重生经 withStageDirective → videoPrompt、主管线兜底经 sceneDescription → enhancedPrompt,都绕过了直接传参的写法',
    guardedBy: 'tests/v12-472-video-plain-prompt.test.ts(真跑编排器,断言每个引擎**收到**的提示词没有 MJ 语法、正文都在)',
  },
  {
    gap: '登记在 route-engine-call-must-be-registered 白名单里的直调路由,提示词是否真的转了纯文本(白名单按整个文件放行;' +
      '从请求体到引擎中间隔着护栏、运镜增强、模板拼接,静态看不出转没转、在拼接前还是拼接后转)',
    incident: 'v13.18 u2v(同步 / SSE)、首尾帧、试拍、引擎对比、分镜局部重绘把请求体里的 `--ar 9:16 --no text` 原样发给引擎;' +
      '试拍 / 引擎对比若拼好模板再转,用户的 `--no X` 会把模板后面逗号隔开的词当成它的值,改写成「no cinematic style」',
    guardedBy: 'tests/v13-18-route-plain-prompt.test.ts(真跑每条路由,断言引擎**收到**的提示词没有 MJ 语法、正文与 `no X` 都在,' +
      '含中文贴着 `--` 与「先转再拼」两种用例)',
  },
  {
    gap: '分镜资产先解析再取字段(JSON.parse(x.data).description、parseData(r).description、d.description)—— storyboard-text-must-use-storyboardText 只认分镜变量直接取',
    incident: 'v13.9 续跑断点(d.description)、全局单镜重生(JSON.parse(sbAsset.data).description)、片段重拍(parseJson(sb.data)?.description)、决策日志(d.prompt)都是这种写法',
    guardedBy: 'tests/v13-9-storyboard-text.test.ts(真库真路由,description-only 与 prompt-only 两种分镜行各跑一遍,断言引擎 / MJ / 视觉质检**收到**的文字)',
  },
  {
    gap: '通用「按类型取资产」函数把 \'storyboard\' 当参数传进去(firstMedia(type)、cnt(type))、listAssetsByType 跨行调用,' +
      '或对全部资产做聚合而代码里不出现 storyboard 字样 —— storyboard-row-must-use-latest 只认单行内的具体写法',
    incident: 'v13.10 模板预览 firstMedia(\'storyboard\')(ORDER BY shot_number LIMIT 1 取到旧图)、导演台 cnt(\'storyboard\')(SHOTS 数的是行数)、' +
      '列表页示意图徽章(按全部资产行计数,把已被重生替换的旧 mock 分镜也算上)都是这种写法,正则扫不到',
    guardedBy: 'tests/v13-10-storyboard-latest-row.test.ts(真库造多行镜头,真跑各路由 / 组件,断言引擎收到最新行的首帧和文字、每镜只调用一次)',
  },
];

export const CONTRACTS: GateContract[] = [
  {
    id: 'script-asset-must-use-pickScriptAsset',
    rule: '读 script 资产必须走 lib/script-asset 的 pickScriptAsset,禁止直接取 scriptRows[0] / scriptAssets[0]',
    incident:
      'v12.381:一个项目的 script 资产可以有好几条 —— 主稿 +「一键多语」产出的 script-<lang> + script-original 备份。' +
      'listAssetsByType 是 ORDER BY shot_number,而 script 的 shot_number 全是 NULL,顺序实际由插入次序决定。' +
      'localize 自己写了一份过滤、pull-sheet 与 recompose 各自直接取 [0] —— 三份实现三种行为。' +
      'v12.381 立了唯一入口却**只手工接了三个消费方**,v12.383 的全仓扫描又挖出三个漏网的:' +
      'pull-sheet/import(读写都落在 [0],CSV 回灌会把改动 merge 进俄语稿、主稿一字未改,接口还是 200)、' +
      'pull-sheet/replicate(用俄语台词和角色名起一个全新项目)、pull-sheet/save-template。' +
      '手工枚举消费方漏了一半 —— 这正是本门禁存在的理由。',
    entry: 'pickScriptAsset(rows, language) from lib/script-asset',
    // 只拦「script 资产数组取第一条」这个具体写法。变量名两种拼法都收 ——
    // 实测仓库里 recompose 叫 scriptAssets、pull-sheet 系叫 scriptRows。
    // issue #2 第二部分又挖出 9 处换了写法的:covers 叫 scripts[0]、自愈补拍 (await listAssetsByType(…))[0]、
    // 导演评审 .find(type === 'script')、续跑断点取**最后**一条 scriptRows[length - 1](拿到的正是翻译稿)、
    // 时间线 / 导出 / 项目列表用 SQL ORDER BY updated_at。变量名千变万化,正则只收得住这几种;
    // 其余由 tests/script-asset-readers.test.ts 按文件查(读 script 资产的文件必须引用 lib/script-asset)。
    forbid: /\bscripts?(Assets|Rows)?\s*\[\s*0\s*\]|\bscript(Assets|Rows)\s*\[\s*script(Assets|Rows)\.length|listAssetsByType\([^)]*['"]script['"]\s*\)\s*\)\s*\[|\.find\(\s*(?:\([^()]*\)|\w+)\s*=>[^)]*\.type\s*===\s*['"]script['"]/,
    scope: ['app/api', 'lib', 'services'],
    allow: [],
  },
  {
    id: 'outbound-fetch-must-use-safeFetch',
    rule: '任何服务端出站 HTTP 必须走 lib/ssrf-guard 的 safeFetch(它逐跳重验重定向),禁止裸 fetch(',
    incident:
      'v12.235:assertOutboundUrlSafe 只校验初始 URL,而 fetch 默认 redirect:follow —— ' +
      '攻击者用自己控制的公网地址 302 到 169.254.169.254,整道 SSRF 防线被完整绕过。',
    entry: 'safeFetch(url, init) from lib/ssrf-guard',
    /**
     * **拦所有裸 fetch,靠文件级白名单 + 必填理由放行。**
     *
     * 这条正则改过两版,两版都错,记下来:
     *
     * · **第一版**「拦所有 fetch」→ 一跑 60 处,绝大多数是打固定端点,噪音必然逼人狂加白名单。
     * · **第二版**「只拦 `fetch(` 后跟裸标识符」→ 噪音降到 24 处,但**自查发现 8 种写法漏 7 种**:
     *   `fetch(obj.url)`、`fetch(arr[0])`、**`fetch(body.imageUrl)`(直接来自请求体!)**、
     *   `` fetch(`${userUrl}`) ``、`const f = fetch; f(url)`、`globalThis.fetch(url)`、跨行调用。
     *   一个漏掉「直接 fetch 请求体字段」的 SSRF 门禁,等于没有。
     *
     * 错在哪:我想用正则区分「URL 来自配置」和「URL 来自数据流」—— 这**静态根本做不到**,
     * `fetch(`${A}/x`)` 里的 A 是常量还是用户输入,正则看不出来。硬猜的结果就是漏 7/8。
     *
     * 所以第三版**不猜了**:拦所有裸 fetch,例外走文件级白名单**并强制写明 URL 来源**。
     * 代价是白名单变长(一次性),换来的是:**新写一个 fetch 就必须回答「这个 URL 从哪来」** ——
     * 而这恰恰是这套门禁存在的全部意义。
     */
    forbid: /(?<![\w.$])fetch\s*\(|globalThis\s*\.\s*fetch|=\s*fetch\s*[;,)\n]/,
    scope: ['lib/', 'services/', 'app/api/'],
    allow: [
      { file: 'lib/ssrf-guard.ts', why: 'safeFetch 的实现本体,它必须调裸 fetch' },
      { file: 'lib/fetch-timeout.ts', why: 'v12.304:纯超时装饰器(AbortController + clearTimeout),不解析也不改写 URL —— SSRF 判断权留在调用方。刻意不内建 safeFetch:现有四个消费方(veo/minimax/kling/happyhorse)的 base URL 来自配置,自托管网关常在内网,套守卫会误拒真实部署。**新增调用方必须单独评估**是否该改走 safeFetch' },
      { file: 'lib/image-providers/openrouter-image.ts', why: 'v12.96 既有档,固定打 openrouter.ai 常量域名,不接受用户 URL' },
      { file: 'lib/llm-client.ts', why: 'LLM 网关地址来自 env 配置而非请求输入,且不跟随到用户可控目标' },
      // ── v12.241 清存量债时逐个核实后登记的例外 ──
      // 各引擎 service 的 fetchWithTimeout(url, init) 包装:url 由本 service 用配置好的 base 拼出,
      // 不接受请求体输入;真正的外部 URL 消费方(拉媒体的那些)已在本轮改走 safeFetch。
      { file: 'services/fal-flux.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/grok-imagine.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/kling.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/lipsync-providers.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/ltx.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/midjourney.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/minimax.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/seedance.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'services/veo.service.ts', why: 'fetchWithTimeout 包装,url 由 service 内部按配置 base 构造' },
      { file: 'lib/broll.ts', why: 'u 是上一行拼好的 api.pexels.com 固定端点常量,启发式把它当变量了(保守误报)' },
      { file: 'lib/storage.ts', why: 'S3 端点由 cfg.endpoint/bucket 构造;自托管 MinIO 常在内网,过 SSRF 守卫反而会拒真实部署' },
      { file: 'lib/email-sender.ts', why: 'RESEND_API 是模块内常量,SendGrid 也是写死的域名' },
      { file: 'lib/sse-client.ts', why: '浏览器端 SSE 订阅工具,不是服务端出站' },
      { file: 'lib/lipsync-providers/builtins.ts', why: 'url 来自 LIPSYNC_API_URL 配置;自托管 wav2lip 常在内网,守卫会误拒' },
      { file: 'lib/image-providers/example-replicate.ts', why: '示例文件;pollUrl 来自 replicate 上游响应的自家轮询地址' },
      { file: 'services/comfyui.service.ts', why: 'ComfyUI 多为自托管(localhost/内网),需显式配 COMFYUI_URL 才启用,过守卫会拒掉真实部署' },
      { file: 'app/api/health/providers/route.ts', why: 'timedFetch 探测的是代码里写死的各家健康检查端点' },
      { file: 'app/api/projects/[id]/anytext-cover/route.ts', why: 'apiUrl 来自 ANYTEXT_API_URL 配置,自托管服务常在内网' },
      // ── v12.242:契约改为「拦所有裸 fetch」后,逐个核实并按类登记 ──
      // 统一判据:URL 由**配置好的 base + 代码里写死的路径**拼成,不含请求体字段。
      // 真正吃外部 URL 的消费方(voice-clone 的音样、url-to-brief 的商品页、拉媒体那几处)
      // 已全部改走 safeFetch —— 它们不在这张表里。
      { file: 'services/*.service.ts', why: '各引擎 service:URL = 本 service 的配置 baseURL + 写死的 API 路径' },
      { file: 'lib/image-providers/*', why: '图像 provider:URL = 配置 base + 该家写死的端点路径' },
      { file: 'lib/tts-providers/*', why: 'TTS provider:URL = 配置 base + 写死的端点路径' },
      { file: 'lib/video-providers/*', why: '视频 provider:URL = 配置 base + 写死的端点路径' },
      { file: 'lib/api-client.ts', why: 'URL = API_BASE 常量 + 调用方给的**内部**路径,不接受外部 URL' },
      { file: 'lib/character-traits.ts', why: 'URL = API_CONFIG.openai.baseURL + /chat/completions(写死)' },
      { file: 'lib/model-scan.ts', why: 'URL = 待探测网关的 spec.baseUrl(来自配置清单)+ 写死的 /models、/chat/completions' },
      { file: 'lib/image-tools/bg-removal.ts', why: 'backend.url 来自 BG_REMOVAL_URL 配置;rembg 服务多为自托管内网,过守卫会拒真实部署' },
      { file: 'services/hybrid-orchestrator.ts', why: 'URL = 配置的 apiBase/base + 写死的 /v1/images/generations' },
      { file: 'app/api/polish-script/route.ts', why: 'URL = 配置的 a.baseURL + 写死的 /chat/completions' },
      { file: 'app/api/test-llm/route.ts', why: 'URL = API_CONFIG.openai.baseURL + 写死路径(连通性自检端点)' },
      { file: 'app/api/projects/[id]/ad-workshop/route.ts', why: '`${origin}${path}` 打**本站自己**的内部 API,origin 由服务端算出、path 写死' },
      { file: 'app/api/projects/[id]/heal-shots/route.ts', why: '`${origin}/api/projects/{id}/recompose` 打本站自己的内部 API' },
    ],
  },
  {
    id: 'servefile-url-must-be-signed',
    rule: '生成 /api/serve-file?path= 链接必须走 serveFilePathUrl()(带 HMAC 签名),禁止手拼',
    incident:
      'v12.236:?path= 只做「登录 + 目录白名单」,成片名是 final-<时间戳>.mp4 —— ' +
      '任何登录用户拿到路径即可下载他人成片。改为签名能力 URL 后,手拼的一律无效。',
    entry: 'serveFilePathUrl(absPath) from lib/serve-file-sign',
    forbid: /\/api\/serve-file\?path=\$\{encodeURIComponent\(/,
    scope: ['lib/', 'services/', 'app/'],
    allow: [
      { file: 'lib/serve-file-sign.ts', why: '签名函数本体,唯一合法的手拼点' },
    ],
  },
  {
    id: 'servefile-param-must-be-verified',
    rule: '解析 ?path= 取本地路径后读盘,必须经 resolveVerifiedServeFilePath()(验签 + 白名单)',
    incident:
      'v12.237:v12.236 只给 HTTP 端点验签,漏了 persistAsset / serveFileToLocalPath 两条**服务端本地读盘路径** —— ' +
      'cameo/pull-sheet/video-anchor 把用户 body 的 ?path= 喂进来即可读任意文件。签了前门,漏了侧门。',
    entry: 'resolveVerifiedServeFilePath(url) from lib/serve-file-sign',
    // 手工从 serve-file URL 里抠 path 参数 = 绕过验签
    forbid: /searchParams\.get\(\s*['"]path['"]\s*\)|URLSearchParams\([^)]*\)\.get\(\s*['"]path['"]\s*\)/,
    scope: ['lib/', 'services/', 'app/api/'],
    allow: [
      { file: 'lib/serve-file-sign.ts', why: 'resolveVerifiedServeFilePath 的实现本体 —— 它必须先取出 path 参数才能验签' },
      { file: 'app/api/serve-file/route.ts', why: 'serve-file 路由自身:取参后立刻 verifyServeFileSig' },
      { file: 'services/video-composer.ts', why: 'downloadFile 只处理**本进程刚生成**的内部 URL,不接受请求体输入' },
      { file: 'app/api/projects/[id]/audio-check/route.ts', why: '只对已通过 requireProjectAccess 的本项目资产做 ffprobe' },
    ],
  },
  {
    id: 'cjk-font-must-be-resolved',
    rule: 'CJK 字体一律经 findCjkFont() / resolveCjkFontName() 解析,禁止硬编码系统专有字体路径或字体名',
    incident:
      'v12.233 只改了解析函数就宣布「字体 EULA 已合规」,而真正把字形烧进成片的三条路径 ' +
      '(video-composer 两处硬编码、subtitle-burn 四个平台预设、cover-title-burn 候选顺序)原封不动;' +
      'v12.239 又发现 fontForLanguage 的 ko/ja 分支仍返回 Apple 专有字体名。',
    entry: 'findCjkFont() / resolveCjkFontName() from lib/text-control、lib/subtitle-burn',
    forbid: /['"`][^'"`]*\/System\/Library\/Fonts\/[^'"`]*['"`]|['"`](PingFang SC|Hiragino Sans|Apple SD Gothic Neo|STHeiti[^'"`]*)['"`]/,
    scope: ['lib/', 'services/', 'app/'],
    allow: [
      { file: 'lib/text-control.ts', why: '字体候选表本体:系统字体作为最后兜底登记在此,并标注 EULA 限制' },
      { file: 'lib/polish-docx.ts', why: '导出的是 Word HTML(.doc),font-family 只是让 Word 在本机查找字体,不嵌入字形,故不涉 EULA 分发' },
      { file: 'lib/script-export.ts', why: 'v12.241 已把思源/Noto 提到 font-family 首位,系统字体只作末位回退;正则查的是「出现」而非「排序」,故登记为例外' },
    ],
  },
  {
    id: 'burned-text-must-be-laid-out',
    rule: '往画面里烧字必须先按画面宽度排版(lib/text-fit),再经 lib/ass-text 的 assFilter 或 lib/subtitle-burn 交给 libass,禁止直接写 drawtext',
    incident:
      '字幕、片头片尾卡、封面标题、品牌片头、平台导出五处各写各的:都按画面高度定字号、都不看画面宽度,竖屏一行超过九个来字就从左右切掉,' +
      'ffmpeg 照样退出码 0。其中三处用 drawtext,标题里带 % 时整行字消失(drawtext 把它当展开指令),同样不报错。',
    entry: 'fitTitle() / planForFrame() from lib/text-fit;buildTextAss() / assFilter() from lib/ass-text',
    forbid: /drawtext=/,
    scope: ['app/', 'lib/', 'services/'],
    allow: [
      { file: 'lib/ai-watermark.ts', why: '「AI 生成」角标:右上角固定位置的一小行短文本(缺省 AI-GENERATED),会撑破滤镜串的字符先去掉' },
      { file: 'services/subtitle.service.ts', why: 'v2.12 的 drawtext 字幕动效生成器:没有产品代码调用,只有单测在用' },
    ],
  },
  {
    id: 'external-io-must-have-timeout',
    rule: '出站请求必须带超时(signal),否则慢速上游可无限占用连接',
    incident:
      'v12.239:gemini-image 的参考图拉取 safeFetch(url, {}) 传空 init,而外层 120s 只覆盖最终那次调用 —— ' +
      '慢速流(1KB/s 吐 12MB)× 3 并发能把连接挂住数小时。',
    entry: 'AbortSignal.timeout(ms) 或 AbortController',
    // 空 init 的 safeFetch 调用 = 没有超时
    forbid: /safeFetch\([^,)]+,\s*\{\s*\}\s*\)/,
    scope: ['lib/', 'services/', 'app/api/'],
    allow: [],
  },
  {
    id: 'sentinel-must-not-pass-writes',
    rule: "写 handler 里出现 = '__no_auth__' 时,同一 handler 内必须有真守卫",
    incident:
      'v12.234/236:身份解析失败后赋哨兵**然后继续执行** —— review-status 可 approve 任意项目、' +
      'save-template 可读任意项目元数据、global-assets 可匿名写入。哨兵的语义是「查空」,不是「无身份也放行」。',
    entry: 'requireUser / requireProjectAccess / guardPaidEndpoint',
    forbid: /=\s*['"]__no_auth__['"]/,
    scope: ['app/api/'],
    handlerScope: ['POST', 'PUT', 'PATCH', 'DELETE'], // 只读 GET 用哨兵查空是安全默认,不算违规

    allow: [
      { file: 'lib/repos/pipeline-job-repo.ts', why: '仓储层用哨兵做「查不到就返空集」的安全默认,不是放行' },
    ],
  },
  {
    id: 'dangerous-env-switch-must-die-in-prod',
    rule: '能削弱安全的 env 开关,必须在 NODE_ENV=production 下强制失效',
    incident:
      'v12.222 PLAN_GATE_DISABLED 可在生产穿墙;v12.236 DEMO_ADMIN=1 让 demo 账号首次 seed 即 admin —— ' +
      '开发者把整份 env 拷到生产就把 admin 接口交给了公开凭据。「配错就等于不设防」的开关必须自己死掉。',
    entry: "if (... && process.env.NODE_ENV === 'production') 强制忽略并告警",
    // 这条不做正则拦截(写法太多),仅登记;实际检查在下面的 envSwitchAudit
    forbid: /(?!)/, // 永不匹配 —— 见 auditEnvSwitches
    scope: [],
    allow: [],
  },
  {
    id: 'storyboard-text-must-use-storyboardText',
    rule: '读分镜资产的文字必须走 lib/storyboard-text 的 storyboardText,禁止直接取 sb.data.description / boardData.description 一类字段',
    incident:
      'v13.9:分镜文字有两种存法 —— 创建页 / 主管线写 data.description,重生分镜图与九宫格选定**插入新行**、只写 data.prompt。' +
      '读取方各认一种:项目页「改一镜」、续跑断点、4K 重渲、Cameo 重画、视觉质检、导演审核、项目页卡片只认 description,' +
      '决策日志只认 prompt。本机库 243 镜里 53 镜的最新分镜行只有 prompt:续跑给视频引擎发空串、还把空串回写进这一镜所有分镜行,' +
      'Cameo 重画让 MJ 按「Shot 3」出图,4K 重渲发的是资产名。',
    entry: 'storyboardText(data) from lib/storyboard-text(description 优先,没有再用 prompt;交给视频引擎前仍要 toPlainPrompt)',
    // 只拦「分镜变量直接取 description」这个最常见的写法(项目页、节点图、Cameo、导演审核当时都是这么写的)。
    // 先解析再取(JSON.parse(x.data).description、parseData(r).description、d.description)变量名不定、
    // 静态分不清是分镜还是角色 / 场景,登记在 RUNTIME_ONLY_GAPS,由 tests/v13-9 真跑各入口守。
    forbid: /\b(?:sb|sbAsset|sbRow|board|boardData)\??\.(?:data\??\.)?description\b/,
    scope: ['app/', 'lib/', 'services/', 'components/', 'hooks/', 'stores/'],
    allow: [],
  },
  {
    id: 'storyboard-row-must-use-latest',
    rule: '按镜读分镜资产行必须走 lib/storyboard-latest 的 latestStoryboardByShot(服务端 listLatestStoryboards / getLatestStoryboard),' +
      '禁止 listAssetsByType(…, \'storyboard\')、手写 type = \'storyboard\' 的 SQL、按 type === \'storyboard\' 自己过滤',
    incident:
      'v13.10:重生分镜图与九宫格选定**插入新行**,一镜可以有好几行(本机库 243 镜里 53 镜多行,最新行都是重生 / 选定行)。' +
      '读取方三种口径并存:项目级单镜重生 / 4K / 续跑取最新;全局单镜重生、批量补渲、片段重拍、EDL / AAF、片头封面、' +
      'shot-spec / param-sync 写回取第一行(旧行),口型渲染按 version DESC 一镜都取不到新行 —— 用户重生 / 选定的图被忽略;' +
      '整阶段重做视频、视觉质检、跑偏检测、导演审核、项目页卡片全取 —— 同一镜每行各付费出一次片 / 审一次图,最后谁赢不确定。' +
      'v13.9 只收口了「从哪个字段取」。立项时点名 12 处,全仓扫出 40 处;下面的正则在改前代码上命中 38 行,其余是通用按类型取 / 不写 storyboard 字样的聚合(见 RUNTIME_ONLY_GAPS)。',
    entry: 'latestStoryboardByShot(rows) / latestStoryboardForShot(rows, n) from lib/storyboard-latest;' +
      ' listLatestStoryboards(projectId) / getLatestStoryboard(projectId, n) from lib/repos/asset-repo',
    // 四种写法:listAssetsByType 取分镜、SQL 里写死 type = / IN ('storyboard')、.get/.all/.query 绑定 'storyboard' 参数、
    // 按 .type === / !== 'storyboard' 自己过滤(含反写)。改前在 d90316b3 上命中 38 行、改后 0 行(登记的例外除外)。
    // 通用按类型取的函数(firstMedia(type)、cnt(type))和跨行调用静态查不到,登记在 RUNTIME_ONLY_GAPS。
    forbid: new RegExp([
      String.raw`listAssetsByType\s*\([^)]*['"]storyboard['"]`,
      String.raw`\btype\s*(?:=|IN\s*\()[^)]*'storyboard'`,
      String.raw`\.(?:get|all|query)\s*(?:<[^>]*>)?\s*\([^)]*['"]storyboard['"]`,
      String.raw`\.type\s*[!=]==?\s*['"]storyboard['"]`,
      String.raw`['"]storyboard['"]\s*[!=]==?\s*\w+\??\.type\b`,
    ].join('|')),
    scope: ['app/', 'lib/', 'services/', 'components/', 'hooks/', 'stores/'],
    allow: [
      { file: 'lib/repos/asset-repo.ts', why: 'listLatestStoryboards / getLatestStoryboard 的实现本体:取出全部分镜行再交给 latestStoryboardByShot' },
      { file: 'app/api/projects/route.ts', why: '列表页按用户一次取全部项目,不能逐个项目载入分镜行:封面候选的 SQL 把同镜次序写成与 latestStoryboardByShot 一致的 created_at → updated_at → id 倒序;示意图计数单取一次分镜选行字段交给 latestStoryboardByShot 判谁被替换。两处都由 tests/v13-10 断言' },
    ],
  },
  {
    id: 'video-prompt-must-be-plain',
    rule: '分镜提示词交给视频引擎前必须过 toPlainPrompt,禁止把 board.prompt / storyboard.prompt 直接当视频提示词参数',
    incident:
      'v12.472:分镜提示词是给 MJ 出图写的(画幅参数写死 16:9、风格化、角色权重、`--no` 负面词),审片重生、agent-orchestrator ' +
      '的六个引擎分支把它原样发给 Veo / MiniMax / Vidu / 可灵,单镜重生与主管线兜底经变量中转也一样。' +
      '这几家画幅都走独立字段、没有一家定义 `--` 语法 —— 竖屏项目的请求里画幅字段写 9:16,正文里的画幅参数却是 16:9。',
    entry: 'toPlainPrompt(prompt) from lib/midjourney-params(lib/prompt-filter 再导出);插件链由视频注册表派发处统一转',
    // 只拦「提示词参数位直接是 X.prompt」这个具体写法(HappyHorse 提示词在第 0 位、首尾帧在第 2 位,故 0–2 个前置参数)。
    // 先赋给变量再传的中转写法静态查不到,登记在 RUNTIME_ONLY_GAPS,由 tests/v12-472 真跑编排器守。
    forbid: /\.(?:generateVideo\w*|generateFirstLastFrame|regenerateShotAt4K)\s*\((?:[^,()]*,){0,2}\s*(?:board|storyboard|sb)\.prompt\s*[,)]/,
    scope: ['app/', 'lib/', 'services/'],
    allow: [],
  },
  {
    id: 'route-engine-call-must-be-registered',
    rule: 'app/api 路由禁止自己调引擎服务出视频 / 局部重绘(generateVideo* / generateFirstLastFrame / regenerateShotAt4K / editImage),' +
      '要走编排器或视频 / 图像注册表(派发处统一转纯文本);确需直调的登记在 allow,写明提示词在哪一步转的纯文本、由哪个测试真跑守',
    incident:
      'v13.18:video-prompt-must-be-plain 只认 `board.prompt` 直接传参。u2v(同步 / SSE)、首尾帧、试拍、引擎对比、分镜局部重绘' +
      '自己 new MiniMax / 可灵 / Vidu / Veo / fal 直调,提示词来自请求体、经变量中转 —— 用户贴进来的 `--ar 9:16 --no text` 原样发给引擎,' +
      '这条门禁一条都没拦到(4K 重渲同款在 v13.9 才修)。新路由再这么写,至少要在这里停一下。',
    entry: 'HybridOrchestrator(regenerateShot / generateImage)或 lib/video-providers/registry、lib/image-providers/registry;' +
      '直调前过 toPlainPrompt(lib/midjourney-params)',
    // 只认调用写法,不认是谁的方法:app/api 里这几个方法名只有引擎服务有(编排器出视频走 regenerateShot,不叫这些名字)。
    // 白名单按文件放行 —— 文件里的提示词到底转没转,静态看不出,登记在 RUNTIME_ONLY_GAPS,由 tests/v13-18 真跑守。
    forbid: /\.(?:generateVideo\w*|generateFirstLastFrame|regenerateShotAt4K|editImage)\s*\(/,
    scope: ['app/api/'],
    allow: [
      { file: 'app/api/u2v/route.ts', why: '图生视频按时长点名 MiniMax / 可灵 / Vidu(routeVideoByDuration,SSE 版也用它);运动描述在运镜增强之前过 toPlainPrompt,tests/v13-18 三档真跑' },
      { file: 'app/api/u2v-flf/route.ts', why: '可灵首尾帧注册表没有对应入口;运动描述在运镜增强之前过 toPlainPrompt,首选与 MiniMax 兜底都由 tests/v13-18 真跑' },
      { file: 'app/api/preview-shot/route.ts', why: '建项目前的试拍,没有项目上下文可给编排器;视频段用转过纯文本的 idea / style 重拼模板(先转再拼),tests/v13-18 真跑' },
      { file: 'app/api/tools/video-compare/route.ts', why: '引擎对比要每家吃同一首帧同一句,不能走注册表的降级链;idea / style 先转纯文本再拼模板,tests/v13-18 真跑' },
      { file: 'app/api/projects/[id]/regenerate-storyboard/route.ts', why: '局部重绘是 fal Kontext 指令式编辑,图像注册表没有编辑入口;focusHint(或兜底的出图提示词)先过 toPlainPrompt,tests/v13-18 真跑' },
      { file: 'app/api/projects/[id]/regenerate-shot-4k/route.ts', why: '4K 重渲点名出 4K 的引擎(方舟 Seedance 2.0 / 2.5 标准版,或可灵 kling-v3 的 4k 档),不能被注册表降级到出不了 4K 的别家;提示词在 withStageDirective 之前过 toPlainPrompt,库里分镜文字由 tests/v13-9、请求体 prompt 由 tests/v13-18 真跑' },
    ],
  },
  {
    id: 'ffmpeg-binary-must-use-ffmpeg-bin',
    rule: '取 ffmpeg / ffprobe 必须经 lib/ffmpeg-bin(FFMPEG_PATH / FFPROBE_PATH 优先),禁止自己 import ffmpeg-static / ffprobe-static / fluent-ffmpeg、' +
      '禁止 setFfmpegPath / setFfprobePath、禁止按名字或写死路径调 ffmpeg / ffprobe、禁止自己读 FFMPEG_PATH 一类变量',
    incident:
      'v13.8:README 许可证表、modelscope-intro、license-check 都写「改用系统 ffmpeg(设 FFMPEG_PATH)」,而代码从不读它 —— ' +
      'composer 的 resolveFFmpegPath 无条件 setFfmpegPath(连 fluent-ffmpeg 自己对 FFMPEG_PATH 的读取也盖掉),' +
      '本地 2D 口型只认 LIPSYNC_FFMPEG_PATH,另有 6 个模块各自 import ffmpeg-static 再 setFfmpegPath(fluent-ffmpeg 的路径是进程级全局,' +
      '谁最后加载谁说了算),3 个模块按名字直调 ffprobe(没装系统 ffmpeg 的机器上成片体检永远「未知」)。' +
      'Linux 上从源码装的用户因此只能用 ffmpeg-static 7.0.2:没有 drawtext、不认「变速后接 xfade」(v13.6 实测),没有任何官方途径换掉。',
    entry: 'resolveFFmpegPath() / resolveFFprobePath() / locateFFmpeg() / { ffmpeg }(已配置的 fluent-ffmpeg) from lib/ffmpeg-bin',
    // 五种绕过写法(在剥掉注释、保留字符串的代码上逐行匹配):
    //   ① 引包:'ffmpeg-static' / 'ffprobe-static' / 'fluent-ffmpeg'(含 'ffmpeg-static/package.json' 这种子路径);
    //   ② 改 fluent-ffmpeg 的全局路径:.setFfmpegPath( / .setFfprobePath(;
    //   ③ 按名字调:恰好是 'ffmpeg' / 'ffprobe' 的字符串(execFile('ffprobe', …)、`|| 'ffmpeg'` 兜底),
    //      或以 "ffmpeg -" 开头的 shell 命令串,或 which / where / command -v 探测;
    //   ④ 写死路径:以 /ffmpeg、/ffprobe 结尾的字符串('/usr/bin/ffmpeg'、'node_modules/ffmpeg-static/ffmpeg');
    //   ⑤ 自己读选择二进制的环境变量:process.env.FFMPEG_PATH / FFPROBE_PATH / LIPSYNC_FFMPEG_PATH。
    // 报错文案里提到「FFMPEG_PATH / ffmpeg-static」不算(不是被引号单独包住的包名,也不是 process.env 读取)。
    forbid: new RegExp([
      String.raw`['"\x60](?:ffmpeg-static|ffprobe-static|fluent-ffmpeg)(?:/[^'"\x60]*)?['"\x60]`,
      String.raw`\.setFf(?:mpeg|probe)Path\s*\(`,
      String.raw`['"\x60](?:ffmpeg|ffprobe)(?:\.exe)?['"\x60]`,
      String.raw`['"\x60]\s*(?:ffmpeg|ffprobe)(?:\.exe)?\s+-`,
      String.raw`['"\x60][^'"\x60]*\b(?:which|where|command\s+-v)\s+ff(?:mpeg|probe)\b`,
      String.raw`['"\x60][^'"\x60\s]*/(?:ffmpeg|ffprobe)(?:\.exe)?['"\x60]`,
      String.raw`process\.env\.(?:FFMPEG_PATH|FFPROBE_PATH|LIPSYNC_FFMPEG_PATH)\b`,
    ].join('|')),
    scope: ['app/', 'lib/', 'services/', 'components/', 'hooks/', 'scripts/'],
    allow: [
      { file: 'lib/ffmpeg-bin.ts', why: '唯一入口本体:解析顺序、包目录拼路径、给 fluent-ffmpeg 设全局路径都只在这里' },
      { file: 'scripts/make-v6-gif.mjs', why: '开发期 README 动图脚本,node 直接跑 .mjs、读不了 TS 入口,不在产品运行路径上;要换二进制用 ffmpeg-static 自带的 FFMPEG_BIN' },
      { file: 'scripts/capture-gifs.mjs', why: '开发期 README 动图脚本,node 直接跑 .mjs、读不了 TS 入口,不在产品运行路径上;要换二进制用 ffmpeg-static 自带的 FFMPEG_BIN' },
      { file: 'scripts/license-check.mjs', why: '许可证门禁的已登记 copyleft 名单以包名为键(ffmpeg-static),只读 license 字段、不调二进制' },
    ],
  },
  {
    id: 'tts-language-must-follow-project',
    rule: '给一句台词定配音语种必须走 lib/project-language 的 lineLanguage(项目语言, 文字),禁止直接 ttsLangCode(detectLanguage(文字))',
    incident:
      'issue #2:创建时选的剧本语言原来不落库,整片配音(shot-audio)、单句重录(voice-retake)、项目解说(narration-synth)' +
      '各自按这句文字现判语种 —— 当时 detectLanguage 只分得出中 / 英:俄语、日语、韩语判成中文,西法德葡判成英文' +
      '(现在能分出日、韩、俄,西法德葡仍然判成英文),于是俄语项目重配一句,发给配音引擎的语种码是 zh-CN。按文字现判最早是 v12.6.1 写进 narration-synth 的,' +
      'v12.311 把另外两处从写死 zh-CN 改成同样的写法(「与 narration-synth 同一口径」)—— 一处的局限抄成了三处。',
    entry: 'lineLanguage(projectLanguage, text) from lib/project-language(项目记了语言且和文字对得上 → 项目语言;否则仍按文字判)。' +
      '没有项目的调用方传 null / 不传即可',
    forbid: /\bttsLangCode\(\s*detectLanguage\(/,
    scope: ['app/', 'lib/', 'services/'],
    allow: [],
  },
];

/**
 * 需要「生产强制失效」的危险开关清单 —— 扫描器会检查每个开关所在文件里
 * 确实存在 production 门控。比正则拦截更准,也更好维护。
 */
export const DANGEROUS_ENV_SWITCHES: Array<{ name: string; file: string; why: string }> = [
  { name: 'PLAN_GATE_DISABLED', file: 'lib/plan-gate.ts', why: '关掉套餐门禁 = 免费用户可消费高价引擎(v12.222)' },
  { name: 'DEMO_ADMIN', file: 'lib/db.ts', why: 'demo 账号提权为 admin,而 demo 凭据是公开的(v12.236)' },
  { name: 'SSRF_ALLOW_PRIVATE', file: 'lib/ssrf-guard.ts', why: '放行内网出站 = SSRF 守卫整体失效(v12.234)' },
];
