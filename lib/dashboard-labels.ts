import type { Locale } from './i18n';
import type { ProjectStatusMeta } from './project-status';

// Dynamic copy emitted by dashboard helpers and UI enums. Data from projects,
// including names, prompts and descriptions, is never used as a translation key.
type Row = [string, string, string, string, string];
const column = { 'zh-TW': 0, en: 1, ja: 2, ko: 3, ru: 4 } as const satisfies Record<Exclude<Locale, 'zh-CN'>, number>;
const labels: Record<string, Row> = {
  '常用操作': ['常用操作', 'Shortcuts', 'よく使う操作', '자주 쓰는 작업', 'Быстрые действия'],
  '全局搜索': ['全域搜尋', 'Search workspace', '全体検索', '전체 검색', 'Поиск по студии'],
  '搜索项目、镜头、角色或任务': ['搜尋專案、鏡頭、角色或任務', 'Projects, shots, characters or jobs', '作品・ショット・キャラ・タスク', '프로젝트, 샷, 캐릭터, 작업', 'Проекты, кадры, герои и задачи'],
  '匹配结果': ['符合結果', 'Matches', '検索結果', '검색 결과', 'Результаты'],
  '检索失败，请重试': ['搜尋失敗，請重試', 'Search failed. Try again.', '検索できません。再試行してください', '검색 실패. 다시 시도하세요', 'Ошибка поиска. Повторите попытку'],
  '正在查找…': ['正在搜尋…', 'Searching…', '検索中…', '검색 중…', 'Поиск…'],
  '本页没有匹配项': ['本頁沒有相符項目', 'No matches on this page', 'このページに一致なし', '이 페이지에 결과 없음', 'На странице ничего не найдено'],
  '结果较多，请缩小范围': ['結果較多，請縮小範圍', 'Refine the search to see more', '条件を絞り込んでください', '검색 범위를 좁히세요', 'Уточните запрос'],
  '选择': ['選取', 'Select', '選択', '선택', 'Выбор'],
  '打开': ['開啟', 'Open', '開く', '열기', 'Открыть'],
  '关闭': ['關閉', 'Close', '閉じる', '닫기', 'Закрыть'],
  '上一页': ['上一頁', 'Previous', '前へ', '이전', 'Назад'],
  '继续查找': ['繼續搜尋', 'Search next page', '次のページを検索', '다음 페이지 검색', 'Искать дальше'],
  '我的项目': ['我的專案', 'My projects', 'マイプロジェクト', '내 프로젝트', 'Мои проекты'],
  '新建项目': ['建立專案', 'New project', '新しいプロジェクト', '새 프로젝트', 'Новый проект'],
  '资产库': ['素材庫', 'Assets', '素材集', '에셋', 'Ресурсы'],
  '角色库': ['角色庫', 'Characters', 'キャラクター一覧', '캐릭터 목록', 'Персонажи'],
  '任务队列': ['工作佇列', 'Job queue', 'タスクキュー', '작업 대기열', 'Очередь задач'],
  '角色': ['角色', 'Character', 'キャラクター', '캐릭터', 'Герой'],
  '任务': ['工作', 'Job', 'タスク', '작업', 'Задача'],
  '第 {0} 集': ['第 {0} 集', 'Episode {0}', '第{0}話', '{0}화', 'Серия {0}'],
  '排队中': ['排隊中', 'Queued', '待機中', '대기 중', 'В очереди'],
  '失败': ['失敗', 'Failed', '失敗', '실패', 'Ошибка'],
  '继续制作': ['繼續製作', 'Resume work', '制作を再開', '제작 계속', 'Продолжить работу'],
  '剧集': ['集數', 'Episode', 'エピソード', '에피소드', 'Серия'],
  '镜头': ['鏡頭', 'Shot', 'ショット', '샷', 'Кадр'],
  '上次停在': ['上次停在', 'Last viewed', '前回の位置', '최근 본 위치', 'Последняя позиция'],
  '原镜头已变更': ['原鏡頭已變更', 'Previous shot unavailable', '前のショットはありません', '이전 샷 없음', 'Прежний кадр недоступен'],
  '待完成': ['待完成', 'Remaining', '未完了', '남은 샷', 'Осталось'],
  '请核对主稿': ['請核對主稿', 'Check the main script', '本編台本を確認', '기본 대본 확인', 'Проверьте сценарий'],
  '补分镜': ['補分鏡', 'Add board', '絵コンテを追加', '보드 추가', 'Добавить раскадровку'],
  '确认分镜': ['確認分鏡', 'Confirm board', '絵コンテを確認', '보드 확인', 'Подтвердить раскадровку'],
  '复核改动': ['複核變更', 'Review changes', '変更を確認', '변경 검토', 'Проверить изменения'],
  '补视频': ['補影片', 'Add video', '動画を追加', '영상 추가', 'Добавить видео'],
  '审核视频': ['審核影片', 'Review video', '動画を確認', '영상 검토', 'Проверить видео'],
  '审核完成': ['審核完成', 'Review complete', '確認済み', '검토 완료', 'Проверка завершена'],
  '查看镜头': ['查看鏡頭', 'View shot', 'ショットを表示', '샷 보기', 'Открыть кадр'],
  '未命名项目': ['未命名專案', 'Untitled project', '無題のプロジェクト', '제목 없는 프로젝트', 'Проект без названия'],
  '一个创意 → 一部成片': ['一個創意 → 一部成片', 'One idea → one film', 'アイデアから映像へ', '아이디어 하나로 영화 한 편', 'От идеи до фильма'],
  'AI 引擎': ['AI 引擎', 'AI engine', 'AIエンジン', 'AI 엔진', 'ИИ-движок'],
  '图像生成': ['圖片生成', 'Image generation', '画像生成', '이미지 생성', 'Генерация изображений'],
  '视频生成': ['影片生成', 'Video generation', '動画生成', '동영상 생성', 'Генерация видео'],
  '生成任务': ['生成任務', 'Generation job', '生成タスク', '생성 작업', 'Задача генерации'],
  '生成完成': ['生成完成', 'Generation complete', '生成完了', '생성 완료', 'Генерация завершена'],
  '进行中': ['進行中', 'In progress', '処理中', '진행 중', 'В процессе'],
  '读取中…': ['讀取中…', 'Loading…', '読み込み中…', '불러오는 중…', 'Загрузка…'],
  '没读到,不是 0': ['讀取失敗，並非 0', 'Unavailable, not zero', '取得失敗（0 ではありません）', '불러오기 실패 (0이 아님)', 'Нет данных, это не ноль'],
  '没读到 —— 加载失败,刷新页面重试': ['載入失敗，請重新整理頁面再試', 'Couldn’t load data. Refresh the page to retry.', '読み込めませんでした。ページを更新してください。', '데이터를 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.', 'Не удалось загрузить данные. Обновите страницу.'],
  '还没有动态 —— 创建第一个项目后,这里会显示你的真实进度': ['還沒有動態。建立第一個專案後，這裡會顯示進度。', 'No activity yet. Create your first project to track its progress here.', 'まだ履歴はありません。最初のプロジェクトを作成すると、ここに進捗が表示されます。', '아직 활동이 없습니다. 첫 프로젝트를 만들면 여기에 진행 상황이 표시됩니다.', 'Пока нет событий. Создайте первый проект, чтобы следить за его ходом здесь.'],
  '刚刚': ['剛剛', 'Just now', 'たった今', '방금', 'Только что'],

  '全部': ['全部', 'All', 'すべて', '전체', 'Все'],
  '创作中': ['創作中', 'In progress', '制作中', '제작 중', 'В работе'],
  '已完成': ['已完成', 'Completed', '完了', '완료', 'Завершено'],
  '生成失败': ['生成失敗', 'Generation failed', '生成失敗', '생성 실패', 'Ошибка генерации'],
  '草稿': ['草稿', 'Draft', '下書き', '초안', 'Черновик'],
  '已下架': ['已下架', 'Archived', 'アーカイブ済み', '보관됨', 'В архиве'],
  '状态未知': ['狀態不明', 'Unknown status', '状態不明', '상태 알 수 없음', 'Неизвестный статус'],
  '筛选': ['篩選', 'Filter', '絞り込み', '필터', 'Фильтр'],
  '暂无项目': ['尚無專案', 'No projects', 'プロジェクトなし', '프로젝트 없음', 'Нет проектов'],
  '部作品': ['部作品', 'titles', '作品', '편', 'проектов'],
  '项目列表': ['專案清單', 'Project list', 'プロジェクト一覧', '프로젝트 목록', 'Список проектов'],
  '接口返回的格式不对': ['伺服器回傳的格式不正確', 'Unexpected response format.', 'サーバーの応答形式が正しくありません。', '서버 응답 형식이 올바르지 않습니다.', 'Неверный формат ответа сервера.'],
  '网络不通': ['網路連線失敗', 'Network unavailable.', 'ネットワークに接続できません。', '네트워크에 연결할 수 없습니다.', 'Нет подключения к сети.'],
  'Request failed': ['請求失敗', 'Request failed', 'リクエストに失敗しました', '요청 실패', 'Ошибка запроса'],
  'Unauthorized': ['請登入後再試', 'Sign in and try again.', 'ログインしてやり直してください。', '로그인한 후 다시 시도하세요.', 'Войдите и повторите попытку.'],
  '未命名': ['未命名', 'Untitled', '無題', '제목 없음', 'Без названия'],
  '确定删除「{0}」?此操作不可恢复(连同分镜/视频/配音等全部资产)。': [
    '確定刪除「{0}」？專案與所有分鏡、影片、配音等素材都將永久刪除，無法還原。',
    'Delete “{0}”? This permanently deletes the project and all assets, including storyboards, videos and voiceovers. This can’t be undone.',
    '「{0}」を削除しますか？絵コンテ、動画、音声を含むすべての素材がプロジェクトとともに削除されます。この操作は元に戻せません。',
    '‘{0}’ 프로젝트를 삭제할까요? 스토리보드, 동영상, 더빙 등 모든 자료가 함께 삭제됩니다. 이 작업은 취소할 수 없습니다.',
    'Удалить проект «{0}»? Все материалы, включая раскадровки, видео и озвучку, будут удалены без возможности восстановления.',
  ],
  '引擎未出图,当前显示示意图 —— 重生该镜即可替换': ['引擎未產生圖片，目前顯示示意圖。重新生成此鏡頭即可替換。', 'The engine returned no image. Regenerate this shot to replace the placeholder.', '画像が生成されなかったため、仮画像を表示しています。このカットを再生成すると差し替えられます。', '이미지가 생성되지 않아 임시 이미지를 표시합니다. 이 샷을 다시 생성하면 교체됩니다.', 'Изображение не создано. Повторите генерацию кадра, чтобы заменить заглушку.'],
  'AIGC 就绪度': ['AIGC 就緒度', 'AIGC readiness', 'AIGC準備度', 'AIGC 준비도', 'Готовность к ИИ-генерации'],
  '管线就绪 · 可直接进 Director': ['製作流程已就緒，可直接進入導演台', 'Ready to open in Director', '準備完了・監督卓に進めます', '준비 완료 · 연출실로 이동 가능', 'Всё готово для перехода в режиссёрскую'],
  '基本就绪 · 建议再过一遍': ['大致就緒，建議再次檢查', 'Almost ready. Review once more.', 'ほぼ準備完了・もう一度ご確認ください', '거의 준비됨 · 한 번 더 검토하세요', 'Почти готово. Проверьте ещё раз.'],
  '就绪度不足 · 建议先做一版重度润色': ['尚未就緒，建議先深度潤飾劇本', 'Not ready. Try a thorough script polish first.', '準備不足・先に脚本をしっかり推敲してください', '준비 부족 · 먼저 대본을 꼼꼼히 다듬으세요', 'Пока не готово. Сначала тщательно отредактируйте сценарий.'],

  '回到工坊,开机 ROLL': ['回到工坊開拍', 'Roll in Studio', 'スタジオで撮影開始', '스튜디오에서 촬영 시작', 'Начать съёмку в студии'],
  '剧本草稿已就绪,还没跑完整流水线': ['劇本草稿已就緒，尚未執行完整製作流程', 'Your script draft is ready. The full production run hasn’t started yet.', '脚本の下書きが完成しました。全工程はまだ実行していません。', '대본 초안이 준비되었습니다. 전체 제작 과정은 아직 실행하지 않았습니다.', 'Черновик сценария готов. Полный цикл производства ещё не запущен.'],
  '补全设定,开机 ROLL': ['完成設定並開拍', 'Finish setup and roll', '設定を終えて撮影開始', '설정 후 촬영 시작', 'Настроить и начать съёмку'],
  '这部还停在创意阶段 —— 30 字创意即可开拍': ['目前還在構思階段，輸入 30 字創意即可開拍', 'Still at the idea stage. A 30-character pitch is enough to start.', 'まだ構想段階です。30文字のアイデアで撮影を始められます。', '아직 구상 단계입니다. 아이디어를 30자만 입력해도 촬영을 시작할 수 있습니다.', 'Пока есть только идея. Для старта хватит описания в 30 символов.'],
  '查看创作进度': ['查看創作進度', 'View progress', '進捗を見る', '진행 상황 보기', 'Ход работы'],
  '流水线进行中;阶段细节可在「任务队列」查看': ['製作進行中，可在「任務佇列」查看各階段詳情', 'Production is underway. See the task queue for details on each stage.', '制作中です。各工程の詳細はタスクキューで確認できます。', '제작 중입니다. 작업 대기열에서 단계별 진행 상황을 확인하세요.', 'Идёт производство. Подробности каждого этапа доступны в очереди задач.'],
  '看成片 · 跑审计 · 导出': ['觀看成片 · 審核 · 匯出', 'Watch · Review · Export', '再生・チェック・書き出し', '감상 · 검토 · 내보내기', 'Просмотр · Проверка · Экспорт'],
  '试试节奏审计与 EDL/AAF 导出,弱镜可单镜 4K 重渲': ['試試節奏檢查與 EDL/AAF 匯出，可單獨以 4K 重新算繪需要改善的鏡頭', 'Check the pacing, export EDL/AAF or re-render individual shots in 4K.', 'テンポを確認してEDL/AAFで書き出せます。気になるカットだけ4Kで再レンダリングできます。', '리듬을 검토하고 EDL/AAF로 내보내거나 원하는 샷만 4K로 다시 렌더링하세요.', 'Проверьте ритм, экспортируйте EDL/AAF или повторно отрендерьте отдельные кадры в 4K.'],
  '打开项目': ['開啟專案', 'Open project', 'プロジェクトを開く', '프로젝트 열기', 'Открыть проект'],
  '从上次停下的地方继续': ['從上次停下的地方繼續', 'Pick up where you left off.', '前回の続きから再開できます。', '지난번에 멈춘 곳부터 계속하세요.', 'Продолжите с того места, где остановились.'],

  'Minimax (视频/图片/TTS/音乐)': ['Minimax（影片/圖片/語音合成/音樂）', 'MiniMax (video/images/TTS/music)', 'MiniMax（動画・画像・音声合成・音楽）', 'MiniMax (동영상/이미지/TTS/음악)', 'MiniMax (видео, изображения, синтез речи, музыка)'],
  'Midjourney (人物/场景/分镜)': ['Midjourney（角色/場景/分鏡）', 'Midjourney (characters/scenes/storyboards)', 'Midjourney（キャラクター・シーン・絵コンテ）', 'Midjourney (캐릭터/장면/스토리보드)', 'Midjourney (персонажи, сцены, раскадровка)'],
  'Claude/OpenAI (剧本)': ['Claude/OpenAI（劇本）', 'Claude/OpenAI (script)', 'Claude/OpenAI（脚本）', 'Claude/OpenAI (대본)', 'Claude/OpenAI (сценарий)'],
  'Veo (视频备选)': ['Veo（備用影片引擎）', 'Veo (video fallback)', 'Veo（動画の代替）', 'Veo (동영상 대체 엔진)', 'Veo (резерв для видео)'],
  '可灵 (视频)': ['可靈（影片）', 'Kling (video)', 'Kling（動画）', 'Kling (동영상)', 'Kling (видео)'],
  'Vidu (长视频)': ['Vidu（長影片）', 'Vidu (long video)', 'Vidu（長尺動画）', 'Vidu (긴 동영상)', 'Vidu (длинные видео)'],
  'Fal/Flux (图片备选)': ['Fal/Flux（備用圖片引擎）', 'Fal/Flux (image fallback)', 'Fal/Flux（画像の代替）', 'Fal/Flux (이미지 대체 엔진)', 'Fal/Flux (резерв для изображений)'],
  'ComfyUI (图片备选)': ['ComfyUI（備用圖片引擎）', 'ComfyUI (image fallback)', 'ComfyUI（画像の代替）', 'ComfyUI (이미지 대체 엔진)', 'ComfyUI (резерв для изображений)'],
  '青云顶 (聚合网关)': ['青雲頂（整合閘道）', 'QingyunTop (API gateway)', 'QingyunTop（APIゲートウェイ）', 'QingyunTop (API 게이트웨이)', 'QingyunTop (шлюз API)'],
  '余额耗尽': ['餘額用盡', 'Out of credits', '残高不足', '잔액 소진', 'Средства закончились'],
  '上游饱和': ['上游服務滿載', 'Provider at capacity', 'プロバイダーが混雑中', '공급자 용량 초과', 'Сервис перегружен'],
  '触发限流': ['觸發流量限制', 'Rate limit reached', 'レート制限に到達', '요청 한도 초과', 'Превышен лимит запросов'],
  '鉴权失败': ['驗證失敗', 'Authentication failed', '認証失敗', '인증 실패', 'Ошибка авторизации'],
  '套餐不支持此模型': ['方案不支援此模型', 'Model unavailable on this plan', 'このプランでは利用できないモデルです', '현재 요금제에서 지원하지 않는 모델', 'Модель недоступна на этом тарифе'],
};

