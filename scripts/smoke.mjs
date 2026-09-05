/**
 * Runtime smoke test.
 *
 * Type checking proves the code is internally consistent; it proves nothing
 * about whether a wall stands up, a blast throws debris, or the renderer draws
 * anything at all. This drives the real application in a real browser and
 * asserts on the simulation's own state.
 *
 *   node scripts/smoke.mjs
 */
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { port: 4319, strictPort: true } });

// This environment ships its own Chromium; Playwright's pinned build is absent.
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
  args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') {
    errors.push(message.text());
  }
});
page.on('pageerror', (error) => errors.push(`${error.message}\n${error.stack ?? ''}`));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
};

/** Runs an expression in the page, returning `{ok,…}` or the thrown message. */
const attempt = (fn, arg) =>
  page.evaluate(
    async ([source, value]) => {
      try {
        const result = await new Function('app', 'arg', `return (${source})(app, arg)`)(
          globalThis.sandbox,
          value,
        );
        return { ok: true, ...result };
      } catch (error) {
        return { ok: false, message: String(error && error.message ? error.message : error) };
      }
    },
    [fn.toString(), arg ?? null],
  );

const wait = (ms) => page.evaluate((d) => new Promise((r) => setTimeout(r, d)), ms);

/**
 * Advances simulated time by a fixed number of steps.
 *
 * Waiting on the wall clock measures the machine, not the simulation: this
 * runner draws through software rasterisation and gets through roughly a tenth
 * of real time, so every physical assertion written as "wait four seconds"
 * silently becomes "wait four tenths of a second" and fails for reasons that
 * have nothing to do with the code under test. Stepping explicitly measures
 * what we actually mean.
 */
const advance = (seconds) =>
  page.evaluate((s) => {
    const app = globalThis.sandbox;
    const steps = Math.round(s / app.sim.clock.fixedDelta);
    for (let i = 0; i < steps; i++) app.sim.stepOnce();
  }, seconds);

/** One rendered frame, so the meshes catch up with the physics state. */
const frame = () =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

await page.goto('http://localhost:4319/', { waitUntil: 'load' });
await page.waitForFunction(() => globalThis.sandbox !== undefined, { timeout: 90000 });
await wait(2000);

// ---- 1. The world comes up -------------------------------------------------

const boot = await attempt((app) => ({
  entities: app.sim.entities.size,
  bonds: app.structure.count,
  tools: document.querySelectorAll('.tool[data-tool]').length,
  vehicles: app.vehicles.vehicles.size,
  drawCalls: app.viewport.renderer.info.render.calls,
}));
check('the reference scenario builds', boot.entities > 150, `${boot.entities} cuerpos`);
check('structures are welded', boot.bonds > 100, `${boot.bonds} uniones`);
check('the tool rail is populated', boot.tools >= 9, `${boot.tools} herramientas`);
check('the car registers as a vehicle', boot.vehicles === 1, `${boot.vehicles}`);
check('the renderer draws the scene', boot.drawCalls > 50, `${boot.drawCalls} draw calls`);

await page.screenshot({ path: 'scripts/out-01-scene.png' });

// ---- 2. Structures are stable at rest --------------------------------------
// If a freshly built scene moves on its own, every later measurement is noise.

const settle = await attempt(async (app) => {
  const sample = () =>
    [...app.sim.entities.values()]
      .filter((e) => !e.isStatic)
      .map((e) => e.body.translation());
  const before = sample();
  const centre = before.reduce((a, p) => a + p.y, 0) / before.length;
  const steps = Math.round(4 / app.sim.clock.fixedDelta);
  for (let i = 0; i < steps; i++) app.sim.stepOnce();
  const after = sample();
  let maxTravel = 0;
  for (let i = 0; i < Math.min(before.length, after.length); i++) {
    maxTravel = Math.max(
      maxTravel,
      Math.hypot(after[i].x - before[i].x, after[i].y - before[i].y, after[i].z - before[i].z),
    );
  }
  return {
    count: before.length,
    drift: Math.abs(after.reduce((a, p) => a + p.y, 0) / after.length - centre),
    maxTravel,
    stepCost: app.sim.stepCost,
    fps: app.fps,
  };
});
check('the scene does not drift at rest', settle.drift < 0.12, `${settle.drift.toFixed(3)} m de media`);
check('no single body runs away', settle.maxTravel < 2.5, `${settle.maxTravel.toFixed(2)} m máx.`);
check('the physics step is affordable', settle.stepCost < 22, `${settle.stepCost.toFixed(1)} ms/paso`);

