# Ejemplo de Progreso

Este caso documenta una comparación vertical entre **2011-08-01, Esri 11019** y **2025-02-13, Esri 22252**. Confirma la toma de cada punto antes de aplicar sus datos.

- `components/explorer.tsx` llama a `applyMarkedShorelineReview` en `lib/marked-shoreline-review.ts`. La ruta limita las correcciones por perfil y edición y usa `coastalLocalVector` de `lib/coastal-100m-grid.ts` para el componente norte–sur. En este tramo, el mar queda al norte.
- La tabla de esta pareja de imágenes es `lib/generated/progreso-puntas-marcadas-20261123.json`. Registra el centro del punto rojo como `tip: [longitud, latitud]` y el cruce de 2011 en esa longitud como `referenceLatitude2011`. Usa `supplemental: true` para un perfil existente que falta en la malla del visor y cuenta con comparación respaldada por las capas de ambas fotos.
- La prueba de referencia cubre `SC-251-0-0` a `SC-251-0-5`. De oeste a este muestra 4.4 m hacia el agua, 8.3 m hacia el agua, marcas coincidentes, 1.9 m hacia tierra, 5.3 m hacia tierra y menos de 1 m hacia el agua. Si el usuario corrige uno de esos perfiles, contrasta su resultado con los puntos nuevos y usa los demás como control.
