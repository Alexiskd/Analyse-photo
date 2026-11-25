import { useEffect, useMemo, useState } from 'react';
import Viewer from './components/Viewer.tsx';
import ProfileChart from './components/ProfileChart.tsx';
import ScaleTuner from './components/ScaleTuner.tsx';
import { autoHandles, frameFromHandles } from './lib/frame.ts';
import { bladeProfile } from './lib/profile.ts';
import { cutAt, cutsAtPositions, detectCuts, levelOf, nominalHeight, renumber } from './lib/cuts.ts';
import { segment } from './lib/segment.ts';
import { loadPhoto, type Photo } from './lib/photo.ts';
import type { Cut, Mask, Point } from './lib/types.ts';

type ScaleMode = 'longueur' | 'hauteur' | 'mmpx';
type Mode = 'auto' | 'fabricant';

interface Settings {
  scaleMode: ScaleMode;
  scaleValue: string;
  mode: Mode;
  firstMm: string;
  spacingMm: string;
  count: string;
  stepMm: string;
  snap: boolean;
  /** Correcteurs d'échelle par axe (1 = échelle de base), réglés en direct. */
  kx: number;
  ky: number;
}

const DEFAULTS: Settings = { scaleMode: 'longueur', scaleValue: '', mode: 'auto', firstMm: '', spacingMm: '', count: '', stepMm: '', snap: true, kx: 1, ky: 1 };
const KEY = 'profondeur-creux:reglages';
const num = (s: string) => {
  const v = parseFloat(s.replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
};
const pct = (f: number) => `${f >= 1 ? '+' : '−'}${Math.abs((f - 1) * 100).toFixed(1).replace('.', ',')} %`;
const mm = (v: number, d = 2) => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

export default function App() {
  const [settings, setSettings] = useState<Settings>(() => {
    try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return DEFAULTS; }
  });
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* stockage indisponible */ } }, [settings]);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((s) => ({ ...s, [k]: v }));

  const [photo, setPhoto] = useState<Photo | null>(null);
  const [mask, setMask] = useState<Mask | null>(null);
  const [handles, setHandles] = useState<{ B: Point; P: Point } | null>(null);
  const [added, setAdded] = useState<number[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function open(file: File) {
    setBusy(true);
    setError('');
    try {
      const p = await loadPhoto(file, file.name);
      // Laisse l'interface afficher « calcul… » avant le détourage.
      await new Promise((r) => setTimeout(r, 0));
      const m = segment(p.raster);
      setPhoto(p);
      setMask(m);
      setHandles(autoHandles(m));
      setAdded([]);
      setRemoved([]);
    } catch (e) {
      setError(`Photo illisible : ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'));
      if (f) void open(f);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const frame = useMemo(() => (mask && handles ? frameFromHandles(mask, handles.B, handles.P, settings.snap) : null), [mask, handles, settings.snap]);
  const profile = useMemo(() => (mask && frame ? bladeProfile(mask, frame) : null), [mask, frame]);
  const nominal = useMemo(() => (profile ? nominalHeight(profile) : 0), [profile]);

  const mmPerPx = useMemo(() => {
    const v = num(settings.scaleValue);
    if (!v || !frame) return null;
    if (settings.scaleMode === 'longueur') return v / frame.length;
    if (settings.scaleMode === 'hauteur') return nominal > 0 ? v / nominal : null;
    return v;
  }, [settings.scaleMode, settings.scaleValue, frame, nominal]);
  // Échelles par axe : X (positions le long de la lame), Y (hauteurs et profondeurs).
  const mmX = mmPerPx ? mmPerPx * settings.kx : null;
  const mmY = mmPerPx ? mmPerPx * settings.ky : null;
  const [tuning, setTuning] = useState<'x' | 'y' | null>(null);

  const cuts: Cut[] = useMemo(() => {
    if (!profile || !frame || !(nominal > 0)) return [];
    const half = Math.max(3, nominal * 0.15);
    let base: Cut[] = [];
    if (settings.mode === 'fabricant') {
      const first = num(settings.firstMm), sp = num(settings.spacingMm), count = Math.round(num(settings.count) ?? 0);
      if (mmX && first && sp && count > 0) {
        const pos = Array.from({ length: count }, (_, k) => (first + k * sp) / mmX);
        base = cutsAtPositions(profile, frame, nominal, pos, Math.max(1.5, 0.2 / mmX));
      }
    } else {
      base = detectCuts(profile, frame, nominal).filter((c) => !removed.some((x) => Math.abs(x - c.xPx) < half));
    }
    const manual = added.map((x) => cutAt(profile, frame, nominal, x, half, 'manuel')).filter((c): c is Cut => !!c);
    return renumber([...base, ...manual]);
  }, [profile, frame, nominal, settings.mode, settings.firstMm, settings.spacingMm, settings.count, mmX, added, removed]);

  const step = num(settings.stepMm);
  const rows = cuts.map((c) => {
    const depth = mmY ? c.depthPx * mmY : null;
    const lv = depth !== null && step ? levelOf(depth, step) : null;
    return { c, depth, lv };
  });
  const code = rows.every((r) => r.lv) && rows.length ? rows.map((r) => r.lv!.level).join(rows.some((r) => r.lv!.level > 9) ? '-' : '') : '';

  const cutAtX = (x: number) => (profile && frame ? cutAt(profile, frame, nominal, x, Math.max(3, nominal * 0.15), 'manuel')?.xPx ?? x : x);
  function remove(c: Cut) {
    if (c.source !== 'manuel') return setRemoved((r) => [...r, c.xPx]);
    setAdded((a) => {
      const i = a.findIndex((x) => Math.abs(cutAtX(x) - c.xPx) < 0.01);
      return i < 0 ? a : a.filter((_, j) => j !== i);
    });
  }

  function csv(): string {
    const u = mmPerPx ? 'mm' : 'px';
    const k = mmX ?? 1;
    const ky = mmY ?? 1;
    const head = ['coupe', `x_${u}`, `hauteur_restante_${u}`, `profondeur_${u}`, ...(step ? ['niveau', 'ecart_mm'] : []), 'source'];
    const lines = rows.map(({ c, lv }) => [c.index, (c.xPx * k).toFixed(3), (c.bottomPx * ky).toFixed(3), (c.depthPx * ky).toFixed(3), ...(lv ? [lv.level, lv.deviationMm.toFixed(3)] : step ? ['', ''] : []), c.source].join(';'));
    return [head.join(';'), ...lines, '', `hauteur_lame_${u};${(nominal * ky).toFixed(3)}`, ...(mmPerPx ? [`echelle_x_um_px;${(k * 1000).toFixed(2)}`, `echelle_y_um_px;${(ky * 1000).toFixed(2)}`] : []), ...(code ? [`code;${code}`] : [])].join('\n');
  }
  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv()], { type: 'text/csv;charset=utf-8' }));
    a.download = `${(photo?.name ?? 'cle').replace(/\.[^.]+$/, '')}-profondeurs.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const k = mmX ?? 1;
  const ky = mmY ?? 1;
  const unit = mmPerPx ? 'mm' : 'px';

  return (
    <div className="app">
      <header>
        <h1>Profondeur des creux <span>· Analyse Photo clé plate</span></h1>
        <div className="actions">
          <label className="btn primary">
            Ouvrir une photo
            <input type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }} />
          </label>
          <label className="btn">
            Prendre une photo
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void open(f); e.target.value = ''; }} />
          </label>
          {mask && <button className="btn" onClick={() => { setHandles(autoHandles(mask)); setRemoved([]); }}>Axes auto</button>}
        </div>
      </header>

      <main>
        <section className="stage">
          <Viewer
            image={photo?.canvas ?? null}
            handles={handles}
            frame={frame}
            profile={profile}
            nominal={nominal}
            cuts={cuts}
            mmPerPx={mmY}
            onHandles={setHandles}
            onAddCut={(x) => setAdded((a) => [...a, x])}
            onDropFile={(f) => void open(f)}
          />
          {busy && <div className="busy">Détourage et mesure…</div>}
          {error && <div className="error">{error}</div>}
          {profile && frame && (
            <ProfileChart profile={profile} nominal={nominal} cuts={cuts} mmPerPxX={mmX} mmPerPxY={mmY} onAddCut={(x) => setAdded((a) => [...a, x])} />
          )}
          <p className="hint">
            Glissez <b className="g">Butée</b> sur le cran de butée et <b className="o">Pointe</b> sur le bout de la clé, tous deux sur le dos (bas) de la lame.
            Double-clic sur la photo (appui long sur mobile) ou clic sur le profil : ajoute une coupe. Molette : zoom, glisser : déplacer.
          </p>
        </section>

        <aside>
          <fieldset>
            <legend>Échelle</legend>
            <select value={settings.scaleMode} onChange={(e) => set('scaleMode', e.target.value as ScaleMode)}>
              <option value="longueur">Longueur butée → pointe (mm)</option>
              <option value="hauteur">Hauteur de lame de l'ébauche (mm)</option>
              <option value="mmpx">mm par pixel</option>
            </select>
            <input inputMode="decimal" placeholder={settings.scaleMode === 'mmpx' ? 'ex. 0,02' : settings.scaleMode === 'hauteur' ? 'ex. 8,6' : 'ex. 30,5'} value={settings.scaleValue} onChange={(e) => set('scaleValue', e.target.value)} />
            <small>{mmX && mmY ? `X ${mm(mmX * 1000, 1)} µm/px · Y ${mm(mmY * 1000, 1)} µm/px · lame ${mm(nominal * mmY)} mm · butée→pointe ${mm((frame?.length ?? 0) * mmX)} mm` : 'Sans échelle : résultats en pixels. Cote catalogue de l\'ébauche (Silca…).'}</small>
            <div className="seg">
              <button className={tuning === 'x' ? 'on' : ''} disabled={!mmPerPx} onClick={() => setTuning((t) => (t === 'x' ? null : 'x'))}>Échelle X {settings.kx !== 1 && `(${pct(settings.kx)})`}</button>
              <button className={tuning === 'y' ? 'on' : ''} disabled={!mmPerPx} onClick={() => setTuning((t) => (t === 'y' ? null : 'y'))}>Échelle Y {settings.ky !== 1 && `(${pct(settings.ky)})`}</button>
            </div>
            {tuning && mmPerPx && (
              <ScaleTuner
                axis={tuning}
                factor={tuning === 'x' ? settings.kx : settings.ky}
                base={mmPerPx}
                onChange={(f) => set(tuning === 'x' ? 'kx' : 'ky', f)}
              />
            )}
            <label className="check"><input type="checkbox" checked={settings.snap} onChange={(e) => set('snap', e.target.checked)} /> Caler l'axe X sur le dos de la lame</label>
          </fieldset>

          <fieldset>
            <legend>Coupes</legend>
            <div className="seg">
              <button className={settings.mode === 'auto' ? 'on' : ''} onClick={() => set('mode', 'auto')}>Creux détectés</button>
              <button className={settings.mode === 'fabricant' ? 'on' : ''} onClick={() => set('mode', 'fabricant')}>Positions fabricant</button>
            </div>
            {settings.mode === 'fabricant' && (
              <div className="grid3">
                <label>1re coupe (mm)<input inputMode="decimal" value={settings.firstMm} onChange={(e) => set('firstMm', e.target.value)} /></label>
                <label>Espacement (mm)<input inputMode="decimal" value={settings.spacingMm} onChange={(e) => set('spacingMm', e.target.value)} /></label>
                <label>Nombre<input inputMode="numeric" value={settings.count} onChange={(e) => set('count', e.target.value)} /></label>
                {!mmX && <small className="warn">Échelle en mm requise.</small>}
              </div>
            )}
            <label>Pas de profondeur fabricant (mm, optionnel)<input inputMode="decimal" placeholder="ex. 0,3" value={settings.stepMm} onChange={(e) => set('stepMm', e.target.value)} /></label>
            {(added.length > 0 || removed.length > 0) && <button className="link" onClick={() => { setAdded([]); setRemoved([]); }}>Annuler les retouches</button>}
          </fieldset>

          <fieldset>
            <legend>Résultats {cuts.length > 0 && `(${cuts.length})`}</legend>
            {!photo && <p className="muted">Ouvrez, déposez ou collez (Ctrl+V) une photo de la clé taillée : fond uni contrasté, clé à plat, photo prise bien de face. Un PNG détouré (export d'Analyse Photo) est aussi accepté.</p>}
            {photo && mask && <p className="muted">Détourage : {mask.source === 'alpha' ? 'PNG transparent' : 'seuil automatique (Otsu)'} · hauteur de lame {mm(nominal * ky, mmPerPx ? 3 : 0)} {unit}</p>}
            {photo && !cuts.length && !busy && <p className="muted">Aucun creux détecté : vérifiez les poignées Butée / Pointe ou ajoutez les coupes à la main.</p>}
            {cuts.length > 0 && (
              <table>
                <thead>
                  <tr><th>N°</th><th>X</th><th>Hauteur</th><th>Profondeur</th>{step && <th>Niv.</th>}<th /></tr>
                </thead>
                <tbody>
                  {rows.map(({ c, lv }) => (
                    <tr key={`${c.index}-${c.xPx}`} className={lv?.doubtful ? 'doubt' : ''} title={c.source === 'auto' ? 'Creux détecté' : c.source === 'fabricant' ? 'Position fabricant' : 'Ajout manuel'}>
                      <td><span className={`dot ${c.source}`} />{c.index}</td>
                      <td>{mm(c.xPx * k)}</td>
                      <td>{mm(c.bottomPx * ky, mmPerPx ? 3 : 1)}</td>
                      <td><b>{mm(c.depthPx * ky, mmPerPx ? 3 : 1)}</b></td>
                      {step && <td>{lv ? `${lv.level}${lv.doubtful ? ' ?' : ''}` : '—'}</td>}
                      <td>{settings.mode === 'auto' || c.source === 'manuel' ? <button className="x" onClick={() => remove(c)} title="Retirer">×</button> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {cuts.length > 0 && <small className="muted">En {unit}. Hauteur = dos → fond du creux ; profondeur = hauteur de lame − hauteur. Coupes de la butée vers la pointe.</small>}
            {code && <div className="code">Code : <b>{code}</b></div>}
            {cuts.length > 0 && (
              <div className="row">
                <button className="btn" onClick={() => void navigator.clipboard?.writeText(csv())}>Copier</button>
                <button className="btn primary" onClick={download}>Exporter CSV</button>
              </div>
            )}
          </fieldset>
        </aside>
      </main>
    </div>
  );
}