// ---- 3. Destruction --------------------------------------------------------

const blast = await attempt(async (app) => {
  const target = app.viewport.controls.target.clone();
  target.set(0, 1.6, -6);
  const before = app.sim.entities.size;
  app.triggerPhenomenon('explosion', target, target.clone().setY(1), target.clone().setY(0));
  const steps = Math.round(3 / app.sim.clock.fixedDelta);
  for (let i = 0; i < steps; i++) app.sim.stepOnce();
  const bodies = [...app.sim.entities.values()];
  return {
    before,
    debris: bodies.filter((e) => e.debris).length,
    fastest: Math.max(
      ...bodies.map((e) => {
        const v = e.body.linvel();
        return Math.hypot(v.x, v.y, v.z);
      }),
    ),
  };
});
check('an explosion fractures bodies', blast.debris > 20, `${blast.debris} fragmentos`);
check('an explosion throws bodies', blast.fastest > 3, `${blast.fastest.toFixed(1)} m/s máx.`);

await page.screenshot({ path: 'scripts/out-02-blast.png' });

// Line of sight: a body behind a wall must take less of the blast than the
// same body in the open. This is the claim that makes it a simulation.
const shielding = await attempt(async (app) => {
  const run = async (withWall) => {
    app.resetWorld();
    app.state.materialId = 'steel';
    app.state.placementScale = 1;
    app.state.placementYaw = 0;
    if (withWall) {
      app.state.materialId = 'concrete';
      app.placePrefab('wall', new globalThis.Vector3(0, 0, 0));
      app.state.materialId = 'steel';
    }
    const probe = app.sim.spawn({
      shape: { kind: 'box', hx: 0.4, hy: 0.4, hz: 0.4 },
      material: 'steel',
      position: new globalThis.Vector3(0, 0.4, 3),
      name: 'sonda',
    });
    // Scene queries — and so the blast's line-of-sight check — are only
    // rebuilt inside a step, so the world has to run before it can be asked
    // what is in the way.
    for (let i = 0; i < 30; i++) app.sim.stepOnce();
    const b0 = probe.body.linvel();
    const origin = new globalThis.Vector3(0, 1, -3);
    app.triggerPhenomenon('explosion', origin, origin.clone(), origin.clone());
    for (let i = 0; i < 4; i++) app.sim.stepOnce();
    const v = probe.body.linvel();
    return Math.hypot(v.x - b0.x, v.y - b0.y, v.z - b0.z);
  };
  const open = await run(false);
  const behindWall = await run(true);
  return { open, behindWall };
});
check(
  'a wall shields what is behind it',
  shielding.ok && shielding.behindWall < shielding.open * 0.75,
  shielding.ok
    ? `${shielding.open.toFixed(2)} m/s al aire vs ${shielding.behindWall.toFixed(2)} m/s tras el muro`
    : shielding.message,
);

// ---- 4. Debris budget ------------------------------------------------------

const budget = await attempt(async (app) => {
  app.loadScenario('demolition');
  app.sim.settings.debrisBudget = 80;
  for (let i = 0; i < 30; i++) app.sim.stepOnce();
  const target = app.viewport.controls.target.clone().set(0, 3, 0);
  app.state.params['explosion.power'] = 16000;
  app.state.params['explosion.radius'] = 40;
  app.triggerPhenomenon('explosion', target, target.clone(), target.clone());
  const steps = Math.round(4 / app.sim.clock.fixedDelta);
  for (let i = 0; i < steps; i++) app.sim.stepOnce();
  return { debris: app.sim.debrisCount };
});
check('the debris budget holds', budget.debris <= 80, `${budget.debris} fragmentos vivos`);

