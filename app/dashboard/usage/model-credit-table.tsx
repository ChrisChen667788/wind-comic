import type { Translations } from '@/lib/i18n';
import type { StageCreditReport } from '@/lib/repos/stage-credit-report';

export function ModelCreditTable({ report, labels: t }: {
  report: StageCreditReport;
  labels: Translations['usagePage']['modelCredits'];
}) {
  return (
    <section className="cinema-card min-w-0 !p-4">
      <table className="w-full text-xs table-fixed tabular-nums">
        <caption className="text-left mb-3 text-sm font-semibold">{t.title}</caption>
        <thead><tr>
          {[t.channel, t.actual, t.estimated, t.reused].map(label =>
            <th key={label} scope="col" className="text-right first:text-left font-normal break-words">{label}</th>)}
        </tr></thead>
        <tbody>
          {(['api', 'studio'] as const).map(key => (
            <tr key={key} className="border-t border-[var(--border)]">
              <th scope="row" className="text-left py-2">{key === 'api' ? 'API' : t.studio}</th>
              <td className="text-right break-words">{report[key].reported}</td>
              <td className="text-right break-words">{report[key].estimated}</td>
              <td className="text-right break-words">{report[key].reused}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-[var(--muted)] mt-2">{t.description}</p>
    </section>
  );
}
