/**
 * Données de comparaison du marquage gravé (marque + référence) — petit JSON servi tel quel par
 * GET /api/marquage/donnees. Rassemblé à partir de sources publiques (nov. 2026) :
 * - marques de clés brevetées et de cylindres vendues en France (catalogue JMA France « Clés brevetées »,
 *   catalogue Planet-Clefs 2025, revendeurs) ;
 * - fabricants d'ébauches et équivalences publiées par les revendeurs (easykeys.com, keyfirst.eu, aldridgeauto.co.uk,
 *   annuaire Ilco) ;
 * - catalogue d'ébauches de clés plates déjà importé dans cleservia (ebauches-catalogue.ts).
 * Les équivalences ne listent que celles publiées par ces sources ; la lecture OCR est comparée à ces noms, puis
 * ajustée (confusions O/0, I/1/L, S/5, B/8, Z/2, G/6) et le résultat est enregistré dans cleservia.
 */
import { CATALOGUE_EBAUCHES } from '../references/ebauches-catalogue';

export interface Marque {
  nom: string;
  /** Autres écritures possibles sur la clé (sans espaces ni accents). */
  alias?: string[];
  /** serrure = marque de serrure / cylindre ; ebauche = fabricant d'ébauches (copie). */
  type: 'serrure' | 'ebauche';
  pays?: string;
}

export interface Equivalence {
  /** Marque de la serrure d'origine (si connue). */
  serrure?: string;
  /** Référence de l'ébauche chez chaque fabricant. */
  refs: Partial<Record<'SILCA' | 'JMA' | 'ERREBI' | 'KEYLINE' | 'ILCO' | 'ORION' | 'DOMINION' | 'CURTIS' | 'COLE' | 'TAYLOR', string[]>>;
}

