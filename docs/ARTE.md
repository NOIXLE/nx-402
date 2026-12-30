# Plan: de Scrap Studio a un programa de arte completo

Objetivo: un programa propio, **con otro nombre (por definir)**, con toda la suite de PaintTool SAI 2 y el collage como uno de sus módulos. Scrap Studio evoluciona hacia ese programa y conserva su filosofía de estilo; no es el nombre ni el límite del producto final.

## 0. Estado (2026-12-27, rama `art-studio`)

`art.html` es ahora la ventana principal, con pestañas; el tablero de collage se abre dentro como una pestaña más. La presión y la inclinación ya se probaron con tableta real y funcionan bien.

| Listo | Falta |
| --- | --- |
| Todos los pinceles base, pluma y borrador binarios, licuar, dispersión, inclinación de la pluma, punta plana, Effect Pen, modos de fusión en todos los pinceles que pintan, línea recta, presión suave ↔ dura, vista previa del trazo; Smudge que colorea, *Build up faster* (*Amplify Density*) y *Finer steps* (*Anti-Ripple*) | — |
| Capas con 26 modos, carpetas, máscaras, efectos (contorno, sombra, borde de acuarela, textura de papel, píxeles duros); capas de ajuste; candados de pintar y mover; capa de referencia; capas de línea con curvas editables, cortar, unir, borrar hasta el cruce y mover varios trazos a la vez; varias reglas en la lista de capas, con deshacer | — |
| Selecciones: rectángulo, elipse, lazo, polígono, varita, pluma de selección; crecer, encoger, difuminar, invertir, contornear, pasar a una capa nueva; el estabilizador también suaviza el lazo | — |
| Transformar: escala, rotación, distorsión, perspectiva, malla; recortar y enderezar; remuestreo a elegir; lo que sale del lienzo se conserva | — |
| Retoque de fotos: clonar, sanar, aclarar, oscurecer, esponja; Auto Tone y Auto Color; histograma en Niveles y Curvas; ojos rojos; separar color y textura | — |
| Historial con salto a cualquier paso, ventana de referencia, *scratch pad*, fondo del lienzo, herramientas de zoom, giro y cuentagotas; segunda vista en la que también se pinta, *timelapse* exportable a video, archivos recientes, tamaños guardados y unidades (px, mm, cm, in) | — |
| Cubeta con cierre de huecos, degradado ajustable antes de aplicar, figuras, texto editable horizontal y vertical, texto en arco o sobre una línea dibujada, filtros con vista previa | — |
| Cursor con la forma, tamaño, giro e inclinación reales de la punta; barras HSV como en SAI2, con rueda, RGB, mezclador y muestras opcionales | — |
| Ajustes de pincel propios (no copian a SAI2): barras anchas con nombre y valor dentro, presión junto a cada ajuste, formas y texturas con imagen, secciones plegables con resumen, `Ctrl+Alt`+arrastrar para tamaño y densidad | — |
| Simetría, reglas (línea, elipse, radial, perspectiva), cuadrícula, vista en espejo y rotada | |
| Corte rasgado y Arrange dentro de la pintura; "Send to Paint" desde el tablero ; deshacer y rehacer actúan sobre la pestaña que está al frente | — |
| Paneles que se mueven, se pliegan y cambian de tamaño, lados intercambiables; botones de herramienta con su trazo; todo se desplaza arrastrando con la pluma; `D`+arrastrar para el tamaño; tecla de herramienta sostenida = visita breve; panel para configurar la tableta ; el tablero de collage usa el mismo manejo de la pluma | — |
| Abrir PSD de 8 y 16 bits (RGB, CMYK, grises) y guardarlo en 8 o 16; texto, líneas, efectos y capas de ajuste siguen editables al reabrirlo aquí; copia en CMYK (sin perfil de color); PNG, JPG, WebP; portapapeles; varias pinturas abiertas; atajos editables | — |

Límites conocidos: en otros programas, el texto y los efectos del PSD son píxeles y las capas de ajuste aparecen vacías; el tablero y las pinturas tienen historiales separados. Linux todavía no se ha probado: hay un trabajo de CI (`browser-linux`) que lo hará al subir la rama principal.

