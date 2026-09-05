# Arquitectura

Este documento explica **por qué** el proyecto está montado así. Las decisiones
importantes se toman una vez y se pagan durante años, de modo que aquí está el
razonamiento de cada una, incluidas las alternativas que se descartaron.

## Las decisiones de partida

### Rapier para la física

La destrucción necesita tres cosas del motor: colisionadores convexos rápidos
(los fragmentos lo son por construcción), **eventos de fuerza de contacto con
umbral por cuerpo** (para saber cuándo algo ha recibido un golpe que no aguanta)
y detección continua (para que un meteorito a 160 m/s no atraviese un muro entre
dos pasos). Rapier tiene las tres, es determinista y va compilado a
WebAssembly. Cannon-es es JavaScript puro y demasiado lento para miles de
cuerpos; Ammo.js expone la API de Bullet con gestión manual de memoria de
Emscripten y multiplica el coste de cada línea.

Se usa la variante `-compat`, que empaqueta el WebAssembly y evita el
*top-level await*.

### Three.js para el render

La alternativa seria era Babylon.js, que trae integración de física y editor de
serie. Se descartó justamente por eso: aquí el motor de física es el corazón del
proyecto y conviene tenerlo desacoplado del render, no envuelto por él.

### TypeScript estricto

Un proyecto pensado para crecer durante muchas iteraciones necesita que el
compilador sostenga los contratos entre sistemas. `strict`, `noUnusedLocals` y
`noUnusedParameters` están activos y el build falla si no pasan.

### Sin framework de interfaz

El HUD es una piel fina sobre unos registros: se recorre la lista de
herramientas y se pintan botones. Un framework añadiría dependencia de build sin
aportar nada que no dé recorrer una lista.

## Cómo está organizado

```
src/
├── core/          Piezas sin dependencias: bus de eventos, registros, reloj,
│   └── math/      aleatoriedad determinista, geometría convexa y cajas OBB.
├── sim/           El mundo simulado. No sabe que existe una pantalla.
│   ├── systems/   Daño, fractura, escombro, campos de fuerza, estructura, vehículos.
│   └── materials/ El catálogo de materiales.
├── fracture/      Partición de Voronoi por semiespacios.
├── render/        Viewport (cámara, luz, cielo) y la sincronización entidad → malla.
├── content/       Materiales, formas, prefabricados y escenarios: datos, no motor.
├── phenomena/     Explosión, viento, tornado, terremoto, singularidad, meteorito…
├── tools/         Lo que hace el botón izquierdo del ratón.
├── persistence/   Guardar y cargar escenas.
├── ui/            El HUD.
└── app/           El cableado: una instancia de cada sistema y el bucle de fotograma.
```

La regla que ordena todo esto: **`sim/` no importa nada de `render/`, `ui/` ni
`app/`.** Eso es lo que permite ejecutar el mundo entero sin navegador
(`sim/Headless.ts`) y lo que dejará mover la física a un *worker* sin arrastrar
un renderizador detrás.

## Entidades, no ECS

Una entidad es un registro plano: cuerpo rígido, colisionador, forma, material,
integridad, generación de fractura, etiquetas y un `Map` llamado `data` para que
los sistemas futuros guarden su estado sin tocar la interfaz.

Se consideró un ECS completo. Se descartó porque el cuerpo rígido ya es la
fuente de verdad de posición y velocidad —la mitad del trabajo de un ECS ya lo
hace el motor— y porque el presupuesto de esta primera iteración rendía mucho
más en fractura y fenómenos que en un motor de consultas por arquetipos. El
`Map data` es la vía de crecimiento: flotabilidad, temperatura, conductividad o
inflamabilidad se añaden como sistemas nuevos que guardan ahí su estado, sin
modificar el núcleo. Si algún día hace falta el ECS de verdad, la migración es
mecánica.

## Registros: cómo crece el proyecto

Materiales, formas, prefabricados, herramientas, fenómenos y escenarios viven
en registros `nombre → definición`. Añadir contenido es escribir un fichero y
llamar a `define…`; ni el motor ni la interfaz se tocan. El HUD se genera
recorriendo esos registros, así que lo que registres aparece solo.

## Paso fijo e interpolación

