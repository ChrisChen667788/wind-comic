'use client';
import { useRef, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import {
  exportPreferences,
  preferencesLimit,
  previewPreferences,
  RollbackFailed,
} from '@/lib/portable-preferences';

const copy: Record<Locale, string[]> = {
  'zh-CN': [
    '迁移个人设置',
    '仅迁移已保存的界面和创作选项。排除账户、密钥、地址、通知、隐私、项目与自定义文本。',
    '导出设置',
    '预览本地文件',
    '应用这些设置',
    '撤销迁移',
    '已应用。新建作品时使用创作预设。',
    '已撤销',
    '请检查文件、存储权限或本地变更，再重新预览。',
    '没有可导出的设置或无法读取本机存储。',
    '回退不完整，请检查本机设置。',
    '界面语言',
    '主题',
    '制作语言',
    '画幅',
    '剧本语言',
    '草图锁',
    '开',
    '关',
  ],
  'zh-TW': [
    '移轉個人設定',
    '只移轉已儲存的介面和創作選項。排除帳戶、金鑰、位址、通知、隱私、專案及自訂文字。',
    '匯出設定',
    '預覽本機檔案',
    '套用設定',
    '復原移轉',
    '已套用。建立作品時使用創作預設。',
    '已復原',
    '請檢查檔案、儲存權限或本機變更，再重新預覽。',
    '沒有可匯出的設定或無法讀取本機儲存。',
    '復原不完整，請檢查本機設定。',
    '介面語言',
    '主題',
    '製作語言',
    '畫幅',
    '劇本語言',
    '草圖鎖',
    '開',
    '關',
  ],
  en: [
    'Transfer preferences',
    'Saved interface and creation options only. Excludes accounts, keys, addresses, alerts, privacy, projects and custom text.',
    'Export settings',
    'Preview local file',
    'Apply settings',
    'Undo transfer',
    'Applied. Creation presets take effect on new projects.',
    'Transfer undone',
    'Check your file, storage access or local changes and preview again.',
    'No saved preferences or storage unavailable.',
    'Rollback incomplete. Check local settings.',
    'Interface',
    'Theme',
    'Production language',
    'Frame',
    'Script language',
    'Sketch lock',
    'On',
    'Off',
  ],
  ja: [
    '設定の移行',
    '保存済みの表示と制作設定のみ。アカウント、キー、アドレス、通知、プライバシー、作品、自由入力は除外します。',
    '設定を書き出す',
    'ファイルを確認',
    '設定を適用',
    '移行を取り消す',
    '適用しました。制作設定は新規作品で有効です。',
    '取り消しました',
    'ファイル、保存権限、変更を確認して再度お試しください。',
    '設定がないか、読み取れません。',
    '復元が不完全です。設定をご確認ください。',
    '表示言語',
    'テーマ',
    '制作言語',
    '画面比',
    '脚本言語',
    '下絵ロック',
    'オン',
    'オフ',
  ],
  ko: [
    '설정 이전',
    '저장된 화면 및 창작 설정만 포함합니다. 계정, 키, 주소, 알림, 개인정보, 프로젝트, 사용자 텍스트는 제외됩니다.',
    '설정 내보내기',
    '파일 미리 보기',
    '설정 적용',
    '이전 취소',
    '적용했습니다. 창작 설정은 새 작품부터 사용됩니다.',
    '취소했습니다',
    '파일, 저장 권한, 변경 사항을 확인하고 다시 시도하세요.',
    '저장된 설정이 없거나 읽을 수 없습니다.',
    '복원이 완료되지 않았습니다. 설정을 확인하세요.',
    '화면 언어',
    '테마',
    '제작 언어',
    '화면 비율',
    '대본 언어',
    '스케치 잠금',
    '켬',
    '끔',
  ],
  ru: [
    'Перенос настроек',
    'Только сохранённые параметры интерфейса и создания. Исключены аккаунты, ключи, адреса, уведомления, приватность, проекты и произвольный текст.',
    'Экспорт настроек',
    'Просмотреть файл',
    'Применить',
    'Отменить перенос',
    'Применено. Параметры создания действуют для новых проектов.',
    'Перенос отменён',
    'Проверьте файл, доступ к хранилищу и локальные изменения. Повторите просмотр.',
    'Нет настроек или хранилище недоступно.',
    'Откат не завершён. Проверьте настройки.',
    'Язык интерфейса',
    'Тема',
    'Язык проекта',
    'Формат',
    'Язык сценария',
    'Фиксация эскиза',
    'Вкл',
    'Выкл',
  ],
};
const labels = ['locale', 'theme', 'production', 'aspect', 'scriptLanguage', 'sketchLock'];
type Review = ReturnType<typeof previewPreferences>;
export function PreferenceTransfer({ locale }: { locale: Locale }) {
  const t = copy[locale],
    input = useRef<HTMLInputElement>(null),
    seq = useRef(0);
  const [review, setReview] = useState<Review | null>(null);
  const [undo, setUndo] = useState<null | (() => void)>(null);
  const [status, setStatus] = useState(0);
  function show(v?: string | boolean) {
    return typeof v === 'boolean' ? t[v ? 17 : 18] : (v ?? '—');
  }
  function download() {
    try {
      const text = exportPreferences(window.localStorage);
      const a = document.createElement('a');
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.href = url;
      a.download = 'wind-comic-preferences.json';
      try {
        a.click();
        setStatus(0);
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
    } catch {
      setStatus(9);
    }
  }
  async function choose(file?: File) {
    const id = ++seq.current;
    setReview(null);
    setStatus(0);
    if (!file) return;
    try {
      if (file.size > preferencesLimit) throw new Error();
      const text = await file.text();
      if (id === seq.current) setReview(previewPreferences(text, window.localStorage));
    } catch {
      if (id === seq.current) setStatus(8);
    }
  }
  function change(back: boolean) {
    seq.current++;
    setReview(null);
    try {
      if (back && undo) {
        undo();
        setUndo(null);
      } else if (!back && review) {
        const restore = review.apply();
        setUndo(() => restore);
      } else return;
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
      setStatus(back ? 7 : 6);
    } catch (e) {
      setStatus(e instanceof RollbackFailed ? 10 : 8);
      setUndo(null);
    }
  }
  const btn = 'min-h-11 rounded-xl border border-white/30 px-3 py-2 text-sm hover:bg-white/10';
  return (
    <details className="min-w-0 rounded-2xl border border-white/15 p-4 text-white [overflow-wrap:anywhere]">
      <summary className="cursor-pointer font-medium">{t[0]}</summary>
      <p className="my-3 text-sm leading-6 text-neutral-300">{t[1]}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={download}>
          {t[2]}
        </button>
        <input
          ref={input}
          hidden
          type="file"
          accept="application/json,.json"
          aria-label={t[3]}
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <button className={btn} type="button" onClick={() => input.current?.click()}>
          {t[3]}
        </button>
      </div>
      {review && (
        <>
          <dl className="my-3 divide-y divide-white/10 text-sm">
            {review.rows.map(({ key, value, previous }) => (
              <div key={key} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <dt className="text-neutral-300">{t[11 + labels.indexOf(key)]}</dt>
                <dd>
                  {show(previous)} → <strong>{show(value)}</strong>
                </dd>
              </div>
            ))}
          </dl>
          <button
            type="button"
            className="mr-2 min-h-11 rounded-xl bg-amber-200 px-4 font-medium text-black"
            onClick={() => change(false)}
          >
            {t[4]}
          </button>
        </>
      )}
      {status > 0 && (
        <p className="my-3 text-sm" role={status >= 8 ? 'alert' : 'status'}>
          {t[status]}
        </p>
      )}
      {undo && (
        <button type="button" className={btn + ' mt-2'} onClick={() => change(true)}>
          {t[5]}
        </button>
      )}
    </details>
  );
}