**Pluma en Windows:** justo después de un trazo, Chrome entrega el toque de la pluma pero a veces no el `click`; por eso el primer toque en la interfaz se perdía. `js/art/pen-ui.js` genera el clic al soltar la pluma. Comprobado con una pluma sintética de Windows.

**Velocidad (2.8.0, lienzo de 1800×1800, en Node):** redibujar todo con una capa de Curvas, 125 → 82 ms; con Hue/Saturation, 410 → 191 ms; cinco capas, 158 → 96 ms; editar una de 300 líneas, 535 → 20 ms, con resultado idéntico al redibujado completo. Los filtros de desenfoque casi no bajaron en total (gaussiano 560 → 600 ms), pero la vista previa ahora trabaja por partes, empezando por lo que se ve, y no detiene la pluma.

**Medido contra SAI2** (`node tools/test-art.mjs`, datos en `tools/fixtures/sai2.json`):

- 26 modos de fusión, 20 808 píxeles: diferencia máxima 0.57 de 255. Sólo sobre fondo opaco; sobre fondo semitransparente falta comparar.
- Trazos, diferencia promedio de 255: lápiz 1.0, aerógrafo 0.4 y 1.5, marcador 1.1. Con el ratón, o sea presión máxima, y un solo ajuste por herramienta.
- Mezcla de color, promedio de 255: con los trazos usados para ajustar, Brush 1.8 y WaterColor 7.2; con dos trazos nuevos de cada uno, Brush 1.6 y 1.9, WaterColor 19.3 y 10.9. En SAI2, *Blending* sólo mezcla el color y *Dilution* sólo la opacidad; los modos de fusión actúan sobre el color recogido. La WaterColor del dueño está en Multiply.
- Smudge de 250 px: el borde queda a 1.5 px en promedio del de SAI2, en un arrastre de 400 px. SAI2 mueve los píxeles, no los promedia.
- Estabilizador: SAI2 promedia la posición de la pluma durante un tiempo fijo, 112 ms en el nivel 13. La misma esquina a tres velocidades queda a menos de 0.2 px. Sólo se midió el nivel 13; los demás siguen esa proporción y los niveles S son estimación nuestra.
- **Bordes irregulares (blotmap), medidos:** el patrón está fijo al lienzo; un tono *g* (0–1) lleva el borde a `radio × (1 + mess × (0.5 − 2g))`: lo oscuro lo empuja hacia afuera y lo claro lo come. Con el mismo mapa, nuestro trazo difiere 2.5 % en cobertura del de SAI2 (3 % en un trazo que no se usó para ajustar). En pinceles delgados la pendiente es más suave (ajustada con Kiltro a 5 px).
- **WaterColor, con el borde nuevo:** 5.6/255 en el trazo de ajuste; 9.6 y 6.5 en otros dos (antes 7.2, 19.3 y 10.9).
- **Texturas y formas (2.10):** 57 texturas, 18 bordes, 23 puntas de pelo, 109 formas de dispersión y 62 puntos de partida, todos dibujados por código (`textures.js`, `stamps.js`, `shapes.js`). El contraste y el tamaño de grano de cada familia se eligieron con las estadísticas de las de SAI2; no se copió ninguna imagen. Las imágenes propias (BMP incluido) se agregan con "+", varias a la vez.
- **Falta medir en SAI2** (tenía un dibujo sin guardar abierto): puntas de pelo una por una, otros valores de Mess e intensidad de textura, modos de fusión sobre zonas semitransparentes y otros niveles del estabilizador.

## 1. Decisiones propuestas

