#!/usr/bin/env bash
# scripts/docker-demo-smoke.sh — 零 key 演示在**生产镜像**里能不能真出一部成片(v13.6)。
#
# 为什么要有它:v13.1 的官方镜像跑 docker-compose.demo.yml,每次都合成失败 —— 镜像构建绿、
# 冒烟(只打首页)绿、容器 healthy,可成片是全硬切的 concat 兜底,data/composed/ 里还躺着 0 字节的 final-*.mp4;
# 完成事件里的质检报告甚至写着「全片零质量干预,一次成型」。首页能打开 ≠ 产品能用。
#
# 它做的事和一个新用户第一分钟做的一样:登录 demo 账号 → 提交一个创意 → 等流水线跑完 → 拿成片,
# 然后用镜像里的 ffprobe 量:有视频流、有音轨、时长对得上、不是 concat 兜底、日志里没有合成报错。
#
# 用法:
#   DEMO_PASSWORD=... scripts/docker-demo-smoke.sh <容器名> [base_url]
#   base_url 默认 http://localhost:3100;容器必须以 MOCK_ENGINES=1 启动。
set -euo pipefail

CONTAINER="${1:?用法: DEMO_PASSWORD=... $0 <容器名> [base_url]}"
BASE="${2:-http://localhost:3100}"
: "${DEMO_PASSWORD:?需要 DEMO_PASSWORD(与容器启动时设的一致)}"
EMAIL="${DEMO_EMAIL:-demo@qfmanju.ai}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "❌ $*"; echo "── 容器日志(末 40 行)──"; docker logs "$CONTAINER" 2>&1 | tail -40; exit 1; }

echo "① 等 /api/health 变绿"
for i in $(seq 1 60); do
  if curl -sf -o /dev/null "$BASE/api/health"; then echo "   ✅ 第 ${i} 次探测通过"; break; fi
  [ "$i" = 60 ] && fail "/api/health 120 秒内没有变绿:$(curl -s "$BASE/api/health" || true)"
  sleep 2
done

echo "② 登录演示账号"
python3 -c 'import json,os,sys; print(json.dumps({"email":sys.argv[1],"password":os.environ["DEMO_PASSWORD"]}))' "$EMAIL" |
  curl -fsS -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' --data-binary @- > "$WORK/login.json" || fail "登录失败"
python3 - "$WORK/login.json" > "$WORK/auth.header" <<'PYAUTH' || fail "登录没有返回有效令牌"
import json, re, sys
token = json.load(open(sys.argv[1])).get("token", "")
if not re.fullmatch(r"[A-Za-z0-9._-]+", token):
    sys.exit(1)
print("Authorization: Bearer " + token)
PYAUTH
echo "   ✅ 拿到令牌"

echo "③ 提交创意并等流水线跑完(SSE,上限 300 秒)"
IDEA='都市悬疑:雨夜的上海弄堂里,落魄侦探林默接到一通匿名电话,失踪三年的妹妹留下的怀表突然开始倒走,他必须在天亮前找到真相'
CREATE_BODY="$(python3 -c 'import json,sys; print(json.dumps({"idea":sys.argv[1],"aspect":"16:9","duration":30}))' "$IDEA")"
curl -sN --max-time 300 -X POST "$BASE/api/create-stream" \
  -H "@$WORK/auth.header" -H 'Content-Type: application/json' -d "$CREATE_BODY" > "$WORK/sse.log" || true
grep -q '"type":"complete"' "$WORK/sse.log" || fail "流水线没有跑到 complete:$(head -c 400 "$WORK/sse.log")"

python3 - "$WORK/sse.log" "$WORK" <<'PY'
import json, sys, pathlib
done = None
for line in open(sys.argv[1], encoding='utf-8'):
    if line.startswith('data: ') and '"type":"complete"' in line:
        done = json.loads(line[6:])['data']