La simulación avanza en incrementos constantes de 1/60 s. Si el paso dependiera
del fotograma, los contactos, las pilas y los umbrales de rotura cambiarían con
la máquina y nada sería reproducible. El render interpola entre los dos últimos
estados físicos, de modo que a 144 Hz se ve fluido sin simular a 144 Hz.

La escala de tiempo multiplica cuánto tiempo simulado se consume por segundo
real, nunca el tamaño del paso: la cámara lenta es exacta, no aproximada.

## El modelo de rotura

Tres mecanismos encadenados, todos gobernados por el material:

**1. Daño por contacto.** Cada colisionador declara al motor el umbral de fuerza
por encima del cual quiere que le avisen: `resistencia × masa`. Por debajo no
pasa nada. Por encima, el exceso dividido por la tenacidad del material se resta
de su integridad.

Los mismos 200 kN significan cosas distintas si llegan a 12 m/s (algo te ha
golpeado) o a 0 m/s (algo pesado está encima). Por eso cada material tiene dos
resistencias, `impactStrength` y `loadStrength`, y la carga sostenida se mide en
daño **por segundo**, no por evento: el motor reporta un contacto sobrecargado en
cada paso, y una cifra por evento se multiplica silenciosamente por sesenta.

**2. Uniones con carga de rotura.** Una pila de bloques no es un edificio.
`StructureSystem` suelda las piezas que se tocan de verdad y las une con
articulaciones fijas que fallan de dos maneras: por **choque** (un golpe
suficiente rompe lo que sujeta la pieza) y por **deformación** (el solver no
puede sostener una unión sobrecargada y sus dos anclajes se separan; cuando la
separación supera el límite, cede). La segunda es la que detecta el fallo lento
— la torre que sencillamente es demasiado alta — que ningún impacto reportaría.

Dos detalles no evidentes y críticos:

- Se mide en los **anclajes**, no entre los centros de las piezas. Dos piezas
  pueden girar juntas rígidamente con sus centros quietos mientras la unión se
  desgarra, y una pieza larga puede pivotar unos grados sobre una unión sana y
  mover su centro mucho más que cualquier deformación real.
- Las piezas soldadas **no colisionan entre sí**. Con el contacto activo, la
  unión tira de las dos piezas mientras el contacto las empuja, y las fuerzas
  crecen geométricamente: un muro de ladrillo en reposo llegaba a dos
  meganewtons en una décima de segundo y se demolía solo. Una soldadura
  significa que las piezas son un cuerpo, y un cuerpo no choca consigo mismo.

**3. Fractura.** Al llegar la integridad a cero, la pieza se sustituye por los
trozos en que se rompió (abajo).

## Fractura por Voronoi mediante semiespacios

Una pieza convexa se representa como intersección de semiespacios: un punto está
dentro cuando `n · p ≤ d` para todos sus planos. Con esa representación, romper
es **añadir planos**: la celda de Voronoi de una semilla es la pieza original más
el plano bisector contra cada una de las demás semillas. Volver a vértices es
enumerar las intersecciones de tríos de planos que satisfacen el resto.

Tres propiedades salen gratis de esa elección:

- Las celdas **teselan el original exactamente**. No hay huecos ni masa perdida;
  los tests lo comprueban numéricamente.
- Cada fragmento es **convexo por construcción**, así que se convierte
  directamente en un colisionador convexo rápido, sin descomposición.
- Dónde se ponen las semillas es lo que hace que la rotura parezca *ese* golpe:
  se siembran con sesgo radial hacia el punto de impacto, con lo que el material
  queda finamente astillado donde recibió el golpe y en trozos grandes lejos.

El coste es `O(P³)` en número de planos, pero P es pequeño y esto solo se ejecuta
en el instante en que algo se rompe, nunca por fotograma. Aun así, las fracturas
se reparten entre varios pasos: un edificio puede fallar cien cuerpos en el mismo
instante y hacerlo todo en un fotograma se nota.

## La atmósfera

`AirSystem` aplica rozamiento aerodinámico real —cuadrático con la velocidad y
proporcional al área proyectada media del cuerpo, no a su esfera envolvente— y
existe porque sin él la destrucción se rompe de una forma que no es evidente
hasta que se mide.

