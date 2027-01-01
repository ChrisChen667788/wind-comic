import type { Locale } from './i18n';
import { placeLabel } from './script-document';
import type { Breakdown } from './script-intent';

type Row = readonly [string, string, string, string, string, string];
const column = { 'zh-CN': 0, 'zh-TW': 1, en: 2, ja: 3, ko: 4, ru: 5 } as const satisfies Record<Locale, number>;

// Guide targets and script intent IDs stay independent of the display language.
const labels = {
  guide: ['创作工坊首跑引导', '創作工坊新手導覽', 'Studio walkthrough', '制作スタジオの初回ガイド', '제작 스튜디오 시작 안내', 'Знакомство со студией'],
  heading: ['FIRST ROLL', '首次開拍', 'FIRST ROLL', '初めての撮影', '첫 촬영', 'ПЕРВАЯ СЪЁМКА'],
  skip: ['跳过引导', '略過導覽', 'Skip tour', 'スキップ', '건너뛰기', 'Пропустить'],
  back: ['上一步', '上一步', 'Back', '戻る', '이전', 'Назад'],
  next: ['下一步', '下一步', 'Next', '次へ', '다음', 'Далее'],
  done: ['开拍 🎬', '開拍 🎬', 'Got it 🎬', '完了 🎬', '완료 🎬', 'Готово 🎬'],
  ideaTitle: ['① 写下你的创意', '① 寫下你的創意', '① Describe your idea', '① アイデアを書く', '① 아이디어 입력', '① Опишите идею'],
  ideaHint: [
    '建议写 30 字以上，并说明题材，如悬疑、爱情或古风。也可以直接粘贴完整剧本。',
    '建議寫 30 字以上，並說明題材，如懸疑、愛情或古裝。也可以直接貼上完整劇本。',
    'Try 30 or more characters and mention a genre, like mystery or romance. You can also paste a full script.',
    'ミステリーや恋愛などジャンルを添えて、30文字以上を目安に書きましょう。脚本全文も貼り付けられます。',
    '미스터리나 로맨스 같은 장르를 포함해 30자 이상 써 보세요. 전체 대본을 붙여넣어도 됩니다.',
    'Напишите от 30 символов и укажите жанр, например детектив или мелодраму. Можно вставить готовый сценарий.',
  ],
  styleTitle: ['② 选一个画风', '② 選擇畫風', '② Choose a visual style', '② 作風を選ぶ', '② 비주얼 스타일 선택', '② Выберите стиль'],
  styleHint: [
    '左右滑动选一个画风，定下整部片子的视觉基调。之后也能在「风格画廊」里更换。',
    '左右滑動選擇畫風，決定整部影片的視覺基調。之後也能在「風格藝廊」更換。',
    'Scroll sideways to choose the look of your film. You can change it later in Styles.',
    '横にスクロールして作品全体の作風を選びます。後から「スタイル一覧」で変更できます。',
    '좌우로 스크롤해 영상 전체의 분위기를 정하세요. 나중에 스타일 갤러리에서 변경할 수 있습니다.',
    'Прокрутите галерею по горизонтали и выберите стиль фильма. Позже его можно сменить в разделе «Стили».',
  ],
  rollTitle: ['③ 开机 · ROLL', '③ 開拍 · ROLL', '③ Start filming · ROLL', '③ 撮影開始 · ROLL', '③ 촬영 시작 · ROLL', '③ Начать съёмку · ROLL'],
  rollHint: [
    '准备好后点击 ROLL 开始制作。在「任务队列」查看剧本、分镜、视频和成片进度。',
    '準備好後點選 ROLL 開始製作。在「任務佇列」查看劇本、分鏡、影片和成片進度。',
    'Click ROLL when you’re ready. Follow the script, storyboard, video clips and final cut in the Task Queue.',
    '準備ができたら ROLL を押します。脚本、絵コンテ、動画、完成版の進捗は「タスクキュー」で確認できます。',
    '준비되면 ROLL을 누르세요. 작업 큐에서 대본, 스토리보드, 영상 클립과 최종본의 진행 상황을 확인하세요.',
    'Нажмите ROLL, когда будете готовы. Следите за работой над сценарием, раскадровкой, клипами и монтажом в очереди задач.',
  ],

  intent: ['原稿怎么处理？', '如何處理原稿？', 'How should we use your text?', '原稿をどう使いますか？', '원고를 어떻게 사용할까요?', 'Как использовать исходный текст?'],
  auto: ['创意起步', '從創意開始', 'Start with an idea', 'アイデアから始める', '아이디어로 시작', 'Начать с идеи'],
  preserve: ['保留全文', '保留全文', 'Keep the full text', '全文をそのまま使う', '원문 그대로 유지', 'Сохранить весь текст'],
  split: ['只拆分镜', '只拆分鏡', 'Split into shots only', 'ショット分割のみ', '샷으로만 나누기', 'Только разбить на планы'],
  adapt: ['允许改写', '允許改寫', 'Allow rewrites', '書き換えを許可', '각색 허용', 'Разрешить переработку'],
  autoHint: [
    '从想法起步，自动识别长剧本。', '從想法開始，自動辨識長劇本。', 'Start with an idea. Long scripts are detected automatically.',
    'アイデアから始めます。長い脚本は自動で認識します。', '아이디어로 시작합니다. 긴 대본은 자동으로 인식합니다.', 'Начните с идеи. Длинные сценарии распознаются автоматически.',
  ],
  adaptHint: [
    '按原稿创作，允许改编对白、动作与场景。', '以原稿為基礎，允許改編對白、動作和場景。', 'Use your text as a starting point. Dialogue, actions and scenes may change.',
    '原稿をもとにセリフ、動作、シーンを変更できます。', '원고를 바탕으로 대사, 동작, 장면을 바꿀 수 있습니다.', 'Диалоги, действия и сцены можно адаптировать на основе исходного текста.',
  ],
  preserveHint: [
    '逐行保留内容，没有角色的行按旁白处理。场景和动作也锁定。', '逐行保留內容，未標示角色的台詞視為旁白。場景與動作也會鎖定。',
    'Keep every line, scene and action. Lines without a speaker become narration.',
    '全行をそのまま使い、シーンと動作も固定します。話者のないセリフはナレーションになります。',
    '모든 줄과 장면, 동작을 그대로 유지합니다. 화자가 없는 대사는 내레이션으로 처리합니다.',
    'Все строки, сцены и действия сохраняются. Реплики без имени персонажа становятся закадровым текстом.',
  ],
  splitHint: [
    '逐行拆镜，锁定对白、说话人和顺序，可调整动作。', '逐行拆鏡，固定對白、說話人和順序，動作可以調整。',
    'Split the script line by line. Dialogue, speakers and order stay fixed. Actions can change.',
    '行ごとにショットを分けます。セリフ、話者、順序は固定し、動作は調整できます。',
    '한 줄씩 샷으로 나눕니다. 대사, 화자, 순서는 유지하고 동작은 조정할 수 있습니다.',
    'Каждая строка станет отдельным планом. Реплики, говорящие и порядок сохраняются. Действия можно менять.',
  ],
  // The script parser accepts Scene, 场景 and 場景, even when the rest of the UI uses another language.
  syntax: [
    '场景用「场景：车站」，对白用「小雨：我到了」，动作另起一行加 △。',
    '場景用「場景：車站」，對白用「小雨：我到了」，動作另起一行加 △。',
    'Write “Scene: Station” for a scene and “Alex: I’m here” for dialogue. Start each action on a new line with △.',
    'シーンは「Scene: 駅」、セリフは「ユイ：着いたよ」と書きます。動作は改行して先頭に △ を付けます。',
    '장면은 “Scene: 역”, 대사는 “지우: 도착했어”로 쓰세요. 동작은 새 줄에 △로 시작하세요.',
    'Для сцены напишите «Scene: Вокзал», для реплики — «Анна: Я здесь». Каждое действие начинайте с новой строки со знака △.',
  ],
  estimate: [
    '{shots} 镜 · {spoken} 段台词 · 预计 {seconds} 秒', '{shots} 鏡 · {spoken} 段台詞 · 預計 {seconds} 秒',
    'Shots {shots} · Spoken lines {spoken} · About {seconds} s', '{shots}ショット · セリフ{spoken}行 · 約{seconds}秒',
    '샷 {shots}개 · 대사 {spoken}줄 · 약 {seconds}초', 'Планов — {shots} · Реплик — {spoken} · Около {seconds} с',
  ],
  lockedCost: [
    '跳过创意扩写、导演和编剧。预计分镜图与视频各 {shots} 镜。模型价格、复用与重试会影响实际费用。',
    '略過創意擴寫、導演和編劇。預計分鏡圖與影片各 {shots} 鏡。實際費用受模型定價、素材重用和重試影響。',
    'Skip idea expansion, directing and scriptwriting. Expect a storyboard image and a clip for each shot ({shots} total). Costs depend on model rates, reuse and retries.',
    'アイデアの拡張、演出、脚本作成を省略します。絵コンテと動画は各{shots}ショットの予定です。費用はモデル料金、再利用、再試行で変わります。',
    '아이디어 확장, 연출, 각본 단계를 건너뜁니다. 스토리보드와 영상은 각각 {shots}개 샷으로 예상됩니다. 비용은 모델 요금, 재사용, 재시도에 따라 달라집니다.',
    'Этапы развития идеи, режиссуры и написания сценария пропускаются. Ожидается по {shots} планов в раскадровке и видео. Цена зависит от тарифа модели, повторного использования материалов и числа попыток.',
  ],
  creativeCost: [
    '预计导演和编剧各一轮{drafts}。镜数与费用待拆镜后核对。', '預計導演和編劇各一輪{drafts}。鏡數與費用請於拆鏡後核對。',
    'Expect one directing pass and one writing pass{drafts}. Check shot count and costs after the breakdown.',
    '演出と脚本作成は各1回の予定です。{drafts}ショット数と費用は分割後に確認してください。',
    '연출과 각본 작업을 각각 한 번 진행할 예정입니다. {drafts}샷 수와 비용은 샷 분할 후 확인하세요.',
    'Планируется по одному проходу режиссёра и сценариста{drafts}. Уточните число планов и стоимость после разбивки.',
  ],
  compareDrafts: ['，另比选 {count} 份草稿', '，另比較 {count} 份草稿', ', plus a comparison of {count} drafts', 'さらに草稿{count}案を比較します。', '초안 {count}개도 비교합니다. ', ' и сравнение черновиков ({count})'],
  review: ['核对逐镜文本', '核對逐鏡文字', 'Review each shot', 'ショットごとに原文を確認', '샷별 원문 확인', 'Проверить текст по планам'],
  shot: ['镜 {n}', '鏡 {n}', 'Shot {n}', 'ショット{n}', '샷 {n}', 'План {n}'],
  scene: ['场景 {n}', '場景 {n}', 'Scene {n}', 'シーン{n}', '장면 {n}', 'Сцена {n}'],
  narrator: ['旁白', '旁白', 'Narrator', 'ナレーション', '내레이션', 'Закадровый голос'],
  page: ['第 {n} 页', '第 {n} 頁', 'Page {n}', '{n}ページ', '{n}페이지', 'Страница {n}'],
  paragraph: ['第 {n} 段', '第 {n} 段', 'Paragraph {n}', '第{n}段落', '{n}문단', 'Абзац {n}'],
  paste: ['粘贴原稿后可预览镜头。', '貼上原稿後即可預覽鏡頭。', 'Paste your text to preview the shots.', '原稿を貼り付けるとショットを確認できます。', '원고를 붙여넣으면 샷을 미리 볼 수 있습니다.', 'Вставьте текст для предпросмотра планов.'],
  tooLong: [
    '锁定稿超过 32,000 字，请分段制作，系统不会自行删减。', '鎖定稿超過 32,000 字，請分段製作，系統不會自行刪減。',
    'The locked script exceeds 32,000 characters. Split it into parts. Nothing will be cut automatically.',
    '固定する原稿が32,000文字を超えています。自動で削除されないため、分割して制作してください。',
    '고정할 원고가 32,000자를 넘습니다. 자동으로 줄이지 않으므로 나누어 제작하세요.',
    'Текст длиннее 32,000 символов. Разделите его на части. Автоматического сокращения не будет.',
  ],
  markup: [
    '原稿含需清理的标记，请处理后再锁定。', '原稿含有需清理的標記，請處理後再鎖定。', 'Remove unsupported markup before locking the script.',
    '原稿を固定する前に未対応のマークアップを取り除いてください。', '원고를 고정하기 전에 지원되지 않는 마크업을 제거하세요.', 'Удалите неподдерживаемую разметку, прежде чем фиксировать текст.',
  ],
  missingScene: ['第 {n} 行缺少场景名称。', '第 {n} 行缺少場景名稱。', 'Add a scene name on line {n}.', '{n}行目にシーン名を追加してください。', '{n}번째 줄에 장면 이름을 입력하세요.', 'Укажите название сцены в строке {n}.'],
  emptyScene: ['第 {n} 行的场景没有内容。', '第 {n} 行的場景沒有內容。', 'The scene on line {n} is empty.', '{n}行目のシーンに内容がありません。', '{n}번째 줄의 장면에 내용이 없습니다.', 'Сцена в строке {n} пуста.'],
  missingSpeaker: [
    '第 {n} 行缺少说话人。请写成「角色：对白」，或在动作前加 △。', '第 {n} 行缺少說話人。請寫成「角色：對白」，或在動作前加 △。',
    'Line {n} needs a speaker. Use “Name: Dialogue” or prefix an action with △.',
    '{n}行目に話者がありません。「名前：セリフ」と書くか、動作の前に △ を付けてください。',
    '{n}번째 줄에 화자가 없습니다. “인물: 대사”로 쓰거나 동작 앞에 △를 붙이세요.',
    'В строке {n} нет имени персонажа. Напишите «Имя: Реплика» или добавьте △ перед действием.',
  ],
  missingLine: [
    '第 {n} 行缺少对白或动作。', '第 {n} 行缺少對白或動作。', 'Add dialogue or an action on line {n}.',
    '{n}行目にセリフまたは動作を追加してください。', '{n}번째 줄에 대사나 동작을 입력하세요.', 'Добавьте реплику или действие в строке {n}.',
  ],
} as const satisfies Record<string, Row>;

