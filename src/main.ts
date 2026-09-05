import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './ui/styles.css';
import { Vector3 } from 'three';
import { Sandbox } from '@/app/Sandbox.ts';
import { Hud } from '@/ui/Hud.ts';

// Importing the content modules is what fills the registries. Nothing else
// references them, so without these lines the world would come up empty.
import '@/content/prefabs/index.ts';
import '@/content/scenarios/index.ts';
import '@/phenomena/index.ts';
import '@/tools/index.ts';

/**
 * Entry point.
 *
 * The physics engine is WebAssembly and has to be fetched and instantiated
 * before anything can exist, so the first thing on screen is an honest loading
 * state rather than a blank canvas — and a real error message if WebGL or the
 * engine is unavailable, because "nothing happened" is the worst failure mode
 * a simulation can have.
 */
async function boot(): Promise<void> {
  const overlay = document.createElement('div');
  overlay.className = 'loading';
  overlay.innerHTML =
    '<span>Iniciando simulación</span><span class="loading__bar"><i></i></span>';
  document.body.appendChild(overlay);

  const canvas = document.querySelector<HTMLCanvasElement>('#viewport');
  const hudRoot = document.querySelector<HTMLElement>('#hud');
  if (!canvas || !hudRoot) throw new Error('Falta el lienzo de la escena.');

  const app = await Sandbox.create(canvas);
  new Hud(app, hudRoot);

  // Pick up where the last session left off; otherwise open the reference
  // scenario so the world is never empty on arrival.
  if (!app.restoreAutosave()) app.loadScenario('street');

  app.start();
  overlay.remove();

  // Autosave is cheap and the alternative is losing an afternoon of building
  // to a refresh.
  setInterval(() => app.save(), 20000);
  addEventListener('beforeunload', () => app.save());

  // A scripting surface. Everything the interface can do is reachable from the
  // console — `sandbox.placePrefab('house', new Vector3(0,0,10))` — which is
  // the fastest way to set up an experiment that no tool covers yet.
  Object.assign(globalThis, { sandbox: app, Vector3 });
}

boot().catch((error: unknown) => {
  const overlay = document.querySelector('.loading');
  const message = error instanceof Error ? error.message : String(error);
  const detail =
    '<p class="error"><strong>No se pudo iniciar el laboratorio.</strong><br>' +
    `${message}<br><br>Comprueba que el navegador tiene WebGL 2 y WebAssembly activados.</p>`;
  if (overlay) overlay.innerHTML = detail;
  else document.body.innerHTML = `<div class="loading">${detail}</div>`;
  console.error(error);
});
