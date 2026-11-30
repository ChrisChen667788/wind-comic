import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // v13.19:不配 images.remotePatterns —— 图片优化接口 /_next/image 只处理本地图片。
  // 首个公开版本起这里是 { protocol: 'https', hostname: '**' }:任何未登录访客都能让服务端去取并转码
  // 任意 HTTPS 地址的图(GHSA-7qx7-33qx-rqx2 的 SVG 绕过正是经它命中的),而全站只有首页一张
  // 本地图 /hero-cover.jpg 在用 next/image。以后真要优化远程图,按具体域名逐个加,别再写通配。
  // ffmpeg-static / ffprobe-static / fluent-ffmpeg 不被打包(保持其二进制路径正确,
  // 否则打包器重写 __dirname 会让它们指向不存在的路径)。解析入口见 lib/ffmpeg-bin.ts。
  serverExternalPackages: ['ffmpeg-static', 'ffprobe-static', 'fluent-ffmpeg'],
};

export default nextConfig;