export const MARQUES: Marque[] = [
  // Fabricants d'ébauches (copies) : leur nom et leur référence sont gravés sur la tête.
  { nom: 'SILCA', type: 'ebauche', pays: 'IT' },
  { nom: 'JMA', type: 'ebauche', pays: 'ES' },
  { nom: 'ERREBI', type: 'ebauche', pays: 'IT' },
  { nom: 'KEYLINE', alias: ['KEYLIN', 'KL'], type: 'ebauche', pays: 'IT' },
  { nom: 'ILCO', type: 'ebauche', pays: 'US' },
  { nom: 'ORION', type: 'ebauche', pays: 'US' },
  { nom: 'DOMINION', type: 'ebauche', pays: 'CA' },
  { nom: 'CURTIS', type: 'ebauche', pays: 'US' },
  { nom: 'COLE', type: 'ebauche', pays: 'US' },
  { nom: 'TAYLOR', type: 'ebauche', pays: 'US' },
  { nom: 'ESP', type: 'ebauche', pays: 'US' },
  { nom: 'JET', type: 'ebauche', pays: 'US' },
  { nom: 'CEA', type: 'ebauche', pays: 'IT' },
  { nom: 'BORKEY', type: 'ebauche', pays: 'DE' },
  { nom: 'LOTUS', type: 'ebauche' },
  { nom: 'STAR', type: 'ebauche' },
  { nom: 'HD', type: 'ebauche' },
  // Marques de serrures / cylindres (clés d'origine), dont les marques de clés brevetées vendues en France.
  { nom: 'ABUS', type: 'serrure', pays: 'DE' },
  { nom: 'ANKER', alias: ['ANKERFRANCE'], type: 'serrure', pays: 'FR' },
  { nom: 'BKS', type: 'serrure', pays: 'DE' },
  { nom: 'BRICARD', type: 'serrure', pays: 'FR' },
  { nom: 'CARMINE', type: 'serrure', pays: 'FR' },
  { nom: 'CAVERS', type: 'serrure', pays: 'FR' },
  { nom: 'CAVITH', type: 'serrure', pays: 'FR' },
  { nom: 'CITY', type: 'serrure' },
  { nom: 'DECAYEUX', type: 'serrure', pays: 'FR' },
  { nom: 'DENY', type: 'serrure', pays: 'FR' },
  { nom: 'DOM', type: 'serrure', pays: 'DE' },
  { nom: 'EFFEFF', alias: ['EFF'], type: 'serrure', pays: 'DE' },
  { nom: 'FICHET', alias: ['POINTFORT'], type: 'serrure', pays: 'FR' },
  { nom: 'FONTAINE', type: 'serrure', pays: 'FR' },
  { nom: 'THIRARD', alias: ['FTH'], type: 'serrure', pays: 'FR' },
  { nom: 'GEGE', type: 'serrure', pays: 'DE' },
  { nom: 'HERACLES', type: 'serrure', pays: 'FR' },
  { nom: 'ISEO', type: 'serrure', pays: 'IT' },
  { nom: 'JPM', type: 'serrure', pays: 'FR' },
  { nom: 'KABA', type: 'serrure', pays: 'CH' },
  { nom: 'KESO', type: 'serrure', pays: 'CH' },
  { nom: 'LAPERCHE', type: 'serrure', pays: 'FR' },
  { nom: 'MEDECO', type: 'serrure', pays: 'US' },
  { nom: 'METALUX', type: 'serrure', pays: 'FR' },
  { nom: 'MOTTURA', type: 'serrure', pays: 'IT' },
  { nom: 'MULTLOCK', alias: ['MULTILOCK', 'MULTLOK', 'MTL'], type: 'serrure', pays: 'IL' },
  { nom: 'PICARD', alias: ['PICARDIESERRURES'], type: 'serrure', pays: 'FR' },
  { nom: 'POLLUX', alias: ['CENTRAL'], type: 'serrure', pays: 'FR' },
  { nom: 'TESA', alias: ['STS'], type: 'serrure', pays: 'ES' },
  { nom: 'WINKHAUS', alias: ['TOKWINKHAUS'], type: 'serrure', pays: 'DE' },
  { nom: 'VACHETTE', type: 'serrure', pays: 'FR' },
  { nom: 'RONIS', type: 'serrure', pays: 'FR' },
  { nom: 'YALE', type: 'serrure', pays: 'US' },
  { nom: 'CISA', type: 'serrure', pays: 'IT' },
  { nom: 'EVVA', type: 'serrure', pays: 'AT' },
  { nom: 'ASSAABLOY', alias: ['ASSA'], type: 'serrure', pays: 'SE' },
  { nom: 'MASTERLOCK', alias: ['MASTER'], type: 'serrure', pays: 'US' },
  { nom: 'BURGWACHTER', alias: ['BURG'], type: 'serrure', pays: 'DE' },
  { nom: 'HAFELE', type: 'serrure', pays: 'DE' },
  { nom: 'LOWEFLETCHER', alias: ['LF'], type: 'serrure', pays: 'UK' },
  { nom: 'EUROLOCKS', type: 'serrure' },
  { nom: 'OJMAR', type: 'serrure', pays: 'ES' },
  { nom: 'EMKA', type: 'serrure', pays: 'DE' },
  { nom: 'SCHLAGE', type: 'serrure', pays: 'US' },
  { nom: 'SARGENT', type: 'serrure', pays: 'US' },
  { nom: 'ZEISSIKON', alias: ['IKON', 'ZEISS'], type: 'serrure', pays: 'DE' },
  { nom: 'HURET', type: 'serrure', pays: 'FR' },
  { nom: 'STREMLER', type: 'serrure', pays: 'FR' },
  { nom: 'UNION', type: 'serrure', pays: 'UK' },
  { nom: 'CHUBB', type: 'serrure', pays: 'UK' },
  { nom: 'LINCE', type: 'serrure', pays: 'ES' },
  { nom: 'AZBE', type: 'serrure', pays: 'ES' },
  { nom: 'EZCURRA', type: 'serrure', pays: 'ES' },
  { nom: 'UCEM', type: 'serrure', pays: 'ES' },
  { nom: 'MCM', type: 'serrure', pays: 'ES' },
  { nom: 'AGB', type: 'serrure', pays: 'IT' },
  { nom: 'VIRO', type: 'serrure', pays: 'IT' },
  { nom: 'PREFER', type: 'serrure', pays: 'IT' },
];

