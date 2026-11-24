import { Controller, Get } from '@nestjs/common';

/**
 * Configuration publique du navigateur, lue dans les variables d'environnement du serveur (Render) : pas besoin de
 * recompiler le frontend pour la changer. Ces valeurs sont publiques par nature (elles sont envoyées à Google
 * depuis le navigateur) ; aucun secret n'est renvoyé ici.
 */
@Controller('api/config')
export class ConfigController {
  /** Google Drive : ID client OAuth (GOOGLE_CLIENT_ID), clé API Picker (GOOGLE_API_KEY), numéro de projet (GOOGLE_APP_ID). */
  @Get('google')
  google(): { enabled: boolean; clientId: string | null; apiKey: string | null; appId: string | null } {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
    const apiKey = process.env.GOOGLE_API_KEY?.trim() || null;
    const appId = process.env.GOOGLE_APP_ID?.trim() || null;
    return { enabled: !!(clientId && apiKey), clientId, apiKey, appId };
  }
}