Una explosión reparte impulso por unidad de área expuesta. El área crece con el
cuadrado del tamaño y la masa con el cubo, así que cuanto más pequeño es el
fragmento más rápido sale: unos cientos de metros por segundo es lo normal. Sin
nada que los frene, media demolición acaba por encima del mapa, siguiéndose
simulando, y el coste por paso no vuelve a bajar en toda la sesión. Con el
rozamiento puesto y con el impulso limitado por la velocidad de partícula de la
onda —no se puede acelerar algo más rápido que el gas que lo empuja— el mismo
derrumbe pasa de 286 m/s a menos de 10, y de 8 ms por paso permanentes a 1,3.

El dividendo es que el viento deja de ser una fuerza aplicada por igual a todo:
un tablón vuela y una viga de acero no, porque el modelo distingue área de masa.

En aire quieto solo se consideran los cuerpos genuinamente rápidos; por debajo
de unos 20 m/s el rozamiento sobre un objeto denso es una corrección menor que
la amortiguación ya aproxima, y cobrarla en cada paso a cada cuerpo penalizaría
lo que se mueve a velocidad normal —un coche, sobre todo— sin ganar fidelidad.
Con viento soplando entran todos, que es justamente para lo que está el viento.

## Presupuesto de escombro

Cada fragmento es un cuerpo que el solver considera para siempre. Cuando el
escombro supera el presupuesto se retira primero el que está dormido, luego el
más antiguo y luego el más pequeño: ordenar por «lo que menos probablemente esté
mirando alguien» conserva intacto el derrumbe actual y jubila el de hace diez
minutos.

## Señalado con el ratón

El rayo del cursor se lanza contra las **mallas**, no contra el mundo físico. Las
estructuras de consulta del motor solo se refrescan dentro de un paso de
simulación, así que un rayo físico ve un mundo caducado mientras la simulación
está en pausa y no sabe nada de un cuerpo creado desde el último paso — con lo
que construir en pausa, que es la forma natural de trabajar, no funcionaría. Las
mallas son el estado físico a una interpolación de distancia, y están siempre al
día.

Los fenómenos sí usan rayos físicos (la explosión comprueba línea de visión), y
ahí es correcto: se ejecutan mientras el mundo avanza.

## Trampas de WebAssembly

El motor mantiene un préstamo mutable de su propio estado mientras ejecuta una
llamada de retorno. Tocar el mundo desde dentro —consultar un manifold, quitar
una articulación, crear un fragmento— dispara la comprobación de *aliasing* de
Rust y tumba la simulación entera. Por eso los eventos de contacto se capturan en
un buffer y solo se convierten en consecuencias cuando el drenaje ha terminado.

Relacionado: los identificadores de entidad **nunca se reutilizan**, ni siquiera
al vaciar el mundo, y cualquier cosa que guarde una entidad entre pasos pregunta
antes por `sim.isLive(entidad)`. Una referencia en cola a un cuerpo destruido
pasaría una comprobación por identificador contra un cuerpo nuevo que heredase el
número, y leer el manejador liberado se lleva el motor por delante.

## Verificación

- `npm test` — 71 comprobaciones sin navegador: geometría convexa y conservación
  de volumen, determinismo de la fractura, estabilidad de **cada prefabricado en
  cada material** (un prefabricado con piezas solapadas es invisible y es una
  bomba), apantallamiento de explosiones, presupuesto de escombro, conducción y
  un presupuesto de rendimiento.
- `npm run test:browser` — 32 comprobaciones conduciendo la aplicación real en
  Chromium, incluidas las herramientas mediante eventos de ratón auténticos.

El presupuesto de rendimiento está fijado como número en un test para que se
pueda discutir, en vez de erosionarse un prefabricado cada vez. Junto a él hay
una comprobación más útil todavía: tras un derrumbe completo, al menos el 85 %
de los escombros tiene que haberse detenido. Es la aserción que guarda el fallo
descrito arriba, y el tipo de propiedad que un número de milisegundos no captura.

Los tests de navegador avanzan la simulación paso a paso en vez de esperar
tiempo de reloj. Esperar mide la máquina, no la simulación: el ejecutor de
integración dibuja por software y recorre en torno a una décima parte del tiempo
real, con lo que cualquier aserción escrita como «espera cuatro segundos» se
convierte en silencio en cuatro décimas y falla por motivos que nada tienen que
ver con el código.