export function dashboardLabels(locale: Locale) {
  return (source: string, ...values: string[]) => {
    const text = locale !== 'zh-CN' && Object.hasOwn(labels, source) ? labels[source][column[locale]] : source;
    return values.length ? text.replace(/\{(\d+)\}/g, (_, index) => values[index] ?? '') : text;
  };
}

export function dashboardStatus(meta: ProjectStatusMeta, label: ReturnType<typeof dashboardLabels>) {
  // Keep the original, length-limited status code supplied by projectStatusMeta.
  return meta.key === 'unknown' ? meta.label.replace(/^状态未知/, label('状态未知')) : label(meta.label);
}

export function deleteProjectPrompt(locale: Locale, title?: string) {
  const label = dashboardLabels(locale);
  return label('确定删除「{0}」?此操作不可恢复(连同分镜/视频/配音等全部资产)。', title || label('未命名'));
}

export function projectCountUnit(locale: Locale, count: number) {
  if (locale === 'en' && count === 1) return 'title';
  if (locale === 'ru') {
    const form = new Intl.PluralRules(locale).select(count);
    if (form === 'one') return 'проект';
    if (form === 'few') return 'проекта';
  }
  return dashboardLabels(locale)('部作品');
}

export function dashboardTimeAgo(locale: Exclude<Locale, 'zh-CN'>, input: string | number | Date | null | undefined, now = Date.now()) {
  if (input == null || input === '') return '';
  const date = new Date(input);
  if (!Number.isFinite(date.getTime())) return '';
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return dashboardLabels(locale)('刚刚');
  if (minutes >= 1440) return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
  const fmt = new Intl.RelativeTimeFormat(locale);
  return minutes < 60 ? fmt.format(-minutes, 'minute') : fmt.format(-Math.floor(minutes / 60), 'hour');
}