// ---- 5. Tools --------------------------------------------------------------

const tooling = await attempt(async (app) => {
  app.sim.settings.debrisBudget = 900;
  app.resetWorld();
  app.setTool('place');
  app.state.prefabId = 'tower';
  app.state.materialId = 'wood';
  app.state.placementScale = 1;
  const before = app.sim.entities.size;
  app.placePrefab('tower', new globalThis.Vector3(0, 0, 0));
  for (let i = 0; i < 30; i++) app.sim.stepOnce();
  return { before, after: app.sim.entities.size, tool: app.state.toolId };
});
check(
  'placing a prefab adds bodies',
  tooling.after - tooling.before > 8,
  `+${tooling.after - tooling.before}`,
);

// ---- 5b. The tools, driven by real pointer events ---------------------------
// Everything above went through the application's own methods. This is the
// only part that exercises what a person actually does: press a button on the
// canvas and see the world change.

{
  const before = await page.evaluate(() => {
    const app = globalThis.sandbox;
    app.resetWorld();
    app.setTool('build');
    app.state.shapeId = 'cube';
    app.state.materialId = 'concrete';
    app.state.placementScale = 1;
    app.viewport.controls.target.set(0, 0, 0);
    app.viewport.camera.position.set(0, 9, 14);
    return app.sim.entities.size;
  });
  await wait(400);

  const canvas = await page.locator('#viewport').boundingBox();
  const centre = { x: canvas.x + canvas.width * 0.4, y: canvas.y + canvas.height * 0.62 };
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.up();
  await wait(500);

  const placed = await page.evaluate(() => ({
    count: globalThis.sandbox.sim.entities.size,
    selected: globalThis.sandbox.state.selected,
  }));
  check('the build tool places a body where you click', placed.count === before + 1, `${before} → ${placed.count}`);
  check('placing selects what it made', placed.selected !== null);

  // Grabbing must move the body toward the cursor, through a spring rather
  // than by teleporting it.
  const dragged = await page.evaluate(() => {
    const app = globalThis.sandbox;
    app.setTool('grab');
    const id = app.state.selected;
    const t = app.sim.get(id).body.translation();
    return { id, x: t.x, y: t.y, z: t.z };
  });
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(centre.x + i * 14, centre.y - i * 6);
    await wait(40);
  }
  await page.mouse.up();
  await wait(300);

  const after = await page.evaluate((id) => {
    const t = globalThis.sandbox.sim.get(id).body.translation();
    return { x: t.x, y: t.y, z: t.z };
  }, dragged.id);
  const moved = Math.hypot(after.x - dragged.x, after.y - dragged.y, after.z - dragged.z);
  check('the grab tool drags a body', moved > 0.5, `${moved.toFixed(2)} m`);

  // Deleting through the tool, not through the API. The world is paused
  // first: aiming a click at a body that is still rolling, from screen
  // coordinates computed a frame earlier, is a race rather than a test — and
  // pausing exercises a real property, that the tools work on a frozen world.
  await page.evaluate(() => {
    const app = globalThis.sandbox;
    for (let i = 0; i < 180; i++) app.sim.stepOnce();
    app.sim.settings.paused = true;
    app.setTool('delete');
  });
  await frame();

  const target = await page.evaluate((id) => {
    const app = globalThis.sandbox;
    const mesh = app.view.meshOf(id);
    const v = mesh.position.clone().project(app.viewport.camera);
    const rect = app.canvas.getBoundingClientRect();
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
    };
  }, dragged.id);

  await page.mouse.move(target.x, target.y);
  const aim = await page.evaluate(() => globalThis.sandbox.state.hovered);
  await page.mouse.down();
  await page.mouse.up();
  // Removal is queued and applied on the next update, not inside the event.
  await frame();

  const gone = await page.evaluate((id) => {
    const app = globalThis.sandbox;
    app.sim.settings.paused = false;
    return !app.sim.entities.has(id);
  }, dragged.id);
  check(
    'the delete tool removes a body',
    gone,
    gone ? '' : `el cursor señalaba ${aim}, no ${dragged.id}`,
  );
}

