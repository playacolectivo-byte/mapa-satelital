---
name: cambio-de-punto-de-referencia
description: Mueve el punto de referencia de 2011 de un perfil de cualquier municipio del mapa de Colectivo Playa al centro de un punto rojo marcado en una captura de 2011. Revisa la comparación de 2025 que parte del punto corregido y verifica el anclaje en el visor local.
---

# Cambio de punto de referencia

Usa este flujo cuando el usuario marque en la foto de **2011** dónde debe quedar el punto blanco del perfil. La única comparación del visor municipal es 2025. Una marca de orilla en una foto de 2025 corresponde a `$ajustar-orilla-mapa`.

## Fijar la posición de 2011

1. Identifica el municipio, el ID del perfil, la fecha de adquisición y la edición visibles en el sitio de la marca. Usa la posición del perfil, el panel de revisión y la cobertura de la toma para confirmar la correspondencia. Si dos perfiles son plausibles, pide el ID o un enlace al encuadre.
2. Georreferencia el centro del punto rojo en WGS84, en orden `[longitud, latitud]`. Usa el encuadre original o alinea calles, edificios y otros controles fijos si la captura está recortada o redimensionada. Comprueba la alineación con un rasgo independiente. Si la captura carece de controles suficientes, pide el enlace del visor, las coordenadas de la marca o una captura más amplia.
3. Usa ambas coordenadas del centro rojo como nuevo origen. Registra la posición previa, la marca, la edición, la fecha, el método de registro y su incertidumbre. Si el punto ya coincide con el registro vigente, verifica la coincidencia en el visor.

## Conectar la referencia y revisar sus barras

- Localiza el registro activo del municipio en `public/data/municipalities/<slug>/` y su integración en `components/explorer.tsx`. Para el flujo municipal, usa los registros `reference-2011-*.json` de Sinanché o Telchac Puerto como referencia de estructura. En el perfil editado, guarda la marca como `fixed` y como `axis.comparison_origin`. Conserva el origen nominal, la malla de 100 m y la orientación hacia el mar que corresponda al tramo. Registra el desplazamiento lateral cuando aplique. Un municipio que inicia su revisión puede usar un registro solo de referencias conectado con `lib/municipal-reference-review.ts`.
- En municipios con una ruta específica, como Progreso, revisa qué capa determina el punto visible de 2011 y el inicio de las barras. Conecta la referencia a esa ruta y conserva su alcance por perfil y edición.
- Revisa las comparaciones de 2025 que partían del punto anterior. Si la foto de 2025 respalda un cruce con el nuevo origen y su eje, actualiza la coordenada de referencia y el eje de su registro, revisa el extremo reciente y vuelve a calcular la distancia, el sentido, la ficha y las separaciones afectadas. Cuando falte ese respaldo, deja la comparación pendiente y registra el motivo. Conserva las observaciones anteriores como evidencia y mantén cualquier guía con el estado que le corresponda.

## Verificar en el visor

Abre `/municipio/<slug>/?review=1` en la vista local del repositorio. Busca el perfil y comprueba en 2011 que el punto blanco coincida con la marca, incluso si cambió de longitud. Alterna a 2025 con el mismo encuadre y confirma que la barra parta de la nueva referencia o que conste como pendiente. Comprueba también un perfil vecino y el alcance de la edición de 2011. Informa el perfil, el punto anterior y el nuevo, y qué comparaciones requieren otra lectura. Publica solo cuando el usuario lo solicite.