| Tema | Propuesta | Por qué |
| --- | --- | --- |
| Base | Partir del código de Scrap Studio: PWA, sin conexión, JavaScript sin compilación | Ya tenemos guardado, deshacer, zoom, instalación y collage |
| Motor de pintura | Propio, a 16 bits por canal (hoy en el hilo principal, sin DOM, listo para pasar a un Worker) | SAI 1 anuncia canales ARGB de 16 bits. Medido en este equipo: alcanza (sección 5) |
| Pantalla | Hoy: capas unidas en JavaScript por mosaicos y mostradas con Canvas 2D. WebGL2 o un Worker sólo si las medidas lo piden | Se puede probar contra SAI2 sin navegador, y por ahora cabe en el tiempo de cada cuadro |
| Collage | Un **tipo de capa** dentro del mismo documento | Se puede pintar encima y debajo de un collage, y recortar cualquier capa pintada como papel rasgado |
| Subir al frente al hacer clic | Sólo dentro de una capa de collage | Decidido: en ARTE el orden sólo cambia con acciones explícitas |
| Intercambio con SAI2 | PSD | No encontré documentación pública del formato `.sai2` |
| Método | Replicar funciones y comportamiento por documentación, uso y pruebas | No descompilamos `sai2.exe` ni copiamos sus iconos, pinceles o texturas |

## 2. Inventario de funciones

La base es SAI 1 y encima va lo que agregó SAI2. Origen de cada dato:
**S1** = manual de SAI 1 · **H** = `history.txt` de SAI2 · **I** = archivos de `init/`.
La última columna es la etapa en la que se construye (sección 6).

### 2.1 Pinceles

| Función | Detalle | Origen | Etapa |
| --- | --- | --- | --- |
| Lápiz, aerógrafo | Mismo algoritmo, distinta configuración | S1 | 1 |
| Borrador | Pinta con color transparente | S1 | 1 |
| Pincel | Blending, Dilution, Persistence, Keep Opacity | S1 | 2 |
| Acuarela | Lo anterior + presión de difuminado: con poca presión difumina sin agregar color | S1 | 2 |
| Marcador | Opacidad fija que no se diluye; Blending y Persistence | S1 | 2 |
| Smudge, Blur | Blur tiene ancho de difuminado; Smudge tiene opción de colorear | H | 2 |
| Effect Pen | Un trazo que se mezcla con un modo de fusión de capa | H | 2 |
| Scattering | Dispersión de formas, también con modos de fusión | H, I | 2 |
| Pluma binaria y pixel art | Sin suavizado; algoritmo simple o con presión; borrador y selección binarios | S1, H | 2 |
| Cubeta | Transparencia estricta, transparencia flexible o diferencia de color; fuente: capa, capa marcada como fuente, o todo | S1 | 3 |
| Degradado | Con *dithering* y guía editable | H | 3 |

**Parámetros comunes**

- Tamaño, tamaño mínimo, densidad, densidad mínima, presión de densidad máxima, presión dura ↔ suave.
- Presión activable por separado para tamaño, densidad, mezcla y dilución.
- Forma del borde, dureza del borde, modo de pintura (Normal, Vivid, Deep, Multiply).
- *Amplify Density*, especificación de presión de Ver. 1, *Anti-Ripple*.
- Forma: círculo, blotmap, bristle, brshape, scatter. Textura con intensidad, *scratch* e inversión.

**Qué significan los de mezcla (S1)**

- *Blending*: cuánto se mezcla con el color del lienzo.
- *Dilution*: efecto de diluir con agua; más valor, más transparente.
- *Persistence*: cuánto arrastra el color recogido.
- *Keep Opacity*: al pasar de zona pintada a vacía, evita que el trazo se adelgace.
- Con color transparente se usa Blending en lugar de Dilution (H, 2018-05-26).

**Formatos de forma (I, S1)**

- Bristle: 63×63; cada punto negro es un pelo, 63 como máximo.
- Blotmap y texturas: gris, cuadradas. Las de tu instalación miden 256 o 512 px.
- Scatter y brshape: silueta en gris + `.ini`.

**Parámetros de scatter (I)**

