---
name: ajustar-orilla-mapa
description: Ajusta una barra de cambio costero de cualquier municipio del mapa de Colectivo Playa cuando el usuario marca con un punto rojo la orilla en una foto de 2025. Usa la referencia de 2011, registra la evidencia y verifica la comparación en el visor local.
---

# Ajustar orilla del mapa

Aplica el ajuste a la marca de orilla de 2025. La comparación municipal usa únicamente 2011 como referencia fija y 2025 como año de resultado. Para mover el punto de referencia en una captura de 2011, usa `$cambio-de-punto-de-referencia`.

## Ubicar la marca y la imagen

- Identifica el municipio, el perfil, el centro del punto rojo y la fecha de adquisición y edición en ese punto. El buscador de revisión puede conservar el perfil de una búsqueda anterior. Contrasta su ID con el sitio de la marca y la malla del municipio. Los círculos que indican obras pertenecen a otra capa.
- Usa el encuadre, el zoom y las coordenadas del visor si coinciden con la captura. Si hay un recorte o cambió la escala, registra la captura usando rasgos fijos bien separados y verifica la alineación con otro rasgo. Guarda el centro de la marca en WGS84 como `[longitud, latitud]`, con la incertidumbre de posición. Si falta información para distinguir el perfil o georreferenciar la marca, pide el dato mínimo que resuelva la duda.
- Confirma la fecha de adquisición y la cobertura de la edición en ambos cruces. En mosaicos, revisa la huella local de cada toma. La fecha que muestra el centro del visor puede pertenecer a otra toma.

## Ajustar la comparación

- Consulta `public/data/municipalities/<slug>/` y la integración activa en `components/explorer.tsx`. Conserva el anclaje de 2011 ya revisado para el perfil. Si falta un cruce verificable en 2011, registra la comparación de 2025 como pendiente. Si hace falta leer el cruce histórico, sigue el eje con que se compara ese municipio. En el flujo vertical de Progreso, busca el cruce de 2011 en la longitud de la marca reciente cuando esa comparación aún carezca de una referencia revisada.
- Lee el contacto entre el agua conectada al mar y la arena continua, incluida la húmeda. Usa el contexto para distinguir espuma, sombras, sargazo, obras y uniones de imágenes. La punta reciente debe coincidir con el centro de la marca. Si la pareja es incompatible con el eje, la cobertura o una referencia todavía incierta, registra el cruce pendiente con el motivo.
- Actualiza el registro de revisión que consume el visor para esa pareja de perfil y edición. Para registros municipales, sigue la estructura de Sinanché o Telchac Puerto y reutiliza `lib/municipal-reference-review.ts`. Si el municipio aún carece de un registro, añade solo las entradas sustentadas y conéctalas a su ruta. Para Progreso, consulta el [ejemplo técnico](references/progreso.md).
- Usa la misma geometría para la barra, la distancia, el sentido hacia tierra o agua y la ficha. Conserva el eje, la malla nominal de 100 m y los perfiles ajenos a la marca. Actualiza las separaciones que dependan del perfil corregido. Usa el tratamiento del visor para marcas coincidentes y cambios menores a 1 m. Registra las fechas, ediciones, coordenadas anteriores y nuevas, incertidumbre y motivo de cualquier dato pendiente.

## Verificar en el visor

Usa la vista local del repositorio. En esta copia, `corepack pnpm dev` sirve `/municipio/<slug>/?review=1` en el puerto 4173. Si el municipio aún carece de acceso en desarrollo, habilítalo ahí para poder revisar la marca. Alterna 2011 y 2025 sin mover el encuadre. Comprueba el extremo histórico, el extremo marcado, la ficha y el alcance por edición. Si cambias lógica, ejecuta las pruebas de geometría, fechas y alcance que correspondan. Informa el perfil, la pareja de tomas y el resultado observado. Publica solo cuando el usuario lo solicite.
