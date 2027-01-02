// The browser only receives closed state codes and capacity figures.
export const deploymentRows = {
  database: '项目数据库',
  data: '数据目录',
  assets: '本地素材目录',
  temporary: '合成临时目录',
  ffmpeg: 'FFmpeg',
  ffprobe: 'FFprobe',
} as const;
export const deploymentStates = {
  ok: '可用',
  fallback: '已回退',
  absent: '尚未创建',
  missing: '缺失',
  denied: '权限不足',
  wrongType: '路径类型错误',
  noSpace: '空间已用尽',
  capacityUnknown: '容量未核实',
  unreachable: '查询失败',
  driverMismatch: '驱动配置不符',
  unknown: '未能检查',
} as const;
export type CheckName = keyof typeof deploymentRows;
export type CheckValue = { state: keyof typeof deploymentStates; freeBytes?: number };
export type DeploymentReport = { driver: 'sqlite' | 'postgres'; checks: Record<CheckName, CheckValue> };
export function isDeploymentReport(value: unknown): value is DeploymentReport {
  if (!value || typeof value !== 'object') return false;
  const data = value as DeploymentReport;
  return (
    ['sqlite', 'postgres'].includes(data.driver) &&
    !!data.checks &&
    Object.keys(deploymentRows).every((name) => {
      const row = data.checks[name as CheckName];
      return (
        !!row &&
        typeof row.state === 'string' &&
        Object.hasOwn(deploymentStates, row.state) &&
        (row.freeBytes === undefined || (Number.isSafeInteger(row.freeBytes) && row.freeBytes >= 0))
      );
    })
  );
}
