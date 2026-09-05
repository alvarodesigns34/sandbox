# Hoja de ruta

Lo que hay es una base, no una demo cerrada. Esto es lo que falta, ordenado por
lo que más aporta a la sensación de estar experimentando de verdad.

## Siguiente

**Integridad estructural real.** Ahora una pieza cae cuando se rompen las
uniones que la sujetan. Falta el escalón siguiente: propagar el soporte desde el
suelo por el grafo de uniones y detectar qué trozos han quedado colgando de
nada. Con eso, quitar un pilar de la planta baja hace caer *lo que ese pilar
sostenía*, no solo lo que tenía pegado. El grafo ya existe en `StructureSystem`;
falta el recorrido y un criterio de carga.

**Física en un worker.** El paso de simulación cuesta hoy unos 0,5 ms para mil
cuerpos, pero comparte hilo con el render. Moverlo a un worker con
`SharedArrayBuffer` para las transformaciones desacopla las dos frecuencias y
sube mucho el techo de cuerpos. Las cabeceras de aislamiento de origen ya están
puestas en `vite.config.ts` y el núcleo de simulación ya no depende del DOM: la
migración es mecánica.

**Renderizado por instancias.** Cada cuerpo es hoy una malla. Agrupar por
geometría compartida en `InstancedMesh` —que es lo que son casi todos los
ladrillos de una escena— quita el render de la lista de límites.

**Deshacer.** Una pila de comandos para construir y borrar. En una herramienta
de construcción es de las primeras cosas que se echan de menos.

## Fenómenos y materiales

- **Fuego**: propagación por contacto entre materiales inflamables, con
  reducción progresiva de la resistencia. Encaja como sistema que guarda su
  estado en `entity.data` y usa el grafo de uniones para propagarse.
- **Agua**: empuje de Arquímedes en un volumen. El arrastre ya está resuelto en
  `AirSystem`; bastaría con un fluido de densidad distinta dentro de una región.
- **Fatiga**: daño acumulado por ciclos de carga, para que una estructura al
  límite acabe cediendo con el tiempo.
- **Materiales dúctiles**: deformación permanente antes de la rotura, en vez de
  pasar de intacto a fragmentado.
- **Cuerdas y telas**: cadenas de articulaciones. Rapier las soporta.

## Construcción

- **Herramienta de corte**: un plano de corte interactivo que use la misma
  maquinaria de semiespacios que la fractura. La geometría ya está escrita.
- **Simetría y matriz**: repetir lo colocado en rejilla o en espejo.
- **Grupos**: seleccionar varios cuerpos, moverlos y soldarlos juntos.
- **Terreno**: mapa de alturas editable en vez de un suelo plano.
- **Editor de prefabricados**: guardar una selección soldada como prefabricado
  nuevo, desde dentro de la aplicación.

## Medida

La parte de laboratorio se queda corta. Faltan gráficas de energía cinética,
número de cuerpos y coste por paso a lo largo del tiempo; sondas ancladas a un
cuerpo; y grabar y reproducir un experimento. El reloj y la aleatoriedad ya son
deterministas, así que reproducir una tirada exacta es alcanzable.

## Interfaz

- **Táctil y móvil**: el visor funciona, el HUD no está pensado para pantallas
  estrechas.
- **Etiquetas ancladas en 3D**: la lectura del inspector flotando junto al
  cuerpo señalado, en vez de solo en el panel lateral.
- **Compartir escenas**: hoy se exportan a fichero; falta una URL.

## Deudas conocidas

- El paquete compilado pesa ~3,5 MB (1,3 MB comprimido), casi todo el WebAssembly
  de Rapier y Three.js. Cargar la física de forma diferida acortaría el arranque.
- `autoBond` es O(n²) sobre las piezas de un prefabricado. Con unos cientos va
  sobrado; con miles habría que meter una rejilla espacial.
- Los fragmentos no se vuelven a fusionar nunca. Un montón de escombro estable
  podría consolidarse en cuerpos compuestos y liberar presupuesto.
- Los umbrales de fractura de cilindros y cápsulas usan una aproximación
  poliédrica de la forma. Es correcta y se ve bien, pero una esfera se rompe como
  una piedra facetada, no como una esfera.
