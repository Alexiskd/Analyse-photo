import type { View } from '../types';

/**
 * Vue commune des visionneuses (zoom, déplacement), hors de l'état React : un glissement ou un cran de molette ne
 * redessine que les canvas abonnés, sans recalculer toute l'interface. Recto et verso partagent la même vue.
 */
type Listener = () => void;

let current: View = { base: 1, zoom: 1, offset: [0, 0] };
const listeners = new Set<Listener>();

export const viewStore = {
  get: (): View => current,
  set: (v: View) => {
    if (v === current) return;
    current = v;
    for (const l of listeners) l();
  },
  subscribe: (l: Listener) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
