import type { Locale } from './i18n';

// UI only. Project text and media names are inserted as opaque values, never looked up as keys.
// Every row is ordered zh-CN, zh-TW, en, ja, ko, ru. The first column defines the named fields.
type Formats = readonly [string, string, string, string, string, string];
export const workbenchFormats = {
  sameFace: [
    '{count} 个镜头使用了同一张主角脸参考', '{count} 個鏡頭使用了同一張主角臉部參考圖',
    'Shots using the same face reference for the lead character · {count}', '主人公の顔に同じ参照画像を使ったショットは{count}件です',
    '주인공의 얼굴에 같은 참조 이미지를 사용한 샷 수는 {count}개입니다', 'Кадров с тем же образцом лица главного героя — {count}',
  ],
  previousFrame: [
    '{count} 个镜头从上一条 clip 末帧做了视觉锚定', '{count} 個鏡頭以上一段影片的最後一幀為視覺參考',
    'Shots based on the last frame of the previous clip · {count}', '前のクリップの最終フレームを参照したショットは{count}件です',
    '이전 클립의 마지막 프레임을 참조한 샷 수는 {count}개입니다', 'Кадров с опорой на последний кадр предыдущего клипа — {count}',
  ],
  globalStyle: [
    '{count} 个镜头引用了全局风格锚点,抗链式漂移', '{count} 個鏡頭參考全域風格，以減少風格逐鏡偏移',
    'Shots using the shared style reference to reduce drift · {count}', 'スタイルのずれを抑えるために共通の参照画像を使ったショットは{count}件です',
    '스타일 변화를 줄이기 위해 공통 스타일을 참조한 샷 수는 {count}개입니다', 'Кадров с общим образцом для сохранения стиля — {count}',
  ],
  modelPhoto: [
    '给一张干净的单件图效果更好(PNG / JPG / WebP,≤ {mb}MB)，以所选渠道报价为准',
    '建議使用背景乾淨的單一物件圖片（PNG / JPG / WebP，最多 {mb} MB）。費用依所選服務商報價而定。',
    'Use a clear image of a single object (PNG, JPG or WebP, up to {mb} MB). Pricing depends on the selected provider.',
    '背景がシンプルで対象物が1つだけ写った画像を推奨します（PNG / JPG / WebP、最大{mb} MB）。料金は選択したプロバイダーの見積もりに従います。',
    '단순한 배경에 물체 하나만 있는 이미지가 좋습니다(PNG, JPG, WebP, 최대 {mb} MB). 선택한 제공업체의 견적이 적용됩니다.',
    'Лучше всего подойдёт чёткое изображение одного предмета (PNG, JPG или WebP, до {mb} МБ). Цену определяет выбранный поставщик.',
  ],
  uploadModel: [
    '上传 GLB 模型(≤ {mb}MB),自动入库,以后直接用', '上傳 GLB 模型（最多 {mb} MB），自動存入素材庫以便重複使用',
    'Upload a GLB model (up to {mb} MB) to save it to your library for reuse.', 'GLB モデル（最大{mb} MB）をアップロードするとライブラリに保存され、再利用できます。',
    'GLB 모델(최대 {mb} MB)을 업로드하면 라이브러리에 자동 저장되어 다시 사용할 수 있습니다.', 'Загрузите модель GLB (до {mb} МБ). Она сохранится в библиотеке для повторного использования.',
  ],
  placeModel: ['把{name}摆上台', '將{name}放上舞台', 'Place {name} on stage', '{name}をステージに配置', '{name} 무대에 배치', 'Поместить «{name}» на сцену'],
  editModel: ['编辑{name}', '編輯{name}', 'Edit {name}', '{name}を編集', '{name} 편집', 'Изменить «{name}»'],
  removeModel: ['移除{name}', '移除{name}', 'Remove {name}', '{name}を削除', '{name} 삭제', 'Удалить «{name}»'],
  modelDimensions: ['宽 × 高 × 深,{faces}', '寬 × 高 × 深，{faces}', 'Width × height × depth, {faces}', '幅 × 高さ × 奥行き、{faces}', '너비 × 높이 × 깊이, {faces}', 'Ширина × высота × глубина, {faces}'],
  faces: ['{count} 面', '{count} 面', 'Triangles · {count}', '{count} ポリゴン', '삼각형 {count}개', 'Треугольников — {count}'],
  cameoScore: ['Cameo 一致性: {score}/100', 'Cameo 一致性：{score}/100', 'Cameo consistency · {score}/100', 'Cameo の一貫性 {score}/100', 'Cameo 일관성 {score}/100', 'Согласованность Cameo — {score}/100'],
  retryCameo: [
    '触发 cameo 自动重生流程, 加强 cw 重画这 {count} 镜', '自動提高 Cameo 的 cw 權重並重新繪製這 {count} 個鏡頭',
    'Regenerate the selected shots with higher Cameo weight (cw). Shots selected · {count}',
    'Cameo の重み（cw）を上げて、選択した{count}ショットを自動で描き直す',
    'Cameo 가중치(cw)를 높여 선택한 샷 {count}개를 자동으로 다시 그리기', 'Автоматически перерисовать выбранные кадры с повышенным весом Cameo (cw). Выбрано — {count}',
  ],
  reply: [
    '回复 {name}... ⌘+Enter 发送', '回覆 {name}… 按 ⌘+Enter 傳送', 'Reply to {name}… Press ⌘+Enter to send',
    '{name} に返信… ⌘+Enter で送信', '{name} 님에게 답글 쓰기… ⌘+Enter로 전송', 'Ответить «{name}»… ⌘+Enter для отправки',
  ],
  online: ['{count} 人在线', '{count} 人在線上', '{count} online', '{count}人がオンライン', '{count}명 접속 중', 'В сети — {count}'],
  overflow: ['还有 {count} 人', '還有 {count} 人', '{count} more', 'ほか{count}人', '외 {count}명', 'Ещё {count}'],
  dailyLimit: ['{tier} 档每天上限 {count} 次', '{tier} 方案每日上限 {count} 次', '{tier} plan · Daily limit of {count}', '{tier} プランは1日{count}回まで', '{tier} 요금제는 하루 최대 {count}회', 'Тариф «{tier}» · Лимит в день — {count}'],
  chooseStyle: ['选择风格 {name}', '選擇風格 {name}', 'Select style {name}', 'スタイル「{name}」を選択', '{name} 스타일 선택', 'Выбрать стиль «{name}»'],

  workshop: [
    '一键后期:Hook 弹药 → A/B 变体 + 双卡 → 发布文案 → 发布包。出片画幅:{aspect}',
    '一鍵後製：開場構想 → A/B 版本與片頭、片尾卡 → 發布文案 → 發布包。輸出畫幅：{aspect}',
    'Create hooks, A/B variants with opening and closing cards, publishing copy and a release package. Output aspect ratio · {aspect}',
    '冒頭案、開始・終了カード付きの A/B 版、投稿文、公開用パッケージをまとめて作成。出力比率は{aspect}です。',
    '도입부, 시작 및 종료 카드가 있는 A/B 버전, 게시 문구와 배포 패키지를 한 번에 만듭니다. 출력 화면 비율 · {aspect}',
    'Создать варианты вступления, версии A/B с заставкой и финальной карточкой, текст публикации и пакет для выпуска. Формат кадра — {aspect}',
  ],
  projectAspect: ['跟随项目', '沿用專案設定', 'Use project settings', 'プロジェクトに合わせる', '프로젝트 설정 사용', 'Как в проекте'],
  portrait: ['竖屏 9:16(抖音 / 小红书)', '直式 9:16（抖音 / 小紅書）', 'Portrait 9:16 (Douyin / Xiaohongshu)', '縦長 9:16（抖音 / 小紅書）', '세로 9:16 (더우인 / 샤오훙수)', 'Вертикальный 9:16 (Douyin / Xiaohongshu)'],
  landscape: ['横屏 16:9', '橫式 16:9', 'Landscape 16:9', '横長 16:9', '가로 16:9', 'Горизонтальный 16:9'],
  square: ['方形 1:1', '正方形 1:1', 'Square 1:1', '正方形 1:1', '정사각형 1:1', 'Квадратный 1:1'],
  cropWarning: [
    '与项目画幅 {aspect} 不同:画面左右会被裁掉,并替换当前正式成片', '與專案畫幅 {aspect} 不同，左右兩側會被裁掉，並取代目前的正式成片。',
    'This differs from the project ratio ({aspect}). Both sides will be cropped and the current final video will be replaced.',
    'プロジェクトの比率（{aspect}）と異なるため、左右を切り取り、現在の完成動画を置き換えます。',
    '프로젝트 화면 비율({aspect})과 달라 양옆을 자르고 현재 최종 영상을 교체합니다.',
    'Формат отличается от формата проекта ({aspect}). Изображение будет обрезано по бокам, а текущий итоговый ролик будет заменён.',
  ],
  padWarning: [
    '与项目画幅 {aspect} 不同:画面会缩小并补黑边,并替换当前正式成片', '與專案畫幅 {aspect} 不同，畫面會縮小並加上黑邊，並取代目前的正式成片。',
    'This differs from the project ratio ({aspect}). The image will be scaled down with black bars and the current final video will be replaced.',
    'プロジェクトの比率（{aspect}）と異なるため、映像を縮小して黒帯を追加し、現在の完成動画を置き換えます。',
    '프로젝트 화면 비율({aspect})과 달라 화면을 축소하고 검은 여백을 추가한 뒤 현재 최종 영상을 교체합니다.',
    'Формат отличается от формата проекта ({aspect}). Изображение будет уменьшено с добавлением чёрных полей, а текущий итоговый ролик будет заменён.',
  ],
  referenceCharacter: ['元素角色 · {name}', '元素角色 · {name}', 'Character reference · {name}', 'キャラクター参照 · {name}', '캐릭터 참조 · {name}', 'Референс персонажа · {name}'],
  views: ['{name} 三视图', '{name} 三視圖', 'Three views of {name}', '{name}の三面図', '{name} 삼면도', '«{name}» в трёх ракурсах'],
  viewsTitle: ['{name} — 三视图', '{name} — 三視圖', '{name} — Three views', '{name} — 三面図', '{name} — 삼면도', '{name} — три ракурса'],
  video: ['视频{number}', '影片{number}', 'Video {number}', '動画{number}', '동영상 {number}', 'Видео {number}'],
  issues: ['问题清单 ({count})', '問題清單（{count}）', 'Issues ({count})', '問題一覧（{count}件）', '문제 목록({count}개)', 'Замечания ({count})'],
  readiness: [
    'AIGC 就绪度从 {start} → {end} ({count} 次)', 'AIGC 就緒度從 {start} → {end}（{count} 次）',
    'AIGC readiness · {start} → {end} ({count} reviews)', 'AIGC 準備度 {start} → {end}（{count}回）',
    'AIGC 준비도 {start} → {end} ({count}회)', 'Готовность к ИИ-генерации {start} → {end} (проверок — {count})',
  ],
  description: ['{name} 描述', '{name} 描述', 'Description of {name}', '{name}の説明', '{name} 설명', 'Описание «{name}»'],
  candidateGrid: [
    '九宫格候选帧 · Shot {shot}', '九宮格候選影格 · 鏡頭 {shot}', 'Candidate frames in a 3×3 grid · Shot {shot}',
    '候補フレームの3×3グリッド · ショット{shot}', '3×3 후보 프레임 · 샷 {shot}', 'Сетка вариантов кадра 3×3 · План {shot}',
  ],
  insertAfter: ['在第 {shot} 镜后插入', '在第 {shot} 鏡後插入', 'Insert after shot {shot}', 'ショット{shot}の後に挿入', '샷 {shot} 뒤에 삽입', 'Вставить после плана {shot}'],
  round: ['第 {round} 轮:{score}', '第 {round} 輪：{score}', 'Round {round} · {score}', '第{round}回 · {score}', '{round}차 · {score}', 'Проверка {round} · {score}'],

  directorStage: ['导演台 · 第 {shot} 镜', '導演台 · 第 {shot} 鏡', 'Director’s stage · Shot {shot}', '演出ステージ · ショット{shot}', '연출 무대 · 샷 {shot}', 'Режиссёрская сцена · План {shot}'],
  propControls: [
    '{name}:方向键移动(Shift 大步),Q / E 转,Delete 移走', '{name}：方向鍵移動（按住 Shift 加大步幅），Q / E 旋轉，Delete 移除',
    '{name} · Arrow keys to move, Shift for larger steps, Q / E to rotate, Delete to remove',
    '{name} · 矢印キーで移動（Shift で大きく移動）、Q / E で回転、Delete で削除',
    '{name} · 방향키로 이동(Shift로 크게 이동), Q / E로 회전, Delete로 제거',
    '{name} · Стрелки перемещают, Shift увеличивает шаг, Q / E поворачивают, Delete удаляет',
  ],
  actorControls: [
    '{name}:方向键移动(Shift 大步),Q / E 转朝向,Delete 清除朝向', '{name}：方向鍵移動（按住 Shift 加大步幅），Q / E 調整朝向，Delete 清除朝向',
    '{name} · Arrow keys to move, Shift for larger steps, Q / E to turn, Delete to reset the facing direction',
    '{name} · 矢印キーで移動（Shift で大きく移動）、Q / E で向きを変更、Delete で向きをリセット',
    '{name} · 방향키로 이동(Shift로 크게 이동), Q / E로 방향 변경, Delete로 방향 초기화',
    '{name} · Стрелки перемещают, Shift увеличивает шаг, Q / E меняют направление, Delete сбрасывает направление',
  ],
  actorName: ['{name} 的名字', '{name} 的名字', 'Name of {name}', '{name}の名前', '{name} 이름', 'Имя персонажа «{name}»'],
  actorPose: ['{name} 的姿态', '{name} 的姿勢', 'Pose of {name}', '{name}のポーズ', '{name} 자세', 'Поза персонажа «{name}»'],
  removeActor: ['移除 {name}', '移除 {name}', 'Remove {name}', '{name}を削除', '{name} 제거', 'Убрать «{name}»'],
  stageSketch: ['第 {shot} 镜布局草图', '第 {shot} 鏡配置草圖', 'Layout sketch for shot {shot}', 'ショット{shot}の配置スケッチ', '샷 {shot} 배치 스케치', 'Схема расположения для плана {shot}'],
  compositionSketch: ['第 {shot} 镜构图草图', '第 {shot} 鏡構圖草圖', 'Composition sketch for shot {shot}', 'ショット{shot}の構図スケッチ', '샷 {shot} 구도 스케치', 'Эскиз композиции для плана {shot}'],
  frame: ['第 {number} 帧', '第 {number} 幀', 'Frame {number}', 'フレーム{number}', '프레임 {number}', 'Кадр {number}'],
  inviteStats: [
    '{views} 次访问, {accepted} 次接受', '{views} 次瀏覽，{accepted} 次接受', 'Views {views} · Invites accepted {accepted}',
    '閲覧{views}回、承認{accepted}件', '조회 {views}회, 초대 수락 {accepted}건', 'Просмотров — {views}, принято приглашений — {accepted}',
  ],
  correctDrift: [
    '检出漂移,平移补偿后重渲(裸对齐 {before}→{after})', '偵測到偏移，校正時間差後重新算圖（原始同步分數 {before}→{after}）',
    'Drift detected. Correct the timing and render again (raw sync score {before} → {after}).',
    'ずれを検出しました。タイミングを補正して再レンダリングします（同期スコア {before} → {after}）。',
    '시간차가 감지되었습니다. 타이밍을 보정한 후 다시 렌더링합니다(동기화 점수 {before} → {after}).',
    'Обнаружено смещение. Скорректировать время и повторить рендеринг (оценка синхронизации {before} → {after}).',
  ],
  mouthOpen: ['{viseme} · 张口 {percent}%', '{viseme} · 張口 {percent}%', '{viseme} · Mouth {percent}% open', '{viseme} · 口の開き {percent}%', '{viseme} · 입 벌림 {percent}%', '{viseme} · Рот открыт на {percent}%'],
  audioBehind: ['音频滞后 {sec}s', '音訊落後 {sec} 秒', 'Audio lags by {sec} s', '音声が{sec}秒遅れています', '오디오가 {sec}초 늦음', 'Звук отстаёт на {sec} с'],
  audioAhead: ['音频超前 {sec}s', '音訊超前 {sec} 秒', 'Audio leads by {sec} s', '音声が{sec}秒先行しています', '오디오가 {sec}초 빠름', 'Звук опережает на {sec} с'],
  drift: ['第 {shot} 镜 · 漂移 {score}', '第 {shot} 鏡 · 偏移 {score}', 'Shot {shot} · Drift {score}', 'ショット{shot} · ずれ {score}', '샷 {shot} · 편차 {score}', 'План {shot} · Отклонение {score}'],
  styleFixed: [
    '已重生 (vision 修偏: {reason})', '已重新生成（視覺校正：{reason}）', 'Regenerated after a visual correction · {reason}',
    '視覚的なずれを補正して再生成済み · {reason}', '시각적 편차를 보정하여 다시 생성함 · {reason}', 'Повторная генерация после визуальной коррекции · {reason}',
  ],
  poseReference: ['{name} 的姿态参考照片', '{name} 的姿勢參考照片', 'Pose reference photo for {name}', '{name}のポーズ参考写真', '{name} 자세 참조 사진', 'Фото для позы персонажа «{name}»'],
  referenceVideo: ['动作参考视频 · Shot {shot}', '動作參考影片 · 鏡頭 {shot}', 'Motion reference video · Shot {shot}', '動きの参考動画 · ショット{shot}', '동작 참조 동영상 · 샷 {shot}', 'Видео с образцом движения · План {shot}'],
  replicatePrompt: ['镜 {shot} 复刻 prompt', '鏡頭 {shot} 重製提示詞', 'Recreation prompt for shot {shot}', 'ショット{shot}の再現用プロンプト', '샷 {shot} 재현 프롬프트', 'Промпт для воссоздания плана {shot}'],
  reviewStatus: [
    '审批状态: {status} (点击操作)', '審核狀態：{status}（點擊以操作）', 'Review status · {status} · Click for actions',
    '審査状況 · {status}（クリックで操作）', '검토 상태 · {status} (클릭하여 작업 선택)', 'Статус проверки — {status}. Нажмите, чтобы выбрать действие.',
  ],
  inspector: ['镜头 {shot} 检查器', '鏡頭 {shot} 檢查器', 'Inspector for shot {shot}', 'ショット{shot}のインスペクター', '샷 {shot} 속성 검사기', 'Инспектор плана {shot}'],
  shot: ['镜头 {shot}', '鏡頭 {shot}', 'Shot {shot}', 'ショット{shot}', '샷 {shot}', 'План {shot}'],

  restoreMannequin: ['{name} 换回人偶', '{name} 換回人偶', 'Switch {name} back to a mannequin', '{name}をマネキンに戻す', '{name} 마네킹으로 되돌리기', 'Вернуть манекен вместо «{name}»'],
  propSize: [
    '{name}:宽 {width} × 高 {height} × 深 {depth} 米', '{name}：寬 {width} × 高 {height} × 深 {depth} 公尺',
    '{name} · Width {width} × height {height} × depth {depth} m', '{name} · 幅 {width} × 高さ {height} × 奥行き {depth} m',
    '{name} · 너비 {width} × 높이 {height} × 깊이 {depth} m', '{name} · Ширина {width} × высота {height} × глубина {depth} м',
  ],
  propEnglishName: ['{name} 的英文名', '{name} 的英文名稱', 'English name for {name}', '{name}の英語名', '{name} 영어 이름', 'Английское название «{name}»'],
  propDirection: ['{name} 的朝向', '{name} 的朝向', 'Orientation of {name}', '{name}の向き', '{name} 방향', 'Ориентация «{name}»'],
  propScale: ['{name} 的缩放', '{name} 的縮放', 'Scale of {name}', '{name}の拡大率', '{name} 배율', 'Масштаб «{name}»'],
  propElevation: ['{name} 的离地高度', '{name} 的離地高度', 'Height of {name} above the ground', '{name}の地面からの高さ', '{name} 지면 기준 높이', 'Высота «{name}» над землёй'],
  removeProp: ['移走 {name}', '移走 {name}', 'Remove {name} from the stage', '{name}をステージから外す', '{name} 무대에서 제거', 'Убрать «{name}» со сцены'],
  regenerate: [
    '改 prompt 重生 · Shot {shot}', '編輯提示詞後重新生成 · 鏡頭 {shot}', 'Edit prompt and regenerate · Shot {shot}',
    'プロンプトを編集して再生成 · ショット{shot}', '프롬프트 수정 후 다시 생성 · 샷 {shot}', 'Изменить промпт и создать заново · План {shot}',
  ],
  selectShot: ['选中镜 {shot}', '選取鏡頭 {shot}', 'Select shot {shot}', 'ショット{shot}を選択', '샷 {shot} 선택', 'Выбрать план {shot}'],
  emotion: ['镜 {shot} 情绪标签', '鏡頭 {shot} 情緒標籤', 'Emotion tag for shot {shot}', 'ショット{shot}の感情タグ', '샷 {shot} 감정 태그', 'Метка эмоции для плана {shot}'],
} as const satisfies Record<string, Formats>;

type Key = keyof typeof workbenchFormats;
type Fields<T extends string> = T extends `${string}{${infer Field}}${infer Rest}`
  ? Field | Fields<Rest>
  : never;
type FieldNames<K extends Key> = Fields<(typeof workbenchFormats)[K][0]>;
type Arguments<K extends Key> = [FieldNames<K>] extends [never]
  ? []
  : [values: Record<FieldNames<K>, number | string>];

function formatter(column: 0 | 1 | 2 | 3 | 4 | 5) {
  return function format<K extends Key>(key: K, ...args: Arguments<K>) {
    const text = workbenchFormats[key][column];
    const values: Record<string, number | string> | undefined = args[0];
    // A callback preserves literal '$&' and braces in names. Never process an inserted value twice.
    return values ? text.replace(/\{(\w+)\}/g, (_, field: string) => String(values[field])) : text;
  };
}

const formatters = {
  'zh-CN': formatter(0), 'zh-TW': formatter(1), en: formatter(2),
  ja: formatter(3), ko: formatter(4), ru: formatter(5),
} satisfies Record<Locale, ReturnType<typeof formatter>>;

export const workbenchFormatter = (locale: Locale) => formatters[locale];
