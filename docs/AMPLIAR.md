# Cómo añadir cosas

Todo el contenido vive en registros. Añadir algo es escribir un fichero, llamar
a la función `define…` correspondiente y exportarlo desde el `index.ts` de su
carpeta. Ni el motor ni la interfaz se tocan: el HUD se genera recorriendo los
registros, así que lo que registres aparece solo.

---

## Un material

`src/sim/materials/MaterialRegistry.ts`

```ts
define({
  id: 'basalto',
  label: 'Basalto',

  density: 2900,          // kg/m³ — de aquí sale la masa, y de ella todo lo demás
  friction: 0.92,
  restitution: 0.02,

  impactStrength: 240,    // N/kg que aguanta de un golpe
  loadStrength: 1800,     // N/kg que aguanta de una carga en reposo
  absorption: 3.0,        // múltiplos de sobrecarga hasta romperse: bajo = frágil
  shatterPieces: 9,
  shatterFocus: 0.35,     // 0 = trozos parejos · 1 = astillas apiñadas en el golpe
  breakable: true,
  bondStrength: 1.7,      // con cuánta fuerza se agarra a sus vecinos

  color: 0x3c3f45,
  roughness: 0.96,
  metalness: 0.02,
  opacity: 1,
});
```

Añádelo a `materialOrder` para que salga en la paleta.

**Sobre las dos resistencias.** Son números distintos porque los materiales
reales los distinguen, y los frágiles los distinguen muchísimo: el cristal se
hace añicos con un toque y sostiene toneladas en compresión. Si las colapsas en
una sola cifra, tienes que elegir entre un cristal irrompible y un muro de
cristal que no se tiene en pie, y las dos opciones son falsas.

**Órdenes de magnitud útiles.** `impactStrength` es la aceleración de contacto
que el material tolera: 22 es cristal, 95 madera, 140 hormigón, 620 acero.
`absorption` por debajo de 1 hace un material que estalla entero al primer
exceso; por encima de 6, uno que se abolla mucho antes de romperse.

---

## Una forma que se coloca a mano

`src/content/shapes.ts`

```ts
define({
  id: 'cuna',
  label: 'Cuña',
  icon: 'M3 20h18L3 8z',            // trazado SVG en una caja de 24×24
  make: (s) => box(0.9 * s, 0.25 * s, 0.5 * s),
  rest: (s) => 0.25 * s,            // media altura, para que se apoye en la superficie
});
```

---

## Un prefabricado

`src/content/prefabs/` — un fichero por familia, exportado desde `index.ts`.

El `Builder` coloca piezas en el sistema de coordenadas del propio prefabricado
y se encarga de la rotación, la traslación y el soldado:

```ts
export const arco = definePrefab({
  id: 'arco',
  label: 'Arco',
  description: 'Dovelas en medio punto. Se sostiene por compresión.',
  category: 'estructura',
  footprint: { x: 6, y: 4, z: 1 },
  icon: 'M4 20V12a8 8 0 0116 0v8',
  honoursMaterial: true,

  build(ctx) {
    const b = new Builder(ctx.sim, ctx.structure, ctx.origin, ctx.yaw, ctx.rng);
    const dovelas = 13;
    for (let i = 0; i < dovelas; i++) {
      const a = (i / (dovelas - 1)) * Math.PI;
      b.add(
        box(0.36, 0.2, 0.4),
        ctx.material,
        new Vector3(Math.cos(a) * 3, Math.sin(a) * 3, 0),
        new Euler(0, 0, a - Math.PI / 2),
        { isStatic: i === 0 || i === dovelas - 1 },
      );
    }
    b.weld();
    return b.parts;
  },
});
```

Tres reglas que ahorran horas:

1. **Las piezas no pueden solaparse.** Un prefabricado con colisionadores
   superpuestos se ve perfecto y es una bomba: el solver resuelve la
   interpenetración con la fuerza que haga falta, esa fuerza supera la
   resistencia del material, las piezas estallan y los fragmentos aparecen
   dentro de sus vecinos y repiten. El test de `src/content/prefabs/stability.test.ts`
   monta cada prefabricado en cuatro materiales y falla si produce un solo
   fragmento por su cuenta; se ejecuta solo para lo que registres.
2. **`weld()` solo une lo que se toca de verdad** (solape de cajas orientadas).
   Cuando dos piezas deban ir unidas pero necesiten holgura entre ellas —los
   pares de una cubierta contra la cumbrera, por ejemplo— usa `b.join(a, b, punto)`.
