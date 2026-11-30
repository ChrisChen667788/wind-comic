/**
 * v13.19 — 「这个脚本是不是被 `node 脚本路径` 直接运行的(而不是被 import)」。
 *
 * 原来八个脚本各写一份 `import.meta.url === \`file://${process.argv[1]}\``。这条等式只在路径
 * 「不经软链接、不含空格、全是 ASCII」时成立:
 *   - import.meta.url 是**解析过软链接**的真实路径(macOS 的 /tmp → /private/tmp、/var → /private/var,
 *     或者仓库放在软链接目录里),process.argv[1] 是你敲的那个路径;
 *   - import.meta.url 是 URL,空格和中文会被百分号编码,process.argv[1] 不会。
 * 两边对不上时等式为 false,`main()` 根本不执行 —— 脚本**退出码 0、一个字不打印**。
 * 其中三个是门禁(依赖审计、版本哈希核对、媒体体积预算):门禁静默退出 0 就是放行。
 *
 * 这里两边都先落到真实文件路径再比。
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * @param {string} importMetaUrl 调用方的 import.meta.url
 * @param {string | undefined} [argv1] 默认 process.argv[1];测试可注入
 */
export function isMain(importMetaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  let self;
  try { self = fileURLToPath(importMetaUrl); } catch { return false; }
  try { return realpathSync(argv1) === realpathSync(self); } catch { return argv1 === self; }
}