| Parámetro | Rango | Inicial |
| --- | --- | --- |
| Control de ángulo | ninguno, automático, dirección de la pluma | automático |
| Ángulo | −180 a 180° | 0 |
| Variación de ángulo | 0–100 % | 0 |
| Escala | 1–200 % | 100 |
| Tamaño de forma | 1–5000 px | 50 |
| Variación de tamaño | 0–100 % | 0 |
| Espaciado | 1–1000 % | 25 |
| Dispersión | 0–1000 % | 0 |
| Proporción y su variación | 100:1 a 1:100; 0–100 % | 100:100; 0 |
| Cantidad y su variación | 1–20; 0–100 % | 1; 0 |
| Variación FG→BG, tono, saturación, brillo | 0–100 % | 0 |
| Interruptores | todas direcciones, gaussiana, tamaño absoluto, posición entera, HQ, por cada forma | apagados (*por cada forma* no indica su valor inicial) |

En brshape los rangos son menores: variación de tamaño, espaciado y dispersión llegan a 50 %, y agrega densidad de 0 a 100.

### 2.2 Trazo y tableta

| Función | Detalle | Origen | Etapa |
| --- | --- | --- | --- |
| Estabilizador | Niveles 1–15 y S-1 a S-7; modo Ver. 1 o Ver. 2 | S1, H | 1 |
| Corrección de distorsión | Para paquetes de la tableta con intervalos desiguales | H | 1 |
| Presión mínima | Umbral global | H | 1 |
| Línea recta | Shift + clic une con el último punto; modo recto con ángulos fijos | S1, H | 1 |
| Cursor | Círculo de tamaño, círculo de máximo y mínimo, cursor de punto | S1, H | 1 |
| Lado borrador de la pluma | Herramienta propia para ese extremo | H | 1 |

### 2.3 Capas

| Función | Detalle | Origen | Etapa |
| --- | --- | --- | --- |
| Tipos | Normal, línea, carpeta (S1); figura, texto, reglas (H) | S1, H | 1, 4, 5 |
| Carpetas anidadas | Con modo *Pass* | H | 3 |
| Proteger opacidad, clipping, bloqueo | El bloqueo de una carpeta aplica a sus hijas | S1, H | 3 |
| Máscaras | Ver, aplicar, vincular, invertir | S1, H | 3 |
| Grupo de movimiento (pin) | Capas que se mueven y transforman juntas | S1 | 3 |
| Fuente de selección | Para cubeta y varita | S1 | 3 |
| Fringe y textura de papel | No destructivos, con intensidad | S1 | 3 |
| Color binario | Efecto de capa | H | 3 |
| Mostrar sola | Alt + clic en el ojo | S1, H | 3 |
| Operaciones | Copiar, borrar, transferir abajo, combinar (abajo, visibles, varias), aplanar, rellenar, luminancia a opacidad, rasterizar, contorno | S1, H | 3 |
| Entre lienzos | Arrastrar una capa a otra vista | H | 6 |

**Modos de fusión**

- Los 26 del menú: Normal · Multiply, Screen, Overlay · Shade, Shine, Shade/Shine · Burn, Dodge, Burn/Dodge · Soft Light, Hard Light, Pin Light, Hard Mix · Darken, Lighten, Darken Color, Lighten Color · Difference, Exclude, Subtract, Divide · Hue, Saturation, Color, Luminosity.
- Ocho son especiales (Shade, Shine, Shade/Shine, Burn, Dodge, Burn/Dodge, Hard Mix, Difference): la pintura se desvanece hacia el valor neutro del modo **antes** de mezclar. Es lo mismo que Photoshop con *Transparency Shapes Layer* apagado. Fórmulas en `js/art/blend.js`.

### 2.4 Selección y transformación

| Función | Detalle | Origen | Etapa |
| --- | --- | --- | --- |
| Marco, lazo | Lazo libre, poligonal y mixto; sumar, restar, intersecar | S1, H | 3 |
| Varita | Mismos modos que la cubeta | S1 | 3 |
| Pincel y borrador de selección | Pintar la selección | S1 | 3 |
| Operaciones | Invertir, ocultar, expandir y contraer 1 px, crear desde la miniatura de la capa | S1, H | 3 |
| Transformar | Escalar, rotar, deformar libre, perspectiva; varias capas a la vez | S1, H | 3 |
| Remuestreo | Bilineal, bicúbico, Lanczos 3 y otros | H | 3 |

