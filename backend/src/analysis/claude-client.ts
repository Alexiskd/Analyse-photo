import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';

export const claudeKey = () => process.env.CLAUDE_API_KEY ?? process.env.ANTHROPIC_API_KEY;
export const hasClaudeKey = () => !!claudeKey();

/** Appel de l'API Messages de Claude (clé lue côté serveur, jamais exposée au navigateur). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function claudeMessages(payload: unknown, timeoutMs = 120_000): Promise<any> {
  const apiKey = claudeKey();
  if (!apiKey) throw new ServiceUnavailableException('Clé API Claude absente : définissez CLAUDE_API_KEY sur le serveur.');
  let res: Response;
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(payload),
    });
  } catch (e) {
    throw new BadGatewayException(`API Claude injoignable : ${(e as Error).message}`);
  }
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  if (!res.ok) throw new BadGatewayException(`API Claude (${res.status}) : ${body?.error?.message ?? 'erreur inconnue'}`);
  return body;
}
