import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import sharp from 'sharp';
import { ImageStoreService } from './image-store.service';
import { AiFrame, AiMarkersResult, Point } from './analysis.types';
import { claudeMessages, hasClaudeKey } from './claude-client';
import { AI_MAX_EDGE, PROMPT, TOOL, buildPointCloud, parseHoles, parseMarkers } from './claude-markers.logic';
import { keyFrame, snapMarker } from './segmentation';
import { Mat3, applyH, invertH } from './pose';

@Injectable()
export class ClaudeMarkersService {
  constructor(private readonly store: ImageStoreService) {}

  async detect(id: string, opts: { frame?: AiFrame | null; mmPerPx?: number | null; homography?: Mat3 | null } = {}): Promise<AiMarkersResult> {
    if (!hasClaudeKey()) throw new ServiceUnavailableException('Clé API Claude absente : définissez CLAUDE_API_KEY sur le serveur.');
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

    const body = (await claudeMessages({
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
    })) as { content?: Array<{ type: string; name?: string; input?: unknown }> };
    const call = body?.content?.find((c) => c.type === 'tool_use' && c.name === TOOL.name);
    if (!call) throw new BadGatewayException('Réponse de Claude sans repères.');
    const base = parseMarkers(call.input, scale, image.width, image.height);
    const holes = parseHoles(call.input, scale, image.width, image.height);

    // Fond de chaque cuvette recalé sur le contour réel de la clé (extrémité la plus proche du point IA).
    const seg = this.store.segmentation(id);
    const gray = this.store.gray(id);
    const tol = Math.min(image.width, image.height) * 0.03;
    const cuts = base.annotations.map(([bottom]): Point => {
      const snap = snapMarker(seg, gray, bottom);
      if (!snap) return bottom;
      const best = snap.segment.reduce((a, b) => (Math.hypot(b[0] - bottom[0], b[1] - bottom[1]) < Math.hypot(a[0] - bottom[0], a[1] - bottom[1]) ? b : a));
      return Math.hypot(best[0] - bottom[0], best[1] - bottom[1]) <= tol ? best : bottom;
    });

    // Cadre de l'échelle : celui des axes X,Y affichés, sinon repère de la clé détourée.
    const kf = keyFrame(seg);
    const frame: AiFrame | null = opts.frame ?? (kf ? { origin: kf.origin, u: kf.u, n: kf.n } : null);
    if (!frame) return { ...base, points: [], frame: null, mmPerPx: opts.mmPerPx ?? null };
    // Perspective connue : les mm viennent de l'homographie inverse (photo → plan de la clé).
    const inv = opts.homography ? invertH(opts.homography) : null;
    const cloud = buildPointCloud(cuts, holes, frame, opts.mmPerPx ?? null, inv ? (p) => applyH(inv, p) : undefined);
    return { annotations: cloud.annotations, points: cloud.points, frame, mmPerPx: opts.mmPerPx ?? null, note: base.note };
  }
}
