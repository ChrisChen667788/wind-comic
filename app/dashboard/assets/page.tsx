'use client';

import { useWorkbenchText } from '@/hooks/use-workbench-text';

import { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Users, Mountains as Mountain, FilmStrip as Film, Video, MusicNotes as Music, FileText, Package, Play, Trash as Trash2 } from '@phosphor-icons/react';
import { getToken } from '@/lib/auth';
import { VideoModal } from '@/components/ui/video-modal';
import { ImageLightboxModal } from '@/components/ui/image-lightbox';
import { AudioPlayerModal } from '@/components/ui/audio-player-modal';
import { ScriptViewerModal } from '@/components/ui/script-viewer-modal';
import { loadList } from '@/lib/load-list';
import { LoadErrorState } from '@/components/ui/load-error-state';
import { countText } from '@/lib/metric-display';
import { assetDisplayTitle, buildStoryboardIndex } from '@/lib/asset-title';
import { StageModelLibrary } from '@/components/assets/stage-model-library';

interface AssetItem {
  id: string;
  projectId: string;
  type: string;
  name: string;
  data: Record<string, any>;
  mediaUrls: string[];
  shotNumber?: number;
  version: number;
  confirmed: boolean;
  createdAt: string;
  updatedAt: string;
}

const TYPE_META: Record<string, { label: string; icon: any; color: string }> = {
  character: { label: '角色', icon: Users, color: 'text-amber-400 bg-amber-500/15' },
  scene: { label: '场景', icon: Mountain, color: 'text-emerald-400 bg-emerald-500/15' },
  storyboard: { label: '分镜', icon: Film, color: 'text-cyan-400 bg-cyan-500/15' },
  video: { label: '视频', icon: Video, color: 'text-pink-400 bg-pink-500/15' },
  script: { label: '剧本', icon: FileText, color: 'text-purple-400 bg-purple-500/15' },
  music: { label: '配乐', icon: Music, color: 'text-indigo-400 bg-indigo-500/15' },
  final_video: { label: '成片', icon: Play, color: 'text-rose-400 bg-rose-500/15' },
  timeline: { label: '时间线', icon: Film, color: 'text-blue-400 bg-blue-500/15' },
};

const TYPE_FILTERS = ['all', 'character', 'scene', 'storyboard', 'video', 'music', 'script'];

function isImageAsset(asset: AssetItem): boolean {
  if (!asset.mediaUrls?.length) return false;
  const url = asset.mediaUrls[0];
  if (url.startsWith('data:image/svg')) return false;
  if (['character', 'scene', 'storyboard'].includes(asset.type)) return true;
  if (/\.(jpg|jpeg|png|gif|webp)/i.test(url)) return true;
  return false;
}

// ImagePreviewModal 已抽成共享组件 @/components/ui/image-lightbox#ImageLightboxModal
// 见 components/nodes/character-node/scene-node 也复用同一个 modal


