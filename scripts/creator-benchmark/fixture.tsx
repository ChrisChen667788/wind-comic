import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RecentShots } from '@/components/dashboard/recent-shots';
import { StoryboardDensity } from '@/components/project/storyboard-density';
import { ShotThumbnail } from '@/components/project/shot-thumbnail';
import { ShotInspector } from '@/components/project/shot-inspector';
import { StageNudge, useStageNudge } from '@/components/project/stage-nudge';
import { useStagePositions } from '@/components/project/stage-position-locks';
import { LocalizePanel } from '@/components/project/localize-panel';
import type { CreatorPath } from '@/lib/creator-benchmark';

function Resume() {
  const entries = [2, 3, 4].map((n) => ({
    id: 'episode-' + n,
    title: '远帆',
    episode: n,
    shot: 7,
    removed: false,
    total: 12,
    remaining: 2,
    next: 8,
    action: 'video' as const,
    editable: true,
  }));
  return <RecentShots items={entries} />;
}
function Grid() {
  const numbers = Array.from({ length: 1000 }, (_, i) => i + 1);
  return (
    <StoryboardDensity numbers={numbers}>
      {(_mode, chosen) =>
        numbers.map((n) => (
          <button key={n} data-shot={n} className="rounded border border-white/20">
            <ShotThumbnail src={'/thumb/' + n} alt={'镜头 ' + n} className="block aspect-video w-full" />
            <span className="block p-2 text-sm">
              镜头 {n}
              {n === chosen ? ' · 已选' : ''}
            </span>
          </button>
        ))
      }
    </StoryboardDensity>
  );
}
function Inspector() {
  const [open, toggle] = useState(false);
  return (
    <>
      <button type="button" className="rounded border p-3" onClick={() => toggle(true)}>
        检查第 7 镜
      </button>
      {open && (
        <ShotInspector
          shot={{ shotNumber: 7, description: '渡轮靠岸', duration: 4 }}
          frameClass="aspect-video"
          onClose={() => toggle(false)}
          onCinema={() => {}}
          onWorkshop={() => {}}
          onFrameInspect={() => {}}
        />
      )}
    </>
  );
}
function Stage() {
  const state = useStagePositions(() => ({
    camera: { x: 0, z: 0, yawDeg: 0, lens: '35' },
    actors: [{ id: 'a', name: '行人', x: 0, z: 5 }],
    props: [],
  }));
  const controls = useStageNudge(state);
  return (
    <>
      <StageNudge controls={controls} />
      <output data-x={state.scene.actors[0].x}>X = {state.scene.actors[0].x} m</output>
    </>
  );
}
const panels = {
  resume: Resume,
  grid: Grid,
  inspector: Inspector,
  stage: Stage,
  translation: () => <LocalizePanel projectId="sample" />,
};
const Panel = panels[location.pathname.slice(1) as CreatorPath];
createRoot(document.querySelector('main')!).render(<Panel />);
