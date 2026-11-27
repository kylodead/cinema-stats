# Montaje de Cinema Stats en GitHub (una sola vez, ~15 min)

## 1. Crear el repositorio
1. github.com → **New repository** → nombre `cinema-stats` → **Public** → *Create repository*.
2. En la página del repositorio vacío: **uploading an existing file**.
3. Arrastra TODO el contenido de la carpeta `cinema-stats-github` (no la carpeta en sí) → **Commit changes**.
   - En el Finder pulsa **Cmd + Mayús + .** para ver las carpetas ocultas y que se suba también `.github`.
   - Si `.github` no se sube: en el repositorio, **Add file → Create new file**, nombre `.github/workflows/actualizar.yml` y pega el contenido de `COPIA-workflow-actualizar.yml`.

## 2. La clave de TMDB
Repositorio → **Settings → Secrets and variables → Actions → New repository secret**
- Name: `TMDB_API_KEY`
- Secret: la clave de TMDB (la misma de `IMDB/imdb_birthday.py`, línea `TMDB_API_KEY = "…"`).

## 3. Activar la web
Repositorio → **Settings → Pages** → *Source*: **GitHub Actions**.

## 4. Primera actualización
Repositorio → **Actions** → «Actualizar Cinema Stats» → **Run workflow**.
La primera vez tarda ~5-10 min (aprovecha los datos de la versión de Netlify). Cuando salga en verde:
👉 **https://kylodead.github.io/cinema-stats/** → en el iPhone, Safari → Compartir → Añadir a pantalla de inicio.

## 5. El marcador
1. GitHub → tu foto → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - Nombre: `Cinema Stats marcador` · Caducidad: la más larga (o sin caducidad).
   - *Repository access*: **Only select repositories** → `cinema-stats`.
   - *Permissions → Repository permissions → Contents*: **Read and write**.
   - Generar y copiar (empieza por `github_pat_`).
2. Abre `Instalar marcador.html` (doble clic), pega el token → **Crear marcador** → arrastra el botón a favoritos.

## Para cambios futuros
Cualquier fichero que cambies (o que te prepare Claude) se sube al repositorio desde la web de GitHub
(**Add file → Upload files**, o editar con el lápiz) y se publica solo. Sin límites ni créditos.
