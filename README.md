# Trampantojo

**[Abrir la aplicación](https://davidlms.github.io/trampantojo/)**

Aplicación web para grabar con croma, cambiar el fondo y montar el vídeo en el propio dispositivo. Pensada para tablets Android modestas en centros educativos.

- **Grabar**: croma en directo, con fondo de imagen, vídeo o color. Guarda el original con el verde para poder afinarlo después.
- **Montar**: cortar, recortar, duplicar, ordenar, rótulos, música, encuadre y croma por clip.
- **Precisión de fotograma**: cada corte cae en un fotograma exacto, y la vista previa y la exportación muestran el mismo. El proyecto toma los fotogramas por segundo del primer vídeo (24, 25, 30, 50 o 60).
- **Exportar**: MP4 a 480p, 720p o 1080p.
- **IA opcional** con [fal.ai](https://fal.ai): crear fondos (imagen o vídeo) y recortar un clip. Cada docente usa su clave, que no se guarda.

La vista previa y la grabación proponen calidad según una prueba de rendimiento, y se pueden cambiar a mano.

[Guía de uso](https://davidlms.github.io/trampantojo/guia.html) · [Guion de la sesión de dos horas](SESION.md)

## Ponerla en marcha

Es una web estática, sin compilación ni dependencias que instalar. En local: `python3 -m http.server` y abrir `http://localhost:8000`. Fuera de `localhost` necesita HTTPS para usar la cámara; GitHub Pages sirve.

Necesita Chrome (o derivado) actualizado: usa WebGL2, WebCodecs, MediaRecorder e IndexedDB.

## Código

| Archivo | Qué hace |
|---|---|
| `js/keyer.js` | Shader de croma y detección del color |
| `js/app.js` | Interfaz, cámara y grabación |
| `js/player.js` | Reproducción del montaje |
| `js/export.js` | Exportación fotograma a fotograma |
| `js/media.js` | Importación, rótulos y fondos de ejemplo |
| `js/store.js` | Proyectos en IndexedDB |
| `js/bench.js` | Prueba de rendimiento |
| `js/ai.js` | Llamadas a fal.ai |

Al publicar cambios, sube el número de `C` en `sw.js` y añade ahí los archivos nuevos.

Pruebas: `sh tests/todo.sh` (necesita Chrome, Playwright global y ffmpeg).

## Licencia

Código: MIT. Incluye [Mediabunny](https://mediabunny.dev) y su codificador AAC (MPL-2.0; avisos en `vendor/`).