### 2.5 Línea, figuras y texto (etapa 4)

- Plumas, curva, línea, edición, presión, grosor y color de línea (S1). Curvas Bézier y borrado hasta la intersección (H).
- Edición por puntos de control y puntos de presión; conectar puntos.
- Selección de puntos o trazos mediante la selección normal.
- Capas de figura y de texto; conservar grosor al transformar (H).

### 2.6 Reglas (etapa 5, H)

- Recta, paralelas, elipse, elipses concéntricas, punto de fuga.
- Perspectiva de 1, 2 y 3 puntos, y cuadrícula de perspectiva con ajuste.
- Simetría de línea y de punto, hasta 20 divisiones. En capas de línea las copias son virtuales hasta convertirlas.

### 2.7 Color (etapas 1 y 2)

- Rueda, RGB, HSV/HSL/V-HSV, mezclador entre dos colores, muestras (S1), historial de color (H).
- *Scratch pad*: lienzo pequeño para mezclar y tomar color (S1).
- Color principal, secundario y transparente (S1).
- Cuentagotas de la capa o de todo (S1), también mientras se arrastra (H).

### 2.8 Lienzo, vista y filtros

| Función | Origen | Etapa |
| --- | --- | --- |
| Navegador, rotar, voltear la vista, zoom por arrastre | S1, H | 1 |
| Cambiar resolución y tamaño, recortar, voltear, rotar | S1, H | 3 |
| Tono/saturación, brillo/contraste | S1 | 3 |
| Desenfoque gaussiano | H | 3 |
| Varias vistas del mismo lienzo y varios lienzos | S1 | 6 |

### 2.9 Archivos y organización (etapa 6)

- Abrir y guardar PSD, PNG, JPEG y otros; explorador con miniaturas; recientes.
- Recuperación tras un cierre inesperado. Deshacer: 100 pasos, o entre 100 y 200 o más con la recuperación activa (H).
- Bandeja de herramientas con grupos, gestor de recursos, vista previa del pincel.
- Atajos configurables. Mantener la tecla de una herramienta la activa sólo mientras se presiona.

**No aplica:** versión de 32 bits, asignación de núcleos, elección de WinTab, sistema de licencias de SAI.

## 3. Atajos heredados de SAI (S1)

| Atajo | Acción |
| --- | --- |
| Espacio + arrastrar | Mover la vista |
| Alt + Espacio + arrastrar | Rotar la vista |
| Ctrl + Espacio + clic / arrastrar | Acercar / zoom por rectángulo |
| Ctrl + arrastrar | Mover capa o selección |
| Ctrl + Shift + arrastrar | Elegir la capa bajo el cursor y moverla |
| Ctrl + flechas, con Shift | Mover 1 px, 8 px |
| Ctrl + Alt + arrastrar | Cambiar el tamaño del pincel |
| Alt + clic | Cuentagotas |
| `[` `]`, 0–9 | Tamaño, densidad |
| X, `-` | Cambiar color principal/secundario, cambiar a transparente |

### Tu configuración actual de SAI2 (base para los atajos)

Leída de los menús de tu instalación el 2026-12-27. Mandan sobre los de SAI 1 si difieren.