export default function AssetsPage() {
  const uiText = useWorkbenchText();
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [loading, setLoading] = useState(true);
  // v12.434:同角色库。v12.345 的注释里写过「整个素材库空白至今」—— 同一条路径。
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState('all');
  // v13.35:素材库分两半 —— 创作过程自动产出的,和可以反复用的 3D 模型
  const [view, setView] = useState<'made' | 'models'>('made');
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoSrc, setVideoSrc] = useState('');
  const [videoTitle, setVideoTitle] = useState('');
  const [imagePreview, setImagePreview] = useState<{ src: string; title: string; index: number } | null>(null);
  const [audioModal, setAudioModal] = useState<{ open: boolean; src: string; title: string; subtitle?: string }>({ open: false, src: '', title: '' });
  const [scriptModal, setScriptModal] = useState<{ open: boolean; name: string; data: any; projectId?: string }>({ open: false, name: '', data: {} });

  useEffect(() => {
    fetchAssets();
  }, []);

  const fetchAssets = async () => {
    setLoading(true);
    setLoadError(null);
    // 修前读不到时说的是「完成一次创作后素材会自动入库」——
    // 用户会以为产出全没了,然后等一个永远不会来的「自动入库」。
    // v12.434:同角色库 —— 本页 DELETE 带 Bearer、GET 不带(见下方 removeAsset)。
    const t = getToken();
    const r = await loadList<any>('/api/assets', {
      init: t ? { headers: { Authorization: `Bearer ${t}` } } : undefined,
    });
    if (r.ok) setAssets(r.items);
    else setLoadError(r.reason);
    setLoading(false);
  };

  const removeAsset = async (id: string, name: string) => {
    if (!confirm(`确定删除资产「${name || id}」?此操作不可恢复。`)) return;
    try {
      const t = getToken();
      const res = await fetch(`/api/assets?id=${encodeURIComponent(id)}`, {
        method: 'DELETE', headers: t ? { Authorization: `Bearer ${t}` } : {},
      });
      if (res.ok) setAssets((as) => as.filter((a) => a.id !== id));
      else { const b = await res.json().catch(() => ({})); alert(b.message || uiText("删除失败")); }
    } catch { alert(uiText("删除失败")); }
  };

  const filtered = filter === 'all' ? assets : assets.filter(a => a.type === filter);
  // v12.436:视频资产自己没有描述(179 个一个都没有),借同项目同镜号的分镜描述当标题
  const storyboardIdx = useMemo(() => buildStoryboardIndex(assets), [assets]);
  const imageAssets = filtered.filter(a => isImageAsset(a));

  const handleMediaClick = (asset: AssetItem) => {
    const url = asset.mediaUrls?.[0];
    if (!url) return;

    if (['video', 'final_video'].includes(asset.type)) {
      setVideoSrc(url);
      setVideoTitle(asset.name);
      setVideoModalOpen(true);
    } else if (asset.type === 'music') {
      // v2.11: 用带进度条的 AudioPlayerModal 替代裸 new Audio().play()
      const subtitle = [asset.data?.mood, asset.data?.bpm ? `${asset.data.bpm}bpm` : null]
        .filter(Boolean).join(' · ') || undefined;
      setAudioModal({ open: true, src: url, title: asset.name, subtitle });
    } else if (isImageAsset(asset)) {
      const idx = imageAssets.findIndex(a => a.id === asset.id);
      setImagePreview({ src: url, title: asset.name, index: idx >= 0 ? idx : 0 });
    }
  };

  const openAsset = (asset: AssetItem) => {
    // 剧本资产没有 mediaUrls, 不走 handleMediaClick
    if (asset.type === 'script') {
      setScriptModal({ open: true, name: asset.name, data: asset.data || {}, projectId: asset.projectId });
      return;
    }
    handleMediaClick(asset);
  };

  const navigateImage = (delta: number) => {
    if (!imagePreview) return;
    const next = imagePreview.index + delta;
    if (next < 0 || next >= imageAssets.length) return;
    const a = imageAssets[next];
    setImagePreview({ src: a.mediaUrls[0], title: a.name, index: next });
  };

  return (
    <div>
      <div className="flex justify-between items-center mb-6">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <Package className="w-6 h-6 text-[#E8C547]" />
            {uiText("素材库")}
          </h2>
          <p className="text-sm text-[var(--muted)] mt-1">
            {view === 'made' ? <>{uiText("创作产生的数字资产 · 共")} {countText(assets.length, loadError)} {uiText("个")}</> : uiText("导演台用的道具、场景、角色模型 · 传一次,以后每个项目都能用")}
          </p>
        </div>
        <div role="tablist" aria-label={uiText("素材库")} className="flex gap-1 rounded-xl bg-white/5 p-1">
          {([['made', '创作产出'], ['models', '3D 模型']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${view === id ? 'bg-[#E8C547]/20 text-[#E8C547]' : 'text-gray-400 hover:text-white'}`}>
              {uiText(label)}
            </button>
          ))}
        </div>
      </div>

      {view === 'models' ? <StageModelLibrary /> : (
        <>

      {/* 类型筛选 */}
      <div className="flex gap-2 mb-6 overflow-x-auto pb-2">
        {TYPE_FILTERS.map(t => {
          const meta = TYPE_META[t];
          const count = t === 'all' ? assets.length : assets.filter(a => a.type === t).length;
          return (
            <button
              key={t}
              onClick={() => setFilter(t)}
              className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition-all ${
                filter === t
                  ? 'bg-[#E8C547]/20 text-[#E8C547] border border-[#E8C547]/30'
                  : 'bg-white/5 text-gray-400 border border-transparent hover:bg-white/10'
              }`}
            >
              {t === 'all' ? uiText("全部") : meta?.label || t}
              <span className="text-[10px] opacity-60">({count})</span>
            </button>
          );
        })}
      </div>

      {/* 资产网格 */}
      {loading ? (
        <div className="text-center py-20 text-gray-500">
          <div className="w-8 h-8 border-2 border-[#E8C547] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          {uiText("加载中...")}
        </div>
      ) : loadError ? (
        <LoadErrorState what={uiText("素材库")} reason={loadError} onRetry={fetchAssets} />
      ) : filtered.length === 0 ? (
        <div className="text-center py-20 text-gray-500">
          <Package className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p className="text-sm">{filter === 'all' ? uiText("暂无素材") : uiText("该类型暂无素材")}</p>
          <p className="text-xs mt-1 text-gray-600">{uiText("完成一次创作后，生成的角色、场景、分镜等素材会自动入库")}</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 gap-3">
          {filtered.map(asset => {
            const meta = TYPE_META[asset.type] || TYPE_META.script;
            const IconComp = meta.icon;
            const hasMedia = asset.mediaUrls?.length > 0;
            const isImg = isImageAsset(asset);
            const isVid = hasMedia && ['video', 'final_video'].includes(asset.type);
            const title = assetDisplayTitle(asset, storyboardIdx);

            return (
              <div
                key={asset.id}
                className="bg-[var(--surface)] border border-[var(--border)] rounded-md overflow-hidden group hover:border-[var(--cinema-amber)]/40 transition-colors duration-300 cursor-pointer"
                onClick={() => openAsset(asset)}
              >
                {/* 媒体预览 — v8.3 P5: object-contain 完整显示 (不再裁切, 免点开才能看全) */}
                <div className="aspect-[4/3] bg-black/40 relative overflow-hidden grid place-items-center">
                  {isImg && asset.mediaUrls[0] ? (
                    <img loading="lazy" decoding="async" src={asset.mediaUrls[0]} alt={asset.name} className="w-full h-full object-contain group-hover:scale-[1.03] transition-transform duration-300" />
                  ) : isVid && asset.mediaUrls[0] ? (
                    <>
                      <video src={asset.mediaUrls[0]} muted preload="metadata" className="w-full h-full object-contain" />
                      <div className="absolute inset-0 bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity grid place-items-center">
                        <Play className="w-8 h-8 text-white" />
                      </div>
                    </>
                  ) : asset.data?.description || asset.data?.content || asset.data?.text ? (
                    // v12.436:剧本/配乐这类没有画面的资产,修前是一整格只放一个 20% 透明度的图标,
                    // 在密网格里白占一格还看不出是什么。有文字就把文字摘录摆上来。
                    <div className="w-full h-full p-3 pt-8 text-left overflow-hidden">
                      <p className="text-[10.5px] leading-relaxed text-[var(--muted)] line-clamp-6">
                        {String(asset.data?.description || asset.data?.content || asset.data?.text).slice(0, 180)}
                      </p>
                    </div>
                  ) : (
                    <div className="w-full h-full grid place-items-center">
                      <IconComp className={`w-10 h-10 opacity-20 ${meta.color.split(' ')[0]}`} />
                    </div>
                  )}

                  {/* 类型标签 */}
                  <div className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-medium ${meta.color}`}>
                    {meta.label}
                  </div>

                  {/* v11.2.0 删除按钮(hover) */}
                  <button type="button"
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); removeAsset(asset.id, asset.name); }}
                    title={uiText("删除资产(不可恢复)")}
                    className="absolute bottom-2 right-2 w-7 h-7 rounded-full bg-black/60 hover:bg-rose-600/80 backdrop-blur-sm flex items-center justify-center text-white/80 hover:text-white opacity-0 group-hover:opacity-100 transition-all z-10">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>

                  {/* 版本标签 */}
                  {asset.version > 1 && (
                    <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-black/60 text-[9px] text-white">
                      v{asset.version}
                    </div>
                  )}
                </div>

                {/* 信息 —— v12.436:1095 个资产里 488 个叫「镜头 N / 视频 N」这类机器名,
                    一屏十几张卡全叫一个名字。标题换成画面描述的第一小句,机器名降为副标签。 */}
                <div className="p-2.5">
                  <h4 className="text-[12.5px] font-medium text-white line-clamp-2 leading-snug" title={asset.name}>{title}</h4>
                  <div className="flex items-center justify-between mt-1.5 gap-2">
                    {/* 右侧已有「镜头 N」;机器名再放一遍就是「镜头 1 … 镜头 1」重复,放进标题的悬停提示 */}
                    <span className="text-[10px] text-gray-500 truncate">
                      {new Date(asset.createdAt).toLocaleDateString('zh-CN')}
                    </span>
                    {asset.shotNumber && (
                      <span className="text-[10px] text-cyan-500">{uiText("镜头")} {asset.shotNumber}</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      <VideoModal
        open={videoModalOpen}
        onOpenChange={setVideoModalOpen}
        src={videoSrc}
        title={videoTitle}
      />

      {imagePreview && (
        <ImageLightboxModal
          src={imagePreview.src}
          title={imagePreview.title}
          onClose={() => setImagePreview(null)}
          onPrev={() => navigateImage(-1)}
          onNext={() => navigateImage(1)}
          hasPrev={imagePreview.index > 0}
          hasNext={imagePreview.index < imageAssets.length - 1}
        />
      )}

      <AudioPlayerModal
        open={audioModal.open}
        onOpenChange={(o) => setAudioModal((s) => ({ ...s, open: o }))}
        src={audioModal.src}
        title={audioModal.title}
        subtitle={audioModal.subtitle}
      />

      <ScriptViewerModal
        open={scriptModal.open}
        onOpenChange={(o) => setScriptModal((s) => ({ ...s, open: o }))}
        name={scriptModal.name}
        data={scriptModal.data}
        projectId={scriptModal.projectId}
      />
    </div>
  );
}
