# Sandbox

Un laboratorio 3D de física en el navegador. Se construyen estructuras, se les
aplican fuerzas y fenómenos, y se observa cómo fallan.

Nada de lo que ocurre está guionizado. No hay animaciones de derrumbe ni
efectos prefijados: hay masas, rozamientos, resistencias de material y uniones
con una carga de rotura. Una casa se cae porque las uniones que la sostenían
cedieron por donde recibió el golpe, y los trozos que caen son fragmentos
calculados en ese momento a partir del punto exacto del impacto.

![El escenario de referencia](docs/captura-escenario.png)

## Empezar

```bash
npm install
npm run dev
```

Requiere un navegador con WebGL 2 y WebAssembly. La simulación arranca sola con
el escenario de referencia; si ya habías construido algo, se recupera del
autoguardado.

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Comprobación de tipos y compilación de producción |
| `npm test` | Tests de simulación, geometría y estabilidad (sin navegador) |
| `npm run test:browser` | Prueba de humo: conduce la aplicación real en Chromium |
| `npm run check` | Todo lo anterior |

## Controles

| | |
|---|---|
| **Botón derecho** | Orbitar |
| **Botón central** | Desplazar |
| **Rueda** | Acercar (o cambiar tamaño / distancia de agarre según la herramienta) |
| **W A S D** | Volar · **Q/E** bajar y subir · **Mayús** más rápido |
| **1 … 9** | Herramientas |
| **Espacio** | Pausa |
| **F** | Cámara lenta |
| **R** | Girar lo que vas a colocar |
| **Supr** | Eliminar la selección |
| **↑ ↓ ← →** | Conducir el vehículo seleccionado · **Mayús der.** frenar |
| **?** | Ayuda completa |

Se puede construir con la simulación en pausa: colocas todo con calma, y al
soltar la pausa arranca a la vez.

## Qué hay dentro

**Once materiales** con propiedades que gobiernan todo lo demás: densidad,
rozamiento, rebote, resistencia al impacto, resistencia a la carga sostenida,
tenacidad, número de fragmentos y cohesión. El cristal estalla al golpe y
aguanta toneladas en compresión; la goma no se rompe; el yeso cede antes que el
hormigón. No hay ni una línea de código específica de ningún material.

**Once prefabricados** — muro, torre, casa, bloque de viviendas, puente,
pirámide, columnata, dominó, cajas, rampa y un coche conducible — construidos
con las mismas piezas y uniones que puedes colocar a mano.

**Ocho fenómenos**: explosión, implosión, ráfaga, tornado, burbuja
antigravedad, singularidad, terremoto y meteorito. Cada uno actúa mediante
fuerzas e impulsos reales, así que se combinan entre sí y con todo lo demás.

**Nueve herramientas**: inspeccionar, agarrar, empujar, eliminar, cambiar
material, fijar al mundo, construir piezas, colocar prefabricados y disparar
fenómenos.

**Atmósfera.** Rozamiento aerodinámico real: cuadrático con la velocidad y
proporcional al área que el cuerpo presenta. Un tablón vuela con el viento y una
viga de acero no, y los escombros de una explosión caen en vez de perderse en el
cielo.

**Fractura real por Voronoi.** Cuando algo se rompe, su volumen se reparte en
celdas convexas sembradas alrededor del punto de impacto: las teselas cubren el
original exactamente, sin huecos ni masa perdida, y los fragmentos son finos
donde recibió el golpe y grandes lejos de él.

## Cómo está hecho

- **Three.js** para el render y **Rapier** (Rust compilado a WebAssembly) para
  la física, en TypeScript estricto sobre Vite.
- La simulación avanza a paso fijo de 60 Hz y el render interpola entre los dos
  últimos estados, así que el resultado es reproducible y además fluido por
  encima de 60 fps.
- El núcleo de simulación no sabe nada de pantallas: los mismos sistemas se
  ejecutan sin navegador en los tests.

Las decisiones de arquitectura y por qué se tomaron están en
[`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md). Para añadir materiales,
fenómenos, herramientas o prefabricados, [`docs/AMPLIAR.md`](docs/AMPLIAR.md).
Lo que viene después, en [`docs/HOJA-DE-RUTA.md`](docs/HOJA-DE-RUTA.md).

## Consola

La aplicación se expone en `window.sandbox`, con `Vector3` al lado. Es la vía
más rápida para montar un experimento que ninguna herramienta cubre todavía:

```js
sandbox.placePrefab('tower', new Vector3(0, 0, 12));
sandbox.sim.setGravity(1.62);                 // la Luna
sandbox.sim.settings.destructionScale = 3;    // todo mucho más frágil
sandbox.triggerPhenomenon('explosion', new Vector3(0, 2, 12), new Vector3(0,1,0), new Vector3(1,0,0));
```

## Convenciones

El código y sus comentarios están en inglés; la interfaz y la documentación, en
español. Es deliberado: el código se lee en el idioma en el que están sus
dependencias, y el producto en el de quien lo usa.
