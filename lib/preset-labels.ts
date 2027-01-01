import type { Locale } from './i18n';
import type { CameraPreset } from './prompt-templates';
import type { StoryTemplate } from './story-templates';

// Display only. Template selections, camera IDs and prompts keep their source values.
const column = { 'zh-TW': 0, en: 1, ja: 2, ko: 3, ru: 4 } as const satisfies Record<Exclude<Locale, 'zh-CN'>, number>;
type Row = [string, string, string, string, string];

// Reuse the English title in StoryTemplate. Personal templates are never looked up.
const names: Record<string, [string, string, string, string]> = {
  'power-fantasy': ['爽文逆襲', '逆転劇', '인생 역전극', 'История триумфа'],
  'sweet-romance': ['甜寵戀愛', '甘い恋愛', '달콤한 로맨스', 'Нежная романтика'],
  'mystery-thriller': ['懸疑推理', '推理サスペンス', '추리 스릴러', 'Детективный триллер'],
  'xianxia-fantasy': ['古風仙俠', '仙侠ファンタジー', '선협 판타지', 'Сянься'],
  cyberpunk: ['賽博龐克', 'サイバーパンク', '사이버펑크', 'Киберпанк'],
  'post-apocalyptic': ['末日廢土', '終末の荒野', '종말의 황무지', 'Постапокалипсис'],
  'campus-youth': ['校園青春', '青春学園ドラマ', '청춘 학원물', 'Юность в кампусе'],
  'palace-intrigue': ['宮鬥權謀', '宮廷の陰謀', '궁중 암투', 'Дворцовые интриги'],
  'urban-fantasy': ['都市奇幻', '都市ファンタジー', '도시 판타지', 'Городское фэнтези'],
  'wuxia-martial': ['武俠江湖', '武侠の世界', '무협 강호', 'Мир уся'],
  'slice-of-life': ['療癒日常', '癒やしの日常', '힐링 일상물', 'Уютные будни'],
  'horror-thriller': ['恐怖驚悚', 'ホラー', '공포물', 'Ужасы'],
  'sci-fi-space': ['科幻太空', 'スペースオペラ', '스페이스 오페라', 'Космическая опера'],
  'kids-cartoon': ['兒童動畫', '子ども向けアニメ', '어린이 애니메이션', 'Детский мультфильм'],
  'historical-biopic': ['歷史人物', '歴史人物伝', '역사 인물전', 'Историческая биография'],
  'animal-fable': ['動物寓言', '動物の寓話', '동물 우화', 'Басня о животных'],
  'food-vlog': ['美食 Vlog', 'グルメVlog', '음식 브이로그', 'Гастровлог'],
  'music-video': ['音樂 MV', 'ミュージックビデオ', '뮤직비디오', 'Музыкальный клип'],
  'product-promo': ['產品宣傳片', '商品紹介動画', '제품 홍보 영상', 'Реклама продукта'],
  'brand-teaser': ['品牌預告', 'ブランド予告編', '브랜드 티저', 'Тизер бренда'],
};
const nameColumn = { 'zh-TW': 0, ja: 1, ko: 2, ru: 3 } as const;

