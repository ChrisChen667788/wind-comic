'use client';
import { useEffect, useState, useRef, useCallback, type FormEvent } from 'react';
import { getToken } from '@/lib/auth';
import { stateLabels, useLabels } from '@/lib/asset-rights';
import {
  findLocations,
  samePhoto,
  seasons,
  type LocationList,
  type LocationCard,
} from '@/lib/location-cards';

const headers = (): Record<string,string> => {
  const token = getToken();
  return token ? { Authorization: 'Bearer ' + token } : {};
};
const input =
  'mt-1 block w-full min-w-0 rounded-lg border border-white/15 bg-zinc-950 p-2 text-sm text-white';
const link =
  'rounded-md px-3 py-2 text-xs text-amber-100 hover:bg-white/10 focus-visible:outline focus-visible:outline-amber-300 disabled:opacity-50';

export function LocationCards({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="cinema-card min-w-0 p-4">
      <button
        aria-expanded={open}
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between text-left"
      >
        <span>景点资料卡</span>
        <span className="text-xs text-white/60">{open ? '收起' : '按地点核对实景与来源'}</span>
      </button>
      {open && (
        <Catalog key={projectId} url={'/api/projects/' + encodeURIComponent(projectId) + '/locations'} />
      )}
    </section>
  );
}
function Photo({ card, url }: { card: LocationCard; url: string }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    let objectUrl = '';
    fetch(url + '?photo=' + encodeURIComponent(card.id) + '&revision=' + card.revision, {
      headers: headers(),
      signal: ctrl.signal,
      cache: 'no-store',
    })
      .then((res) => {
        if (!res.ok || res.headers.get('content-type') !== 'image/webp') throw Error();
        return res.blob();
      })
      .then((blob) => {
        if (!ctrl.signal.aborted) {
          objectUrl = URL.createObjectURL(blob);
          setSrc(objectUrl);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => {
      ctrl.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [card.id, card.revision, url]);
  if (failed) return <p role="alert">图片不可用或已修改，请重新核对原件和授权。</p>;
  if (!src) return <p role="status">正在核对实景图…</p>;
  // The private endpoint requires a session header. Only the short-lived blob is displayed.
  // eslint-disable-next-line @next/next/no-img-element
  return (
    <img
      className="mt-3 max-h-72 w-full rounded-lg object-contain"
      src={src}
      alt={card.area + ' ' + card.name + ' 实景参考'}
    />
  );
}
function Catalog({ url }: { url: string }) {
  const [report, setReport] = useState<LocationList>();
  const [query, setQuery] = useState('');
  const [edit, setEdit] = useState<LocationCard | null>();
  const [preview, setPreview] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const serial = useRef(0);
  const load = useCallback(
    async (notice = '') => {
      const ticket = ++serial.current;
      setBusy(true);
      setMessage('');
      setPreview('');
      try {
        const res = await fetch(url, { headers: headers(), cache: 'no-store' });
        if (!res.ok) throw Error();
        const next = await res.json();
        if (ticket === serial.current) {
          setReport(next);
          setMessage(notice);
        }
      } catch {
        if (ticket === serial.current) {
          setReport(undefined);
          setEdit(undefined);
          setMessage('读取失败，请检查项目权限后刷新。');
        }
      } finally {
        if (ticket === serial.current) setBusy(false);
      }
    },
    [url],
  );
  useEffect(() => {
    void load();
    return () => {
      serial.current++;
    };
  }, [load]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !report?.editable) return;
    const data = new FormData(event.currentTarget);
    const photo = report.photos.find((x) => x.ref === data.get('photo'));
    if (!photo || photo.state !== 'ok') return;
    const body = {
      ...Object.fromEntries(data),
      id: edit?.id,
      revision: edit?.revision ?? 0,
      aliases: String(data.get('aliases') || '')
        .split(/[,，、]/)
        .map((x) => x.trim())
        .filter(Boolean),
      photo: { ref: photo.ref, revision: photo.revision, fingerprint: photo.fingerprint },
    };
    const ticket = ++serial.current;
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (ticket !== serial.current) return;
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setEdit(undefined);
          setReport(undefined);
          setMessage('权限已变更，请刷新。');
          return;
        }
        setMessage(
          res.status === 409
            ? '资料或授权已变更，或同一区域内已有同名地点。保留本次输入，请核对后再试。'
            : '请核对字段、日期及实景图。请勿填写网址或联系方式。',
        );
        return;
      }
      setEdit(undefined);
      setQuery('');
      await load('已保存景点资料。');
    } catch {
      if (ticket === serial.current) setMessage('未收到保存结果，请先刷新确认。');
    } finally {
      if (ticket === serial.current) setBusy(false);
    }
  };
  const rows = report ? findLocations(report.cards, query) : [];
  const selected = edit && report?.photos.find((p) => samePhoto(edit.photo, p));
  return (
    <div className="mt-4 space-y-3 text-sm" aria-busy={busy}>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-44 text-xs">
          查找景点
          <input
            className={input}
            type="search"
            placeholder="名称、别名、地区或读音"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button className={link} disabled={busy} onClick={() => void load()}>
          刷新
        </button>
        {report?.editable && edit === undefined && (
          <button
            className="cinema-btn cinema-btn-primary"
            disabled={busy}
            onClick={() => {
              setEdit(null);
              setMessage('');
            }}
          >
            新增地点
          </button>
        )}
      </div>
      {message && (
        <p role="status" className="text-amber-200">
          {message}
        </p>
      )}
      {edit !== undefined && report?.editable && (
        <form key={edit?.id || 'new'} onSubmit={submit} className="rounded-xl border border-amber-200/25 p-3">
          <fieldset disabled={busy} className="grid min-w-0 gap-3 sm:grid-cols-2">
            <legend className="mb-2 font-medium">{edit ? '编辑地点' : '新地点'}</legend>
            <label>
              景点名称
              <input required name="name" maxLength={64} defaultValue={edit?.name} className={input} />
            </label>
            <label>
              所在地区
              <input
                required
                name="area"
                maxLength={64}
                defaultValue={edit?.area}
                placeholder="填市县或片区，勿填私人地址"
                className={input}
              />
            </label>
            <label>
              别名（用逗号分隔）
              <input name="aliases" defaultValue={edit?.aliases.join('，')} className={input} />
            </label>
            <label>
              地名读音
              <input
                name="pronunciation"
                required
                maxLength={100}
                defaultValue={edit?.pronunciation}
                className={input}
              />
            </label>
            <label>
              拍摄日期
              <input type="date" name="date" required defaultValue={edit?.date} className={input} />
            </label>
            <label>
              季节
              <select name="season" className={input} defaultValue={edit?.season || '不限'}>
                {seasons.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="min-w-0 sm:col-span-2">
              已获授权的本地场景图
              <select required name="photo" className={input} defaultValue={selected?.ref || ''}>
                <option value="">请选择实景图</option>
                {report.photos.map((p) => (
                  <option value={p.ref} key={p.ref} disabled={p.state !== 'ok'}>
                    {p.name} · {p.slot} · {p.source || stateLabels[p.state]}{' '}
                    {p.state === 'ok' ? '' : stateLabels[p.state]}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-xs leading-5 text-white/70 sm:col-span-2">
              请先把实拍照片存为项目场景图，并在素材授权中登记公开用途。图片仅作参考，拍摄地和画面中的地点可能不同。
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                className="cinema-btn cinema-btn-primary"
                disabled={!report.photos.some((p) => p.state === 'ok')}
              >
                保存资料
              </button>
              <button
                className={link}
                type="button"
                onClick={() => {
                  setEdit(undefined);
                  setMessage('');
                }}
              >
                取消
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {report && (
        <p className="text-xs text-white/65" role="status">
          {rows.length ? '找到 ' + rows.length + ' 个地点' : query ? '未找到匹配地点。' : '暂无景点资料。'}
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((card) => {
          const photo = report!.photos.find((p) => p.ref === card.photo.ref);
          const valid = samePhoto(card.photo, photo);
          return (
            <article
              key={card.id}
              className="min-w-0 space-y-2 break-words rounded-xl border border-white/10 bg-white/[.03] p-3"
            >
              <div className="text-xs text-amber-200">{card.area}</div>
              <h4 className="text-base font-semibold">
                {card.name} <span className="text-xs font-normal text-white/60">{card.pronunciation}</span>
              </h4>
              {!!card.aliases.length && <p>别名 · {card.aliases.join('、')}</p>}
              <p className="text-xs text-white/70">
                {card.date} · {card.season}
              </p>
              {valid && photo ? (
                <>
                  <p>
                    来源 · {photo.source || photo.name} · 附件 {photo.slot}
                  </p>
                  <p className="text-xs text-white/65">
                    {photo.scope && useLabels[photo.scope]} {photo.expires && ' · 至 ' + photo.expires}
                  </p>
                  <button
                    className={link}
                    type="button"
                    aria-expanded={preview === card.id}
                    onClick={() => setPreview(preview === card.id ? '' : card.id)}
                  >
                    {preview === card.id ? '隐藏实景' : '核对实景'}
                  </button>
                  {preview === card.id && <Photo key={card.revision} card={card} url={url} />}
                </>
              ) : (
                <p role="status" className="text-amber-200">
                  原图或授权已变化，需重新关联。
                </p>
              )}
              {report?.editable && edit === undefined && (
                <button
                  className={link}
                  disabled={busy}
                  onClick={() => {
                    setEdit(card);
                    setMessage('');
                  }}
                >
                  编辑资料
                </button>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