er = (done or {}).get('editResult') or {}
url = er.get('finalVideoUrl') or ''
warns = ' / '.join(er.get('audioWarnings') or [])
work = pathlib.Path(sys.argv[2])
(work / "url").write_text(url)
(work / "duration").write_text(str(er.get("totalDuration") or 0))
(work / "warnings").write_text(warns)
PY
FINAL_URL="$(cat "$WORK/url")"
TOTAL_DURATION="$(cat "$WORK/duration")"
WARNINGS="$(cat "$WORK/warnings")"
[ -n "$FINAL_URL" ] || fail "完成事件里没有 finalVideoUrl"
# 只向本次测试的同一实例发送登录头。拒绝外部地址和重定向。
film_url() {
  case "$1" in
    "$BASE"/*) printf '%s' "$1" ;;
    /*) printf '%s%s' "$BASE" "$1" ;;
    *) return 1 ;;
  esac
}
case "$FINAL_URL" in
  *concat-*) fail "成片是 concat 兜底(转场/字幕/响度归一全丢)—— 完整合成失败了。提示:$WARNINGS" ;;
esac
case "$WARNINGS" in
  *concat*) fail "合成降级到了 concat:$WARNINGS" ;;
esac

echo "④ 下载成片并用镜像里的 ffprobe 量"
URL="$(film_url "$FINAL_URL")" || fail "成片地址不属于当前实例"
curl -sf -H "@$WORK/auth.header" -o "$WORK/final.mp4" "$URL" || fail "下载成片失败"
SIZE="$(wc -c < "$WORK/final.mp4" | tr -d ' ')"
[ "$SIZE" -gt 10000 ] || fail "成片只有 ${SIZE} 字节"
docker exec -i "$CONTAINER" ffprobe -v error -show_entries format=duration -show_entries stream=codec_type,width,height \
  -of json -i pipe:0 < "$WORK/final.mp4" > "$WORK/probe.json" || fail "ffprobe 读不了成片"
python3 - "$WORK/probe.json" "$SIZE" "$TOTAL_DURATION" <<'PY' || fail "成片探测不达标"
import json, sys
p = json.load(open(sys.argv[1]))
size, declared = int(sys.argv[2]), float(sys.argv[3])
dur = float(p.get('format', {}).get('duration') or 0)
kinds = [s.get('codec_type') for s in p.get('streams', [])]
v = next((s for s in p.get('streams', []) if s.get('codec_type') == 'video'), {})
print(f"   时长 {dur:.2f}s(流水线回报 {declared:.2f}s)· {size} 字节 · {v.get('width')}x{v.get('height')} · 流 {kinds}")
assert 'video' in kinds, '没有视频流'
assert 'audio' in kinds, '没有音轨'
assert dur > 5, f'时长只有 {dur}s'
PY

echo "⑤ 日志里不能有合成报错"
# 先落盘再 grep —— 不能写成 `docker logs | grep -q`:脚本开着 pipefail,grep -q 一命中就退出,
# docker logs 还在写、吃 SIGPIPE,整条管道返回 141,if 判假 → 日志里真有合成报错反而放行。
# 只有报错行恰好在日志末尾时才拦得住,所以平时看不出来(v13.8 会话实测 3/3 放行后报出)。
docker logs "$CONTAINER" > "$WORK/container.log" 2>&1 || true
if grep -q '\[Composer\] FFmpeg error' "$WORK/container.log"; then
  fail "日志里有合成报错:$(grep -A1 '\[Composer\] FFmpeg' "$WORK/container.log" | head -4)"
fi
# v13.8:镜像设了 FFMPEG_PATH,就得证明应用真用了它 —— v13.8 之前代码根本不读这个变量,
# 设了也白设,而从外面看不出任何区别。日志那行由 lib/ffmpeg-bin.ts 打,来源写的是解析顺序里哪一步命中的。
echo "⑥ 合成用的是 FFMPEG_PATH 指定的那个 ffmpeg"
WANT="$(docker exec "$CONTAINER" sh -c 'printf %s "${FFMPEG_PATH:-}"')"
if [ -n "$WANT" ]; then
  grep -qF "[FFmpeg] Using binary: $WANT (from FFMPEG_PATH)" "$WORK/container.log" \
    || fail "容器设了 FFMPEG_PATH=$WANT,应用却没用它:$(grep -F '[FFmpeg] Using binary' "$WORK/container.log" | head -2)"
  echo "   ✅ $WANT"
else
  echo "   (容器没设 FFMPEG_PATH,跳过)"
fi
# 镜像里装了中文字体 ≠ 代码找得到它。13.27.0 及之前的镜像就是这样:构建时 fc-match 自证通过,而代码自己的字体清单里
# 没有 Alpine 的目录,于是每部片都跳过字幕烧录 —— 成片照出、日志只有一行 warn,这个冒烟一直是绿的。
# 上面那部片发现不了:假引擎编的剧本没有台词。所以再粘一份带对白的剧本,出竖屏片(最容易切字),直接数成片画面上的字。
echo "⑦ 带台词的竖屏片:字幕真的烧进画面,而且没被左右切掉"
SCRIPT='第1场 旧书店 夜
△画面：林默推开门，抖落伞上的雨水，昏黄的灯光照在满墙的旧书上。
林默：老板，还有人在吗？我是来取三年前寄放在这里的那只旧怀表的。
第2场 书店里间 夜
△画面：老板取出一个落灰的木盒，双手递给林默，窗外的雨越下越大。
老板：你妹妹走之前反复叮嘱我，这只表如果开始倒着走，就一定要亲手交给你。
第3场 弄堂口 夜
△画面：林默站在雨里打开木盒，怀表的指针突然停住，路灯一盏接一盏熄灭。
林默：它已经倒着走了三天，每天夜里十二点整，都会停在同一个位置。'
CREATE_BODY="$(python3 -c 'import json,sys; print(json.dumps({"idea":sys.argv[1],"aspect":"9:16","duration":30}))' "$SCRIPT")"
curl -sN --max-time 300 -X POST "$BASE/api/create-stream" \
  -H "@$WORK/auth.header" -H 'Content-Type: application/json' -d "$CREATE_BODY" > "$WORK/sse2.log" || true
URL="$(python3 - "$WORK/sse2.log" <<'PY'
import json, sys
done = None
for line in open(sys.argv[1], encoding='utf-8'):
    if line.startswith('data: ') and '"type":"complete"' in line:
        done = json.loads(line[6:])['data']
print(((done or {}).get('editResult') or {}).get('finalVideoUrl') or '')
PY
)"
docker logs "$CONTAINER" > "$WORK/container.log" 2>&1 || true
if grep -qF '找不到可用 CJK 字体' "$WORK/container.log"; then
  fail "代码找不到中文字体,成片没有字幕:$(grep -m1 -F '找不到可用 CJK 字体' "$WORK/container.log")"
fi
[ -n "$URL" ] || fail "带台词的剧本没有出片:$(head -c 400 "$WORK/sse2.log")"
URL="$(film_url "$URL")" || fail "成片地址不属于当前实例"
curl -sf -H "@$WORK/auth.header" -o "$WORK/film2.mp4" "$URL" || fail "下载成片失败"
docker exec -i "$CONTAINER" sh -c 'cat > /tmp/smoke-film2.mp4 && "$FFMPEG_PATH" -v error -ss 1.5 -i /tmp/smoke-film2.mp4 -frames:v 1 -vf scale=720:1280 -f rawvideo -pix_fmt gray - ; rm -f /tmp/smoke-film2.mp4' \
  < "$WORK/film2.mp4" > "$WORK/frame.gray" || fail "取不出成片画面"
python3 - "$WORK/frame.gray" <<'PY' || fail "字幕不对(见上一行)"
import sys
W, H = 720, 1280
px = open(sys.argv[1], 'rb').read()
assert len(px) == W * H, f'画面大小不对:{len(px)}'
# 纯白的字描着黑边:只数「白点且左右 12 像素内有黑点」,浅色画面不会被当成字
cols, n, rows = [], 0, set()
for y in range(H // 2, H):
    row = px[y * W:(y + 1) * W]
    for x in range(W):
        if row[x] >= 245 and min(row[max(0, x - 12):x + 13]) < 40:
            n += 1; cols.append(x); rows.add(y)
assert n > 1500, f'成片下半部分没有字幕(白字像素只有 {n})'
left, right = min(cols), W - 1 - max(cols)
print(f'   ✅ 字幕 {n} 个像素,离左边 {left}、右边 {right},高 {max(rows) - min(rows)}')
assert left >= 14 and right >= 14, f'字幕贴到画面边了:左 {left} 右 {right}'
PY
echo "✅ 零 key 演示在这个镜像里出了一部完整成片"