// Values passed to the filter are the original categories/tags, never these labels.
const filters: Record<string, Row> = {
  '热血爽文': ['熱血爽文', 'Heroic action', '熱血アクション', '열혈 액션', 'Героический боевик'],
  '甜宠爱情': ['甜寵愛情', 'Romance', '恋愛', '로맨스', 'Романтика'],
  '悬疑推理': ['懸疑推理', 'Mystery', 'ミステリー', '미스터리', 'Детектив'],
  '仙侠玄幻': ['仙俠玄幻', 'Chinese fantasy', '中華ファンタジー', '중화 판타지', 'Китайское фэнтези'],
  '科幻赛博': ['科幻賽博', 'Cyber sci-fi', 'サイバーSF', '사이버 SF', 'Киберфантастика'],
  '末日生存': ['末日生存', 'Survival', '終末サバイバル', '종말 생존물', 'Выживание'],
  '青春校园': ['青春校園', 'School life', '学園もの', '학원물', 'Школьная жизнь'],
  '宫廷权谋': ['宮廷權謀', 'Court politics', '宮廷の権力争い', '궁중 정치', 'Придворная политика'],
  '都市奇幻': ['都市奇幻', 'Urban fantasy', '現代伝奇', '현대 판타지', 'Городское фэнтези'],
  '武侠热血': ['武俠熱血', 'Martial arts', '武侠アクション', '무협 액션', 'Боевые искусства'],
  '治愈温情': ['療癒溫情', 'Feel-good', '心温まる物語', '힐링 드라마', 'Добрые истории'],
  '恐怖惊悚': ['恐怖驚悚', 'Horror thriller', '恐怖スリラー', '호러 스릴러', 'Хоррор-триллер'],
  '科幻太空': ['科幻太空', 'Space sci-fi', '宇宙SF', '우주 SF', 'Космофантастика'],
  '儿童亲子': ['兒童親子', 'Kids & family', '子ども・家族向け', '어린이·가족', 'Детям и родителям'],
  '历史传记': ['歷史傳記', 'Biography', '伝記', '전기물', 'Биография'],
  '寓言哲思': ['寓言哲思', 'Fables & philosophy', '寓話と哲学', '우화와 철학', 'Басни и философия'],
  '美食生活': ['美食生活', 'Food & lifestyle', '食と暮らし', '음식과 일상', 'Еда и образ жизни'],
  '音乐 MV': ['音樂 MV', 'Music videos', '音楽映像', '음악 영상', 'Видеоклипы'],
  '商业宣传': ['商業宣傳', 'Advertising', '広告', '광고', 'Реклама'],
  '个人模板': ['個人範本', 'Personal template', 'マイテンプレート', '내 템플릿', 'Личный шаблон'],
  '科幻': ['科幻', 'Sci-fi', 'SF', 'SF', 'Фантастика'],
  '宏大叙事': ['宏大敘事', 'Epic story', '壮大な物語', '대서사', 'Эпос'],
  '团队戏': ['群戲', 'Ensemble cast', '群像劇', '군상극', 'Ансамбль героев'],
  '硬科幻': ['硬科幻', 'Hard sci-fi', 'ハードSF', '하드 SF', 'Твёрдая НФ'],
  '儿童': ['兒童', 'Kids', '子ども', '어린이', 'Дети'],
  '亲子': ['親子', 'Parents & kids', '親子', '부모와 자녀', 'Родители и дети'],
  '温馨': ['溫馨', 'Heartwarming', 'ほのぼの', '따뜻한 분위기', 'Душевное'],
  '动物': ['動物', 'Animals', '動物', '동물', 'Животные'],
  '友谊': ['友誼', 'Friendship', '友情', '우정', 'Дружба'],
  '历史': ['歷史', 'History', '歴史', '역사', 'История'],
  '严肃': ['嚴肅', 'Serious', 'シリアス', '진지함', 'Серьёзный тон'],
  '战争戏': ['戰爭戲', 'War scenes', '戦争シーン', '전쟁 장면', 'Военные сцены'],
  '人物弧光': ['角色成長', 'Character arc', '人物の成長', '인물의 변화', 'Развитие героя'],
  '寓言': ['寓言', 'Fable', '寓話', '우화', 'Басня'],
  '哲思': ['哲思', 'Philosophy', '哲学', '철학', 'Философия'],
  '环保': ['環保', 'Environment', '環境保護', '환경 보호', 'Экология'],
  '社会议题': ['社會議題', 'Social issues', '社会問題', '사회 문제', 'Социальные темы'],
  '老少咸宜': ['老少咸宜', 'All ages', '全年齢向け', '전 연령', 'Для всех возрастов'],
  '美食': ['美食', 'Food', 'グルメ', '음식', 'Еда'],
  '治愈': ['療癒', 'Soothing', '癒やし', '힐링', 'Умиротворение'],
  '家庭': ['家庭', 'Family', '家族', '가족', 'Семья'],
  '乡村': ['鄉村', 'Countryside', '田舎', '시골', 'Деревня'],
  '慢节奏': ['慢節奏', 'Slow pace', 'ゆったり', '느린 전개', 'Медленный темп'],
  '音乐': ['音樂', 'Music', '音楽', '음악', 'Музыка'],
  'MV': ['MV', 'MV', 'MV', 'MV', 'Клип'],
  '风格化': ['風格化', 'Stylized', '様式美', '스타일 강조', 'Стилизация'],
  '城市': ['城市', 'City', '都市', '도시', 'Город'],
  '青年': ['青年', 'Young adults', '若者', '청년', 'Молодёжь'],
  '宣传片': ['宣傳片', 'Promo', 'プロモーション動画', '홍보 영상', 'Проморолик'],
  '营销': ['行銷', 'Marketing', 'マーケティング', '마케팅', 'Маркетинг'],
  '产品': ['產品', 'Product', '製品', '제품', 'Продукт'],
  '预告片': ['預告片', 'Trailer', '予告編', '예고편', 'Трейлер'],
  '品牌': ['品牌', 'Brand', 'ブランド', '브랜드', 'Бренд'],
  '悬念': ['懸念', 'Suspense', 'サスペンス', '긴장감', 'Интрига'],
  '社媒': ['社群媒體', 'Social media', 'SNS', '소셜 미디어', 'Соцсети'],
};

