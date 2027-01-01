import { renderOffline } from '../lib/offline-render';
const stages = { clip: '镜头', join: '转场', film: '成片' };
async function execute() {
  if (process.argv.length !== 3) {
    console.error('请提供本机的 render-plan.json 文件。');
    process.exitCode = 2;
    return;
  }
  try {
    const { output, frames } = await renderOffline(process.argv[2], (e) => {
      console.log(
        stages[e.stage] +
          (e.stage === 'film' ? '' : e.index + 1) +
          ' · ' +
          (e.cached ? '已复用' : '已渲染') +
          ' · ' +
          e.frames +
          ' 帧',
      );
    });
    console.log('完成 ' + frames + ' 帧。文件位于清单旁的 .wind-comic-offline/' + output);
  } catch (e) {
    console.error(
      e instanceof Error && e.name === 'PlanError'
        ? e.message
        : '无法完成离线渲染。请检查清单、原片、磁盘空间和 FFmpeg。已有结果保留，修复后可重新运行。',
    );
    process.exitCode = 1;
  }
}
void execute();