/** Équivalences d'ébauches publiées (easykeys.com, keyfirst.eu, aldridgeauto.co.uk). */
export const EQUIVALENCES: Equivalence[] = [
  { serrure: 'ABUS', refs: { SILCA: ['AB1'], ILCO: ['9CS'], ERREBI: ['AU5DL'], ORION: ['CSA5D'] } },
  { serrure: 'ABUS', refs: { SILCA: ['AB40'], KEYLINE: ['ABU40'], JMA: ['ABU-16'] } },
  { serrure: 'HAFELE', refs: { SILCA: ['HF75R'], JMA: ['HAF-2D'], ILCO: ['1670'], ORION: ['HAF2L'] } },
  { serrure: 'LOWEFLETCHER', refs: { SILCA: ['LS13'], JMA: ['LAS-FH'], ILCO: ['L6S'], DOMINION: ['L6S'], ORION: ['LAS1'], CURTIS: ['LAS-9'] } },
  { serrure: 'LOWEFLETCHER', refs: { SILCA: ['LS11'], JMA: ['LAS-KT'], ILCO: ['L4RM'] } },
  { serrure: 'LOWEFLETCHER', refs: { SILCA: ['LF4'], JMA: ['LF-15'], ILCO: ['LF5'], DOMINION: ['LF5'], ORION: ['LF11Q'], TAYLOR: ['L192'] } },
  { serrure: 'RONIS', refs: { SILCA: ['RO20R'], JMA: ['RO-8I'], KEYLINE: ['RI2S'], ILCO: ['R7DC'], DOMINION: ['R7DC'], ORION: ['RN11L'], CURTIS: ['RI-8S'], COLE: ['FO347'], TAYLOR: ['E73S'] } },
  { serrure: 'RONIS', refs: { SILCA: ['RO4'], JMA: ['RO-7D'], ILCO: ['V61S'], DOMINION: ['V61S'], ORION: ['RN13'], CURTIS: ['RI-6'], COLE: ['FO57'], TAYLOR: ['63P'] } },
  { serrure: 'EUROLOCKS', refs: { SILCA: ['EU18R'], JMA: ['EU-13D'] } },
  { serrure: 'YALE', refs: { SILCA: ['YA4', 'ILC11'], JMA: ['YA-11D'], ORION: ['L1054B'], TAYLOR: ['L54B'] } },
  { serrure: 'YALE', refs: { SILCA: ['YA68'], JMA: ['YA-56D'], ILCO: ['O1122C'], DOMINION: ['U122C'], CURTIS: ['Y-105'], COLE: ['Y105'], TAYLOR: ['O7C'] } },
  { serrure: 'YALE', refs: { SILCA: ['BA5'], JMA: ['YA-45D'], ILCO: ['O1122A'], DOMINION: ['U122A'], CURTIS: ['Y-12'], COLE: ['Y12'], ORION: ['BS15'], TAYLOR: ['O7NX'] } },
  { serrure: 'MASTERLOCK', refs: { SILCA: ['MS4R'], JMA: ['MAS-11D'], ILCO: ['1092VM'], DOMINION: ['92VM'], CURTIS: ['M-4'], COLE: ['M3'] } },
  { refs: { SILCA: ['FRT1'], JMA: ['FR-11D'], ILCO: ['L1054G'], DOMINION: ['L54G'], ORION: ['L1054G'], CURTIS: ['FR-2'], TAYLOR: ['L54G'] } },
  { refs: { SILCA: ['KNA2'], JMA: ['KNA-1D'], ERREBI: ['KNA2'] } },
  { refs: { SILCA: ['ED4'], JMA: ['HEL-1'] } },
  { refs: { SILCA: ['CY12'], JMA: ['BS-7D'], ERREBI: ['CY65'], ILCO: ['CU8'], ORION: ['CY22'] } },
  { refs: { SILCA: ['CY13R'], JMA: ['BS-8D'], ILCO: ['CU9'], DOMINION: ['CU9'], ORION: ['CY23L'] } },
  { refs: { SILCA: ['CL14R'], JMA: ['BS-9'], ILCO: ['1040U'], DOMINION: ['CU11'] } },
  { serrure: 'OJMAR', refs: { SILCA: ['OJ7R'], JMA: ['OJ-16'] } },
  { serrure: 'EMKA', refs: { SILCA: ['EMK1'], JMA: ['EMK-1'] } },
  { refs: { SILCA: ['MLM1'], JMA: ['MLM-5'] } },
  { refs: { SILCA: ['KI5R'], KEYLINE: ['KM5'], ILCO: ['KM7'], DOMINION: ['KM7'], ERREBI: ['RN6'], JMA: ['LAS-SX'] } },
  { serrure: 'BURGWACHTER', refs: { SILCA: ['BUR24R'], ERREBI: ['BG23R'], ORION: ['BRG31L'], KEYLINE: ['BU5S'] } },
  { serrure: 'SCHLAGE', refs: { JMA: ['SLG-14'], CURTIS: ['SC-19'], ILCO: ['1145L'] } },
  { serrure: 'SARGENT', refs: { JMA: ['SAR-5D'], ILCO: ['1010U'] } },
];

/** Données complètes (le petit JSON) : marques, équivalences et références d'ébauches plates connues. */
export const MARQUAGE_DONNEES = {
  version: '2026-11-27',
  sources: [
    'JMA France — catalogue « Clés brevetées » (tranchand.com)',
    'Planet-Clefs — catalogue 2025 (clés sur numéro)',
    'easykeys.com — fiches ébauches JMA / Silca / Ilco',
    'keyfirst.eu — équivalences Keyline / Silca / JMA',
    'aldridgeauto.co.uk — équivalences Silca KI5R',
    'cleservia — catalogue d’ébauches de clés plates (85 références)',
  ],
  marques: MARQUES,
  equivalences: EQUIVALENCES,
  ebauchesPlates: CATALOGUE_EBAUCHES,
};
