import { requireLiveEngine } from '@/lib/engine-access';
import OpenAI from 'openai';
import { API_CONFIG } from '@/lib/config';
import { DEFAULT_GPT_IMAGE_MODEL } from '@/lib/image-providers/openai-gpt-image';

export class OpenAIImageService {
  private openai: OpenAI;

  constructor() {
    this.openai = new OpenAI({
      apiKey: API_CONFIG.openai.apiKey,
      baseURL: API_CONFIG.openai.baseURL,
    });
  }

  // 生成图片
  async generateImage(prompt: string, options?: {
    size?: '1024x1024' | '1536x1024' | '1024x1536';
    quality?: 'low' | 'medium' | 'high';
    n?: number;
  }): Promise<string> {
    requireLiveEngine();
    try {
      const response = await this.openai.images.generate({
        // 与 provider 注册表里的 GPT Image 用同一个默认型号(原来这里另写了一份 gpt-image-1,已停服)
        model: process.env.OPENAI_IMAGE_MODEL || DEFAULT_GPT_IMAGE_MODEL,
        prompt,
        size: options?.size || '1024x1024',
        quality: options?.quality || 'medium',
        n: options?.n || 1,
      });

      const imageData = response.data?.[0];
      if (!imageData) throw new Error('No image data in response');

      // Image API 返回 b64_json
      if (imageData.b64_json) {
        return `data:image/png;base64,${imageData.b64_json}`;
      }

      // 或者返回 url
      if (imageData.url) {
        return imageData.url;
      }

      throw new Error('No image data in response');
    } catch (error: any) {
      // 这里原先会再用 dall-e-3 试一次 —— 它已于 2026-05-12 被 OpenAI 停服,那次重试只会多失败一回,删掉了。
      console.error('OpenAI image generation error:', error?.message || error);
      throw error;
    }
  }

  // 批量生成
  async generateImages(prompts: string[], options?: {
    size?: '1024x1024' | '1536x1024' | '1024x1536';
  }): Promise<string[]> {
    requireLiveEngine();
    const results: string[] = [];
    for (const prompt of prompts) {
      const url = await this.generateImage(prompt, options);
      results.push(url);
    }
    return results;
  }
}