3. **Usa `hollow` para lo que no sea macizo.** Una carrocería modelada como caja
   de acero pesa diez toneladas, porque una caja maciza de acero de ese tamaño
   pesa eso. `{ hollow: 0.09 }` conserva el material —cómo se abolla, cómo se
   rompe— y hace honesta la masa.

---

## Un fenómeno

`src/phenomena/` — exportado desde `index.ts`.

```ts
export const ventisca = definePhenomenon({
  id: 'ventisca',
  label: 'Ventisca',
  description: 'Viento descendente frío en una columna.',
  aim: 'point',                      // 'point' se apunta con el cursor; 'global' no
  icon: 'M12 3v18M8 7l4-4 4 4',
  params: [
    { key: 'fuerza', label: 'Fuerza', min: 5, max: 200, step: 5, value: 60, unit: 'm/s' },
    { key: 'radio',  label: 'Radio',  min: 2, max: 40,  step: 1, value: 10, unit: 'm' },
  ],

  trigger(ctx) {
    const fuerza = param(ctx, ventisca, 'fuerza');
    const radio = param(ctx, ventisca, 'radio');
    const centro = ctx.point.clone();
    const aire = new Vector3();

    ctx.fields.add({
      kind: 'ventisca',
      label: 'Ventisca',
      ttl: 8,                        // Infinity para permanente
      origin: centro,
      radius: radio,
      apply(entity) {
        aire.set(0, -fuerza, 0);
        applyDrag(entity, aire);
      },
    });
  },
});
```

Los `params` se convierten solos en deslizadores en el HUD.

**Actúa con fuerzas e impulsos, no escribiendo velocidades.** Una fuerza respeta
la masa, así que el viento se lleva un tablón y apenas mueve una viga de acero
sin que ninguno de los dos sea un caso especial, y el resultado se compone
correctamente con la gravedad, los contactos y todo lo demás que esté pasando.
Escribir la velocidad directamente rompe las tres cosas.

Para dañar sin contacto, `ctx.damage.inflict(entidad, cantidad, punto, fuerza)`:
el fallo se encola por el mismo camino, así que lo destruido por una explosión se
rompe exactamente igual que lo destruido por un martillo.

---

## Una herramienta

`src/tools/` — exportada desde `index.ts`.

```ts
export const medirTool = defineTool({
  id: 'medir',
  label: 'Medir',
  hint: 'Marca dos puntos y lee la distancia entre ellos.',
  shortcut: '0',
  icon: 'M3 12h18M3 9v6M21 9v6',
  onPointerDown(ctx, pointer) {
    // pointer trae el rayo, el punto del mundo, la normal y la entidad señalada
    ctx.notify(`${pointer.point.length().toFixed(2)} m del origen`);
  },
});
```

Si declaras `panel: 'material' | 'shape' | 'prefab' | 'phenomenon'`, el HUD
muestra esa paleta mientras la herramienta esté activa. `onFrame` se llama en
cada fotograma mientras esté activa, que es donde vive el comportamiento
continuo (la herramienta de agarrar aplica ahí su muelle).

---

## Un escenario

`src/content/scenarios/index.ts`. Un escenario es una secuencia de las mismas
colocaciones que podrías hacer a mano, y esa es la prueba honesta de si las
herramientas dan para tanto como deberían: si un escenario necesita algo que las
herramientas no pueden hacer, el hueco está en las herramientas.

---

## Un sistema nuevo

Un sistema es una clase que se suscribe a los eventos de la simulación y se
engancha a `sim.preStep` o `sim.postStep`. Guarda su estado por entidad en
`entity.data`, con una clave propia, en vez de ampliar la interfaz `Entity`.

```ts
export class FlotacionSystem {
  constructor(private readonly sim: Simulation) {
    sim.preStep.push((dt) => this.update(dt));
  }
  // …empuje = densidad del fluido × volumen sumergido × g
}
```

Instáncialo en `Sandbox` y ya está.

**Nunca toques el mundo desde dentro de una llamada de retorno del motor.** Los
eventos de contacto se capturan en un buffer y se procesan después justo por
eso; crear o destruir cuerpos dentro del drenaje tumba la simulación entera.

---

## Antes de dar algo por bueno

```bash
npm run check
```

Tipos, 71 tests sin navegador, compilación y 32 comprobaciones conduciendo la
aplicación real en Chromium. Los tests de estabilidad recorren el registro, así
que tu prefabricado nuevo entra en la prueba sin que escribas nada.
