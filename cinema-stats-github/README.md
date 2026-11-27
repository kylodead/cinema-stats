# 🎬 Cinema Stats (GitHub)

Todo vive en un repositorio de GitHub: la web (GitHub Pages), los datos y la actualización (GitHub Actions).
Publicar es gratis e ilimitado: cualquier cambio que subas al repositorio se publica solo en 2-3 minutos.

## Cómo llegan tus valoraciones
- **Marcador «Enviar a Cinema Stats»** (lo normal): abres tu página de valoraciones de IMDb y lo pulsas. Envía tus 250 últimas valoraciones al repositorio y la web se actualiza en 2-3 minutos. Funciona en el Mac y en el iPhone.
- **CSV** (opcional, de respaldo): si subes el CSV a `kylodead/myfilmfest/data/ratings.csv`, se recoge cada día a las 06:17.
- IMDb bloquea las consultas automáticas desde servidores, así que no se le pregunta directamente.

## Qué hay en cada carpeta
| Carpeta | Qué es |
|---|---|
| `public/` | La web app |
| `scripts/` | El proceso que prepara los datos (`build.mjs`, `core.mjs`) |
| `.github/workflows/actualizar.yml` | La automatización (al recibir datos, al cambiar código y cada día) |
| `store/` | Caché de valoraciones y fichas (la escribe el proceso solo) |
| `inbox/` | Donde deja los datos el marcador (se vacía sola) |
| `Instalar marcador.html` | Crea el marcador con tu token |

## Montaje (una sola vez)
Ver los pasos en la conversación con Claude o en `PASOS.md`.
