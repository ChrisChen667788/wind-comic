import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelCreditTable } from '@/app/dashboard/usage/model-credit-table';
import { getTranslations } from '@/lib/i18n';

describe('credit statements',()=>{
  it.each(['zh-CN','zh-TW','en','ja','ko','ru'] as const)('shows separate ledger columns in %s',locale=>{
    const labels=getTranslations(locale).usagePage.modelCredits;
    const root=document.createElement('div');
    root.innerHTML=renderToStaticMarkup(<ModelCreditTable labels={labels} report={{
      api:{reported:12,estimated:31,reused:4},studio:{reported:17,estimated:20,reused:1},
    }}/>);
    expect(root.querySelector('caption')?.textContent).toBe(labels.title);
    expect([...root.querySelectorAll('thead th')].map(n=>n.textContent)).toEqual([labels.channel,labels.actual,labels.estimated,labels.reused]);
    expect([...root.querySelectorAll('td')].map(n=>n.textContent)).toEqual(['12','31','4','17','20','1']);
    expect(root.textContent).not.toContain('¥');
  });
});