export function creationGuideLabels(locale: Locale) {
  return (key: keyof typeof labels, values: Record<string, string | number> = {}) =>
    labels[key][column[locale]].replace(/\{(\w+)\}/g, (_, field: string) => String(values[field]));
}

// Match only known diagnostics from breakDown. Do not translate arbitrary user or server text.
export function scriptPreviewReason(locale: Locale, reason: string): string {
  const t = creationGuideLabels(locale);
  if (reason === labels.paste[0]) return t('paste');
  if (reason === labels.tooLong[0]) return t('tooLong');
  if (reason === labels.markup[0]) return t('markup');
  const line = /^第 (\d+) 行/.exec(reason);
  if (line) {
    const n = line[1];
    for (const key of ['missingScene', 'emptyScene', 'missingSpeaker', 'missingLine'] as const) {
      if (reason === labels[key][0].replace('{n}', n)) return t(key, { n });
    }
  }
  return reason;
}

type PreviewShot = Extract<Breakdown, { ok: true }>['shots'][number];
export function scriptPreviewLine(locale: Locale, shot: PreviewShot) {
  const t = creationGuideLabels(locale);
  const { place, shotNumber, sceneDescription, scene, dialogue, characters, action } = shot;
  const parts = [t('shot', { n: shotNumber })];
  if (placeLabel(place)) {
    if (place.page) parts.push(t('page', { n: place.page }));
    parts.push(t('paragraph', { n: place.paragraph }));
  }
  parts.push(sceneDescription === '场景 ' + scene ? t('scene', { n: scene }) : sceneDescription);
  const name = characters[0] === '旁白' ? t('narrator') : characters[0];
  const separator = locale === 'zh-CN' || locale === 'zh-TW' || locale === 'ja' ? '：' : ': ';
  parts.push(dialogue ? name + separator + dialogue : action);
  return parts.join(' · ');
}
