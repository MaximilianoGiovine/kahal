/**
 * Pantallas conectadas al equipo (API de administración de ventanas: Chrome y Edge de escritorio).
 * Con permiso, la proyección se abre sola en el proyector y en pantalla completa. Firefox y Safari no la tienen:
 * ahí la ventana se abre normal y se lleva al proyector a mano.
 */

export interface ScreenDetailed extends Screen {
  availLeft: number;
  availTop: number;
  left: number;
  top: number;
  isPrimary: boolean;
  label?: string;
}

interface ScreenDetails {
  screens: ScreenDetailed[];
  currentScreen: ScreenDetailed;
}

type WindowWithScreens = Window & { getScreenDetails?: () => Promise<ScreenDetails> };

export const supportsScreens = () => typeof window !== 'undefined' && typeof (window as WindowWithScreens).getScreenDetails === 'function';

/** Estado del permiso. `unsupported`: el navegador no permite elegir pantalla. */
export async function screensPermission(): Promise<PermissionState | 'unsupported'> {
  if (!supportsScreens()) return 'unsupported';
  try {
    return (await navigator.permissions.query({ name: 'window-management' as PermissionName })).state;
  } catch {
    return 'prompt';
  }
}

/** Pantallas del equipo. Pide el permiso si todavía no se dio; `null` si se niega o no hay soporte. */
export async function screenDetails(): Promise<ScreenDetails | null> {
  const w = window as WindowWithScreens;
  if (!w.getScreenDetails) return null;
  try {
    return await w.getScreenDetails();
  } catch {
    return null;
  }
}

const sameScreen = (a: ScreenDetailed, b: ScreenDetailed) => a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height;

/** Otra pantalla que la de esta ventana (el proyector), preferentemente la que no es la principal. */
export function otherScreen(details: ScreenDetails) {
  const others = details.screens.filter((s) => !sameScreen(s, details.currentScreen));
  return others.find((s) => !s.isPrimary) ?? others[0] ?? null;
}

/** Atributos de `window.open` para una ventana que ocupa toda esa pantalla. */
export const screenFeatures = (s: ScreenDetailed) => `left=${s.availLeft},top=${s.availTop},width=${s.availWidth},height=${s.availHeight}`;
