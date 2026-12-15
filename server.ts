import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function createGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Health route
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Server-side multimodal vision -> structured 3D crochet parametric profile
  app.post('/api/image-to-crochet', async (req, res) => {
    const { imageDataUrl, prompt } = req.body as {
      imageDataUrl?: string | null;
      prompt?: string;
    };

    if (!imageDataUrl && (!prompt || !prompt.trim())) {
      res.status(400).json({ error: '请提供参考图片或形态描述。' });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: '服务端尚未配置 GEMINI_API_KEY，请在 Settings > Secrets 面板检查密钥配置后重试。',
      });
      return;
    }

    try {
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      if (imageDataUrl && typeof imageDataUrl === 'string') {
        const match = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (!match) {
          res.status(400).json({ error: '图片格式无效，请上传 PNG、JPEG 或 WebP 图片。' });
          return;
        }
        parts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2],
          },
        });
      }

      const userInstruction =
        `请作为计算编织与钩针玩偶（Amigurumi）设计师，分析用户提供的图片或描述，将其解构为一个适合「一体成型连续螺旋钩针」的 3D 回转体参数化轮廓。` +
        `\n要求：` +
        `\n1. profile 数组包含 9 到 11 个按 y 从 0.0（底部）单调递增到 1.0（顶部）的控制点。` +
        `\n2. 若为封闭玩偶（openTop=false），首点 y=0, r=0，末点 y=1, r=0；若为杯子/花瓶/笔筒等开口器皿（openTop=true），末点 r 保持开口半径（0.15~0.42）。` +
        `\n3. 半径 r 取值在 0.0 到 0.52 之间（相对于总高度的比例），保证造型饱满可爱、符合真实钩针物理比例。` +
        `\n4. 每个控制点给出贴合实物的十六进制毛线色号 color（如 #D9934C）。` +
        `\n5. constructionTips 给出 3~4 条简明实用的中文钩织与填充/收口建议。` +
        (prompt?.trim() ? `\n\n用户补充描述：${prompt.trim()}` : '');

      parts.push({ text: userInstruction });

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction:
            '你是一位精通 Amigurumi 一体成型钩针结构设计的计算工艺师。所有输出必须严格符合给定 JSON Schema，全部文案使用简洁自然的中文。',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: '作品中文名称，4-10字' },
              summary: { type: Type.STRING, description: '一句简短的一体成型结构说明' },
              difficulty: {
                type: Type.STRING,
                enum: ['新手友好', '进阶一体', '分件组合'],
              },
              heightCm: { type: Type.NUMBER, description: '建议成品高度（厘米，8 到 22 之间）' },
              openTop: { type: Type.BOOLEAN, description: '顶部是否开口（如花瓶、杯套为 true，玩偶为 false）' },
              constructionTips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '3-4 条实用钩织建议',
              },
              profile: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    y: { type: Type.NUMBER, description: '归一化高度 0.0 到 1.0' },
                    r: { type: Type.NUMBER, description: '归一化半径 0.0 到 0.55' },
                    color: { type: Type.STRING, description: '十六进制毛线色号如 #E6D9C3' },
                  },
                  required: ['y', 'r', 'color'],
                },
              },
            },
            required: ['title', 'summary', 'difficulty', 'heightCm', 'openTop', 'constructionTips', 'profile'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: '模型返回为空，请换一张更清晰的图片或补充文字描述后重试。' });
        return;
      }

      const parsed = JSON.parse(rawText);
      // Sanitize & clamp profile points to guarantee geometric safety
      const safeProfile = Array.isArray(parsed.profile)
        ? parsed.profile
            .map((pt: { y: number; r: number; color: string }) => ({
              y: Math.max(0, Math.min(1, Number(pt.y) || 0)),
              r: Math.max(0, Math.min(0.55, Number(pt.r) || 0)),
              color: /^#[0-9a-fA-F]{6}$/.test(String(pt.color)) ? String(pt.color) : '#4D6B9E',
            }))
            .sort((a: { y: number }, b: { y: number }) => a.y - b.y)
        : [];

      if (safeProfile.length < 4) {
        res.status(502).json({ error: '模型未能提取足够的有效截面点，请重试。' });
        return;
      }

      res.json({
        title: String(parsed.title || 'AI 定制钩针造型'),
        summary: String(parsed.summary || '基于参考图提取的参数化一体成型造型。'),
        difficulty: ['新手友好', '进阶一体', '分件组合'].includes(parsed.difficulty)
          ? parsed.difficulty
          : '新手友好',
        heightCm: Math.max(7, Math.min(24, Math.round(Number(parsed.heightCm) || 12))),
        openTop: Boolean(parsed.openTop),
        constructionTips: Array.isArray(parsed.constructionTips) ? parsed.constructionTips.slice(0, 5) : [],
        profile: safeProfile,
        accents: [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI 解析服务出现异常';
      res.status(500).json({ error: `视觉解析失败：${msg}` });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`HookFlow server listening on http://localhost:${PORT}`);
  });
}

startServer();