| Menú | Atajos |
| --- | --- |
| File | Nuevo `Ctrl+N` · Abrir `Ctrl+O` · Lienzo desde portapapeles `Ctrl+B` · Guardar `Ctrl+S` · Guardar como `Shift+Ctrl+S` |
| Edit | Deshacer `Ctrl+Z` · Rehacer `Ctrl+Y` · Cortar, copiar, pegar `Ctrl+X` `C` `V` · Seleccionar todo `Ctrl+A` |
| Layer | Borrar contenido `Delete` · Transferir a la capa de abajo `F` · Combinar `Ctrl+E` · Rellenar `Alt+Delete` · Transformar `Ctrl+T` |
| Selection | Deseleccionar `Ctrl+D` · Mostrar/ocultar `Ctrl+H` · Expandir 1 px `Ctrl+I` · Contraer 1 px `Ctrl+J` |
| Ruler | Mostrar/ocultar `Ctrl+R` |
| View | Cerrar vista `Ctrl+W` · Rotar `Shift+PageUp` / `Shift+PageDown` · Voltear `H` · 100 % `Ctrl+Alt+0` · Ajustar a ventana `Ctrl+0` · Reiniciar posición `Home` · Reiniciar ángulo `Shift+Home` |
| Window | Mostrar/ocultar paneles `Tab` · Pantalla completa `F11` o `Shift+Tab` |
| Herramientas | `N` lápiz · `B` aerógrafo · `V` pincel · `C` acuarela · `E` borrador · `K` Kiltro · `A` / `S` pincel y borrador de selección · `L` lazo · `M` marco · `W` varita |
| Pincel y color | `0`–`9` densidad · `[` `]` o `Shift+Z` `Shift+X` tamaño · `X` intercambiar color · `-` transparente |
| Capas | Subir / bajar `Ctrl+[` `Ctrl+]`, al extremo con `Shift` · elegir la de arriba / abajo `Alt+[` `Alt+]` |
| Mover | 1 px `Ctrl+flechas` · vista `flechas` · zoom `PageUp` `PageDown` · Tono/saturación `Ctrl+U` |

Tu SAI2 usa WinTab, estabilizador 13 y recuperación de 72 horas. Después de un atajo con `Ctrl` ignora esa tecla 300 ms para que un trazo no mueva la capa; ya lo hacemos igual.

`Ctrl+D` deselecciona en SAI2 y hoy duplica en el collage. En un navegador, `Ctrl+N` y `Ctrl+W` normalmente los toma el propio navegador: hay que comprobarlo con la app instalada.

### Choques

Algunos chocan con los del collage (`Ctrl` + arrastrar, `Alt` + arrastrar). Cada módulo tendrá su propio mapa, y manda el de la capa activa.

## 4. Arquitectura

Es la meta. Hoy el motor y la página de pintura están juntos en `js/art/` y el collage sigue en `js/`.

```
js/core/      documento, árbol de capas, mosaicos, deshacer, guardado, vista
js/engine/    pinceles, relleno, selección, filtros (sin DOM)
js/compose/   modos de fusión, clipping, máscaras, efectos
js/art/       herramientas y paneles de ARTE
js/collage/   lo actual: recorte, papel rasgado, sombras, grupos
js/ui/        paneles, deslizadores, atajos, temas compartidos
```

- **Mosaicos.** Cada capa guarda sólo los bloques que tienen pintura. Un lienzo de 4000×4000 lleno pesa 128 MB por capa a 16 bits, así que no guardar lo vacío es indispensable.
- **Deshacer.** Hoy se guarda el documento completo por paso. Para pintura se guardan sólo los mosaicos modificados; ambos tipos de paso viven en el mismo historial.
- **Guardado.** Los mosaicos van al almacenamiento privado del navegador (OPFS), que permite escritura rápida desde un Worker. Se borra si se limpian los datos del sitio, así que también habrá un archivo de proyecto propio en disco.
- **Puentes entre módulos.** *Pintura → recorte*: el lazo de papel funciona sobre cualquier capa. *Collage → pintura*: rasterizar un collage o usarlo como base de clipping.

## 5. Lo que ya medí

Un toque de pincel que recoge color, mezcla y pinta a 16 bits, en JavaScript puro (Node 24, i5-13400):

| Tamaño | ms por toque | Velocidad máxima del trazo, usando medio segundo de cada segundo |
| --- | --- | --- |
| 30 px | 0.008 | 197 000 px/s |
| 100 px | 0.055 | 91 000 px/s |
| 500 px | 1.22 | 20 400 px/s |
| 1000 px | 4.85 | 10 300 px/s |

Con espaciado del 10 %. No incluye textura, bristle, simetría ni enviar el resultado a la pantalla: falta medirlo en la etapa 0. Si algún pincel no alcanza, ese cálculo se pasa a WebAssembly sin cambiar lo demás.

**Con la página real** (Chrome, lienzo de 1800×1800, trazo a 2500 px/s, motor + pantalla). A 60 Hz hay 16 ms por cuadro:

