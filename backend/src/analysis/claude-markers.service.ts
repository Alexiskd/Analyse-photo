import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import sharp from 'sharp';
import { ImageStoreService } from './image-store.service';
import { AiMarkersResult } from './analysis.types';
import { AI_MAX_EDGE, PROMPT, TOOL, parseMarkers } from './claude-markers.logic';

@Injectable()
export class ClaudeMarkersService {
  constructor(private readonly store: ImageStoreService) {}

  async detect(id: string): Promise<AiMarkersResult> {
    const apiKey = process.env.CLAUDE_API_KEY ?? process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new ServiceUnavailableException('Clé API Claude absente : définissez CLAUDE_API_KEY sur le serveur.');
    const image = this.store.get(id);
    const scale = Math.min(1, AI_MAX_EDGE / Math.max(image.width, image.height));
    const w = Math.round(image.width * scale);
    const h = Math.round(image.height * scale);
    // Redimensionnement fait ici : les coordonnées renvoyées correspondent exactement à cette image.
    const jpeg = await sharp(Buffer.from(image.rgb.buffer, image.rgb.byteOffset, image.rgb.length), {
      raw: { width: image.width, height: image.height, channels: 3 },
    })
      .resize(w, h, { fit: 'fill' })
      .jpeg({ quality: 90 })
      .toBuffer();

    let res: Response;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({
          model: process.env.CLAUDE_MODEL ?? 'claude-opus-5-5',
          max_tokens: 2048,
          tools: [TOOL],
          tool_choice: { type: 'tool', name: TOOL.name },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } },
                { type: 'text', text: PROMPT(w, h) },
              ],
            },
          ],
        }),
      });
    } catch (e) {
      throw new BadGatewayException(`API Claude injoignable : ${(e as Error).message}`);
    }
    const body = (await res.json().catch(() => null)) as {
      content?: Array<{ type: string; name?: string; input?: unknown }>;
      error?: { message?: string };
    } | null;
    if (!res.ok) throw new BadGatewayException(`API Claude (${res.status}) : ${body?.error?.message ?? 'erreur inconnue'}`);
    const call = body?.content?.find((c) => c.type === 'tool_use' && c.name === TOOL.name);
    if (!call) throw new BadGatewayException('Réponse de Claude sans repères.');
    return parseMarkers(call.input, scale, image.width, image.height);
  }
}
