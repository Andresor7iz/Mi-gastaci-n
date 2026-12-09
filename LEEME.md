# Mi gastación

App para registrar gastos quincenales en pesos colombianos (COP). Se instala en el iPhone desde Safari y se sincroniza con Google Sheets.

- Las quincenas van del 1 al 15 y del 16 a fin de mes.
- Todos los gastos van en una sola lista, sin categorías.
- El ingreso de cada quincena lo anotas tú (toca "Ingreso").
- Los gastos fijos se agregan solos al inicio de su quincena.
- Los gráficos muestran las últimas 6 quincenas (fijos frente a otros gastos, comparados con el ingreso).
- Funciona sin internet y sincroniza cuando vuelve la conexión.

---

## Paso 1 · Crear la hoja de Google Sheets (unos 3 minutos, desde el PC)

1. Abre <https://sheets.new> y ponle a la hoja un nombre, por ejemplo **Mi gastación**.
2. Ve al menú **Extensiones → Apps Script**.
3. Borra todo el código que aparece y pega el contenido de [`apps-script/Code.gs`](apps-script/Code.gs). Guarda con el ícono 💾.
4. Arriba a la derecha, haz clic en **Implementar → Nueva implementación**.
   - En el engranaje ⚙ elige **Aplicación web**.
   - En **Ejecutar como** elige **Yo**.
   - En **Usuarios con acceso** elige **Cualquiera** (no "Solo yo" ni "Cualquier persona que tenga una Cuenta de Google"). Esto es necesario para que el iPhone pueda escribir sin iniciar sesión. Solo puede usarlo quien conozca la URL secreta.
   - Haz clic en **Implementar**, luego en **Autorizar acceso**, elige tu cuenta, entra en **Configuración avanzada → Ir a … (no seguro)** y haz clic en **Permitir**. Google muestra esa advertencia porque el script es tuyo y no está verificado por Google.
5. Copia la **URL de la aplicación web**, la que termina en `/exec`. La necesitarás en el paso 3.

> No compartas esa URL: quien la tenga puede leer y escribir en tus gastos.
>
> Si algún día cambias el código del script, haz **Implementar → Gestionar implementaciones → ✏️ → Versión: Nueva versión**. Así la URL sigue siendo la misma.

La hoja tendrá las pestañas **Resumen** (una fila por quincena, para que la leas tú), **Gastos**, **Ingresos** y **Fijos**. No borres las columnas `id`, `updatedAt` ni `deleted`, porque la app las usa para sincronizar. Los registros que borras en la app quedan marcados con `deleted = TRUE`.

## Paso 2 · Publicar la app en GitHub Pages (gratis)

1. En GitHub, crea un repositorio nuevo, por ejemplo `gastos-quincena`. Para que Pages sea gratis tiene que ser **público**. En el código no hay ningún dato tuyo: la URL de Google se guarda solo en tu teléfono.
2. Sube los archivos de esta carpeta, ya sea con "Add file → Upload files" o con git.
3. En el repositorio entra a **Settings → Pages**, en **Source** elige **Deploy from a branch**, y en **Branch** elige `main` y la carpeta `/ (root)`. Guarda.
4. Después de 1 o 2 minutos, la app estará en `https://TU-USUARIO.github.io/gastos-quincena/`.

## Paso 3 · Instalar en el iPhone

1. Abre esa dirección en **Safari**. Tiene que ser Safari, no Chrome.
2. Toca el botón **Compartir** (el cuadrado con la flecha) y luego **Añadir a pantalla de inicio**, y después **Añadir**.
3. Abre la app desde el nuevo ícono **Mi gastación**.
4. Ve a **Ajustes**, pega la URL `/exec` del paso 1 y toca **Guardar y probar**. Debe aparecer "Sincronizado con Google Sheets ✓".

## Uso diario

- **＋** agrega un gasto: monto, fecha (por defecto hoy) y una descripción opcional.
- Si tocas un gasto, puedes editarlo o eliminarlo.
- **Ingreso** sirve para anotar lo que recibiste en esa quincena.
- Con las flechas **‹ ›** ves las quincenas anteriores. Si tocas la fecha, vuelves a la actual.
- En la pestaña **Fijos** anotas el arriendo, los servicios, las suscripciones, etc., y la quincena en que se pagan (1ª, 2ª o ambas).
- El indicador de arriba a la derecha muestra el estado de la sincronización: verde es sincronizado, naranja es pendiente y rojo es error.
- En **Ajustes → Respaldo** puedes exportar los gastos a CSV para Excel o guardar un respaldo completo.

## Actualizar la app

Si modificas `app.js`, `effects.js`, `styles.css` o `index.html`, cambia también `VERSION` en `sw.js`, por ejemplo `gq-v5`, y sube los cambios. El iPhone toma la nueva versión al abrir la app con internet.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html`, `styles.css`, `app.js` | La app |
| `effects.js` | Efectos visuales: parallax, ondas al tocar, partículas, vibración y números animados |
| `sw.js`, `manifest.webmanifest`, `icons/` | Instalación en el iPhone y uso sin internet |
| `apps-script/Code.gs` | Código para pegar en Google Sheets (no lo usa la página) |
| `tools/make-icons.js` | Genera los íconos (`node tools/make-icons.js`) |