type CameraId = NonNullable<StoryTemplate['recommendedCamera']>;
const cameras: Record<CameraId, { label: Row; desc: Row }> = {
  'push-in': {
    label: ['推近', 'Push-in', '寄り', '푸시 인', 'Наезд'],
    desc: ['鏡頭緩緩推向主體，強調情緒', 'Move slowly toward the subject to emphasize emotion.', '被写体にゆっくり近づいて感情を強調します。', '피사체에 천천히 다가가 감정을 강조합니다.', 'Камера медленно приближается к объекту, подчёркивая эмоции.'],
  },
  'pull-out': {
    label: ['拉遠', 'Pull-out', '引き', '풀 아웃', 'Отъезд'],
    desc: ['鏡頭拉遠，展現更大的場景', 'Move back to reveal the surroundings.', '被写体から離れて周囲の様子を見せます。', '뒤로 물러나 주변 풍경을 보여 줍니다.', 'Камера отдаляется, открывая окружение.'],
  },
  orbit: {
    label: ['環繞', 'Orbit', '回り込み', '오비트', 'Облёт'],
    desc: ['繞主體移動 90°–180°', 'Circle the subject in a 90°–180° arc.', '被写体の周りを90°〜180°の弧を描いて移動します。', '피사체 주위를 90°~180°의 호를 그리며 돕니다.', 'Камера обходит объект по дуге в 90°–180°.'],
  },
  'dolly-zoom': {
    label: ['推拉變焦', 'Dolly zoom', 'ドリーズーム', '돌리 줌', 'Долли-зум'],
    desc: ['鏡頭推近時同步拉遠變焦，營造眩暈感', 'Move closer while zooming out for a vertigo effect.', '近づきながらズームアウトし、めまいのような感覚を生みます。', '다가가면서 줌 아웃해 현기증 같은 효과를 냅니다.', 'Камера приближается и одновременно уменьшает масштаб, создавая эффект головокружения.'],
  },
  'whip-pan': {
    label: ['甩鏡', 'Whip pan', '高速パン', '휩 팬', 'Резкая панорама'],
    desc: ['快速橫搖，強化轉場衝擊', 'Pan rapidly sideways for a punchy transition.', 'すばやく横に振り、印象的な切り替えを作ります。', '옆으로 빠르게 돌려 강렬하게 장면을 전환합니다.', 'Быстрый поворот камеры в сторону создаёт резкий переход.'],
  },
  'crash-zoom': {
    label: ['急推', 'Crash zoom', '急ズーム', '급속 줌', 'Резкий зум'],
    desc: ['在 0.3 秒內快速拉近', 'Zoom in rapidly within 0.3 seconds.', '0.3秒以内に一気にズームインします。', '0.3초 안에 빠르게 줌 인합니다.', 'Масштаб резко увеличивается за 0,3 секунды.'],
  },
  handheld: {
    label: ['手持', 'Handheld', '手持ち', '핸드헬드', 'С рук'],
    desc: ['輕微晃動和不規則移動，營造真實感或緊張感', 'Use subtle shake and uneven motion for realism or tension.', '細かな揺れと不規則な動きで臨場感や緊張感を出します。', '미세한 흔들림과 불규칙한 움직임으로 현장감이나 긴장감을 줍니다.', 'Лёгкое дрожание и неровное движение добавляют реализма или напряжения.'],
  },
  'locked-tripod': {
    label: ['固定機位', 'Locked tripod', '固定カメラ', '고정 촬영', 'Статика'],
    desc: ['攝影機完全靜止，只有主體移動', 'Keep the camera still and let the subject move.', 'カメラは固定し、被写体だけが動きます。', '카메라를 고정하고 피사체만 움직입니다.', 'Камера неподвижна, движется только объект.'],
  },
  'crane-up': {
    label: ['升鏡', 'Crane up', 'クレーンアップ', '크레인 업', 'Подъём'],
    desc: ['鏡頭從地面升起，展現全景', 'Rise from ground level to reveal the full scene.', '地面からカメラを上げて全景を見せます。', '지면에서 위로 올라가 장면 전체를 보여 줍니다.', 'Камера поднимается с уровня земли и открывает общий план.'],
  },
  'tilt-down': {
    label: ['向下俯搖', 'Tilt down', 'ティルトダウン', '틸트 다운', 'Наклон вниз'],
    desc: ['從天空向下俯搖至主體', 'Tilt down from the sky to the subject.', '空から被写体へとカメラを下に傾けます。', '하늘에서 피사체를 향해 카메라를 아래로 기울입니다.', 'Камера наклоняется от неба к объекту.'],
  },
  tracking: {
    label: ['跟拍', 'Tracking', '並走撮影', '트래킹', 'Сопровождение'],
    desc: ['與主體並行移動，方向和速度相同', 'Move alongside the subject at the same speed.', '被写体と同じ方向に同じ速度で並走します。', '피사체와 같은 방향과 속도로 나란히 이동합니다.', 'Камера движется рядом с объектом в том же направлении и с той же скоростью.'],
  },
  arc: {
    label: ['弧線移動', 'Arc', '弧を描く移動', '아크 이동', 'Движение по дуге'],
    desc: ['沿 30°–45° 的小弧線推近，比環繞更細微', 'Push in along a 30°–45° arc for a subtler move than an orbit.', '回り込みよりも緩やかに、30°〜45°の弧を描きながら近づきます。', '오비트보다 작은 30°~45°의 호를 그리며 다가갑니다.', 'Камера приближается по небольшой дуге в 30°–45°, плавнее, чем при облёте.'],
  },
};

export function presetLabels(locale: Locale) {
  return {
    emotion: { 'zh-CN': '情绪曲线', 'zh-TW': '情緒曲線', en: 'Emotional arc', ja: '感情の変化', ko: '감정 곡선', ru: 'Динамика эмоций' }[locale],
    name(template: StoryTemplate & { isPersonal?: boolean }) {
      if (template.isPersonal || locale === 'zh-CN') return template.name;
      if (locale === 'en' || !Object.hasOwn(names, template.id)) return template.nameEn || template.name;
      return names[template.id][nameColumn[locale]];
    },
    filter(source: string) {
      return locale === 'zh-CN' || !Object.hasOwn(filters, source) ? source : filters[source][column[locale]];
    },
    camera(preset: Pick<CameraPreset, 'id' | 'label' | 'desc'>) {
      if (locale === 'zh-CN' || !Object.hasOwn(cameras, preset.id)) return { label: preset.label, desc: preset.desc };
      const copy = cameras[preset.id as CameraId];
      return { label: copy.label[column[locale]], desc: copy.desc[column[locale]] };
    },
  };
}