| Herramienta | Promedio | Peor cuadro |
| --- | --- | --- |
| Lápiz 60 px | 1.1 ms | 1.8 ms |
| Acuarela 120 px con textura | 4.9 ms | 5.6 ms |
| Borrador 200 px | 4.6 ms | 5.5 ms |
| Smudge 250 px | 6.8 ms | 10 ms |
| Sanar 130 px | 5.5 ms | 6.6 ms |
| Licuar 200 px | 5 ms | 9.5 ms |
| Dispersión 50 px | 0.2 ms | 0.7 ms |

Volver a dibujar el lienzo completo con una capa de Curvas tarda 130 ms: es lo siguiente por optimizar.

**Bibliotecas**

| Nombre | Licencia | Uso |
| --- | --- | --- |
| ag-psd | MIT | Leer y escribir PSD. Escribe sólo 8 bits por canal, y el texto es parcial |
| libmypaint | ISC | Referencia de cómo mezclar color |
| libsai | MIT | Referencia para leer `.sai` de Ver. 1; no menciona `.sai2` |
| Darkly | AGPL-3.0 | No usar: obligaría a publicar nuestro código con esa licencia, y sigue en beta |

## 6. Etapas

Cada una termina en algo que se puede usar.

0. **Prueba de sensación.** Un lienzo, un pincel con presión y tu tableta. Se mide el retraso de la pluma a la pantalla. *Si no se siente bien, se cambia el motor antes de construir encima.*
1. **Dibujar.** Capas normales, lápiz, aerógrafo, borrador, estabilizador, color, navegador, deshacer y guardado.
2. **Pinceles de SAI.** Pincel, acuarela, marcador, smudge, blur, binarios, dispersión, Effect Pen, formas y texturas propias.
3. **Capas y selección completas.** Carpetas, clipping, máscaras, modos, efectos, transformar, cubeta, filtros. Aquí el collage pasa a ser un tipo de capa.
4. **Línea, figuras y texto.**
5. **Reglas, perspectiva y simetría.**
6. **Archivos y organización.** PSD, `.sai`, explorador, varios lienzos, recuperación, gestor de recursos, atajos.

## 7. Riesgos y huecos

- **Retraso de la pluma.** Es el riesgo principal y sólo se resuelve probando con tu tableta (etapa 0).
- **Parecido de los pinceles.** Los manuales dicen qué hace cada parámetro, no su fórmula. Se ajustan comparando trazos iguales hechos en SAI2.
- **Fuentes.** El manual de SAI 1 que pude leer es una traducción de un sitio que no confirmé como oficial, casi no da rangos ni valores iniciales. Los datos marcados **H** e **I** sí vienen de los archivos de SAI2.
- **Varios núcleos.** Compartir memoria entre Workers puede exigir cabeceras del servidor que GitHub Pages no deja configurar (sin confirmar). El diseño no depende de eso.

## Fuentes

- Locales: `history.txt`, `sai2.ini` e `init/` de la instalación de SAI2 (2024-11-23).
- [Manual de SAI 1 (traducción)](https://en.saipainttool.com/manual/) · [Página de desarrollo de SAI2](https://www.systemax.jp/en/sai/devdept.html)
- [Krita: modos de fusión de SAI](https://krita-artists.org/t/feedback-wanted-paint-tool-sai-blend-modes-psd-compatibility-shine-fixes/144191) y [su implementación](https://invent.kde.org/graphics/krita/-/merge_requests/2495)
- [libsai](https://github.com/Wunkolo/libsai) · [ag-psd](https://github.com/Agamnentzar/ag-psd) · [libmypaint](https://github.com/mypaint/libmypaint) · [Darkly](https://docs.rs/crate/darkly/latest)
- [Lienzo de baja latencia](https://developer.chrome.com/blog/desynchronized) · [pointerrawupdate](https://developer.mozilla.org/en-US/docs/Web/API/Element/pointerrawupdate_event) · [OPFS](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) · [Caso pixiv Sketch](https://web.dev/case-studies/pixiv)
