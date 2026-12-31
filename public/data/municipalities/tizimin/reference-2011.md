# Tizimín · revisión de la referencia de 2011

El archivo `reference-2011.json` se utiliza en el recorrido municipal de revisión (`?review=1&year=2011`). La vista anterior y las capturas originales se conservan como evidencia. Las ubicaciones son interpretaciones de la línea de agua visible. No se hizo una corrección de marea ni una verificación de campo.

## Trazado

Se ordenaron los 364 perfiles de playa por longitud y se separaron los dos lados de la entrada del puerto de El Cuyo. Se ajustó un trazado continuo en cada playa, con controles visuales en las franjas de arena húmeda, las rompientes y los cambios de mosaico. Sobre la edición 11019 de Esri Wayback a nivel nativo 17, se buscaron transiciones locales de luminosidad y tono entre el agua y la arena en bandas transversales. Se suavizaron a lo largo de la playa para reducir la influencia de olas aisladas. El trazado se muestreó desde el puerto hacia los dos extremos, resolviendo la siguiente intersección del borde a 100 m de la estación precedente con la métrica elipsoidal local WGS84 del visor. Hay 190 intervalos al oeste y 172 al este. El espacio entre las escolleras no cuenta como playa.

Las posiciones están en longitud y latitud WGS84. Cada registro conserva el perfil, el origen cartográfico (`nominal`), la referencia previa (`previous`), el nuevo punto (`fixed`) y el eje norte del visor (`axis`). El ID indica el orden de la estación. El remuestreo puede desplazarla también a lo largo de la playa. Los 100 m son distancias entre estaciones, independientes de la precisión de la interpretación de la orilla.

## Evidencia y límites

* La fecha `date` corresponde al fondo de alta resolución en la coordenada corregida, según los polígonos del nivel 6 de [Esri Wayback](https://metadata.maptiles.arcgis.com/arcgis/rest/services/World_Imagery_Metadata_2014_r17/MapServer/6). En 74 estaciones procede de WorldView-1 del 7 de mayo de 2011, pancromática. No consta una precisión horizontal fiable para esta toma.
* Las otras 290 son aproximaciones. Se usó el borde de detalle WorldView-2 del 14 o 16 de noviembre o 25 de diciembre de 2010 (precisión indicada de 10.2 m) como guía espacial. Se contrastó con 14 escenas de 2011 de [Landsat Collection 2 Level-2](https://planetarycomputer.microsoft.com/dataset/landsat-c2-l2), ruta 019, fila 045. Los 30 m de píxel limitan el detalle y no constituyen un error estadístico. No existe confirmación de detalle de 2011 para estos 290 perfiles.
* En los perfiles SC-9-0-147 a 154 y SC-9-0-176 a 181, `cloud` indica nubosidad. Se interpoló entre los lados visibles del tramo, ajustando la posición con la mediana suavizada de las transiciones de Landsat respecto a los controles vecinos. Son los puntos de menor confianza.
* Cada par de `checks` contiene el índice desde cero en `landsat_scenes` y la separación norte-sur en metros del gradiente infrarrojo respecto a la referencia, positiva hacia el norte. Se empleó la caída máxima hacia el mar de SWIR1 + 0.4 × (NIR − verde) con reflectancias de superficie y un filtro gaussiano de 8 m. Se descartaron perfiles con banderas de calidad en los 52 m a cada lado (bits 0 a 5 de QA_PIXEL), sin contraste tierra-agua o sin transición dentro de 45 m. Estos controles son locales y no prueban exactitud subpíxel.

## Comparación

Las 339 marcas recientes originales se conservan en sus dos archivos. Al cambiar la longitud de una estación, la revisión solo dibuja una guía interpolada entre dos marcas que encierran su nuevo eje, en el mismo tramo y fecha, a un máximo de 135 m entre ellas. Se comprobó la fecha del mosaico 26334 en los dos controles, el origen y el cruce para los niveles de metadatos 5 y 6. Si no hay cobertura compatible, `guide` queda en null y no se asigna diferencia de playa. Las guías requieren una lectura nueva antes de considerarlas mediciones.

## Visualización a color

En el mapa de Tizimín, el detalle de la edición 11019 (nivel nativo 17) conserva la luminancia de WorldView-1 y recibe color orientativo de Landsat. La cuadrícula de apoyo usa las medianas de reflectancia roja, verde, azul e infrarroja cercana de 15 escenas Landsat 5 y 7 de 2011. Se excluyeron los píxeles con banderas de calidad. En 18 de 45 056 celdas sin datos se tomó el color válido más cercano. El archivo binario almacena 256 × 176 celdas de cuatro bandas en bytes, con escala 0.002 por unidad. Se regenera con `scripts/tizimin_landsat_color.py`.

El visor interpola las bandas de apoyo para estimar los tonos de agua, vegetación y arena. Aplica el color en las zonas pancromáticas y corrige el sangrado de color en la junta del mosaico. Los tonos son una ayuda visual y no corresponden a una adquisición RGB simultánea. El cálculo de posiciones sigue usando la toma original.

## Vista previa local

En otra computadora, el visor consulta Wayback y aplica el color de Landsat con la cuadrícula incluida en el repositorio. La carga local y el suavizado de las uniones entre tomas requieren preparar la caché de esa computadora.

Desde la raíz del proyecto, ejecuta `node scripts/tizimin-preview.mjs` con Node 24 y Sharp. El script busca los archivos de trabajo de la edición 11019 en `work/tizimin/11019-{z}-{y}-{x}.jpg`. Si falta alguno, genera la lista `work/tizimin/missing.json` con el orden edición, nivel, fila y columna. Una vez disponibles los archivos, vuelve a ejecutar el script y reinicia el servidor local de Vite con `vite.public.config.ts`.

La vista previa usa ocho niveles de zoom derivados del nivel 17 en la costa. La transición hacia el fondo regional empieza a unos 350 m de las estaciones. Las imágenes de Esri y la caché de trabajo permanecen en `work/`, fuera del repositorio y de la compilación pública.