// ---- 6. Save / load round trip ---------------------------------------------

const roundTrip = await attempt(async (app) => {
  app.loadScenario('lab');
  for (let i = 0; i < 48; i++) app.sim.stepOnce();
  app.sim.settings.paused = true;
  const entities = app.sim.entities.size;
  const bonds = app.structure.count;
  const file = app.save();
  app.load(file);
  const out = { entities, bonds, reloaded: app.sim.entities.size, reloadedBonds: app.structure.count };
  app.sim.settings.paused = false;
  return out;
});
check(
  'a saved scene reloads identically',
  Math.abs(roundTrip.reloaded - roundTrip.entities) <= 1 &&
    Math.abs(roundTrip.reloadedBonds - roundTrip.bonds) <= 2,
  `${roundTrip.reloaded}/${roundTrip.entities} cuerpos · ${roundTrip.reloadedBonds}/${roundTrip.bonds} uniones`,
);

// ---- 7. Every registered scenario and phenomenon runs -----------------------

for (const id of ['empty', 'demolition', 'lab', 'street']) {
  const outcome = await attempt(async (app, scenarioId) => {
    app.loadScenario(scenarioId);
    for (let i = 0; i < 36; i++) app.sim.stepOnce();
    return { entities: app.sim.entities.size };
  }, id);
  check(`scenario "${id}" builds`, outcome.ok, outcome.ok ? `${outcome.entities} cuerpos` : outcome.message);
}

const phenomenaIds = [
  'explosion',
  'implosion',
  'gust',
  'tornado',
  'antigravity',
  'singularity',
  'earthquake',
  'impactor',
];
for (const id of phenomenaIds) {
  const outcome = await attempt(async (app, phenomenonId) => {
    const at = app.viewport.controls.target.clone().set(0, 2, 0);
    app.triggerPhenomenon(phenomenonId, at, at.clone(), at.clone().set(1, 0, 0));
    for (let i = 0; i < 20; i++) app.sim.stepOnce();
    return {};
  }, id);
  check(`phenomenon "${id}" runs`, outcome.ok, outcome.message ?? '');
}

// ---- 8. Driving ------------------------------------------------------------

const driving = await attempt(async (app) => {
  app.loadScenario('street');
  for (let i = 0; i < 60; i++) app.sim.stepOnce();
  const id = app.vehicles.active;
  if (id === null) {
    return { moved: 0, registered: false, note: `vehículos=${app.vehicles.vehicles.size}` };
  }
  const chassis = app.sim.get(id);
  const t0 = chassis.body.translation();
  const start = { x: t0.x, y: t0.y, z: t0.z };
  const clock0 = app.sim.clock.elapsed;
  app.vehicles.input.throttle = 1;
  const steps = Math.round(3 / app.sim.clock.fixedDelta);
  for (let i = 0; i < steps; i++) app.sim.stepOnce();
  app.vehicles.input.throttle = 0;
  const end = chassis.body.translation();
  const v = chassis.body.linvel();
  return {
    registered: true,
    moved: Math.hypot(end.x - start.x, end.z - start.z),
    simulated: app.sim.clock.elapsed - clock0,
    speed: Math.hypot(v.x, v.z),
    wheels: app.vehicles.vehicles.get(app.vehicles.active).wheels.length,
  };
});
check(
  'the car drives under power',
  driving.registered && driving.moved > 1.5,
  driving.registered
    ? `${(driving.moved ?? 0).toFixed(2)} m en ${driving.simulated.toFixed(1)} s simulados, ` +
      `${driving.speed.toFixed(1)} m/s, ${driving.wheels} ruedas`
    : `sin vehículo activo (${driving.note})`,
);

await wait(1000);
await page.screenshot({ path: 'scripts/out-03-final.png' });

if (errors.length > 0) console.log('\n--- errores capturados ---\n' + errors.join('\n---\n'));
check('no runtime errors', errors.length === 0, `${errors.length} error(es)`);

await browser.close();
await server.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones correctas`);
process.exit(failed.length === 0 ? 0 : 1);
