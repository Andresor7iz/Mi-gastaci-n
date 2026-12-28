# Mi gastación

App para registrar tus gastos por **ciclos de pago**, en pesos colombianos (COP). Se instala en el iPhone desde Safari y se sincroniza con Google Sheets.

- **Cada pago abre un ciclo nuevo.** Tocas **💰 Me pagaron**, escribes el saldo con el que arrancas ese día, y desde ahí se descuentan los gastos hasta el siguiente pago.
- **Deudas:** tus compromisos de cada mes, con su cuota y su día de pago. La app muestra cuáles vencen pronto y cuáles ya pagaste en este ciclo. Con **Pagar** el pago se registra como gasto del ciclo. Lo que dejas para el otro pago no se descuenta.
- **Gráficos:** los últimos 6 ciclos, con deudas y otros gastos comparados con el saldo inicial.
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

La hoja tendrá las pestañas **Resumen** (una fila por ciclo de pago, para que la leas tú), **Gastos**, **Ciclos**, **Deudas** y **Bolsillos**. No borres las columnas `id`, `updatedAt` ni `deleted`, porque la app las usa para sincronizar. Los registros que borras en la app quedan marcados con `deleted = TRUE`.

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

## Actualizar el código de Google (cuando cambia Code.gs)

1. En la hoja, ve a **Extensiones → Apps Script**, borra todo el código y pega el nuevo `apps-script/Code.gs`. Guarda.
2. Haz clic en **Implementar → Gestionar implementaciones**, luego en el lápiz ✏️, y en **Versión** elige **Nueva versión**. Haz clic en **Implementar**.
3. La URL `/exec` no cambia.

## Uso diario

- **💰 Me pagaron:** el día que te pagan, empieza un ciclo nuevo con tu saldo de ese día.
- **💵 Me entró dinero** suma un ingreso extra al saldo del ciclo (por ejemplo, plata que te debían). Se ve en verde; los gastos, en rojo.
- **＋** agrega un gasto: monto, fecha (por defecto hoy) y descripción (se guarda en MAYÚSCULAS). Hay botones rápidos de +5 mil, +10 mil, etc. Con **Enter** se guarda.
- **🐷 Bolsillos:** aparta dinero para ahorrar. Lo que apartas sale del **Disponible** pero no cuenta como gasto. Debajo del disponible ves cuánto tienes en bolsillos y el **Total** (disponible + bolsillos). Con **Sacar**, el dinero vuelve al disponible. Toca el nombre de un bolsillo para cambiarlo. Con el botón 🗑 lo eliminas: su dinero se borra (no vuelve al disponible) y deja de contarse en bolsillos. Cuando te paguen, escribe tu saldo **sin contar** lo que está en bolsillos.
- Si tocas un gasto, puedes editarlo o eliminarlo. Si tocas **Saldo inicial**, puedes corregir el ciclo.
- **↶ Deshacer:** si te equivocas al agregar, editar o eliminar un gasto, ciclo, deuda o bolsillo, toca «Deshacer» en el aviso de abajo o el botón ↶ de arriba. Se pueden deshacer las últimas 20 acciones, una por una (en el PC también con Ctrl+Z).
- Con las flechas **‹ ›** ves los ciclos anteriores. Si tocas la fecha, vuelves al actual.
- En **Deudas**, toca **Pagar** cuando pagues una. Al tocar la deuda puedes editar su cuota o su día, o marcarla como terminada.
- El indicador de arriba a la derecha muestra el estado de la sincronización: verde es sincronizado, naranja es pendiente y rojo es error.
- En **Ajustes → Respaldo** puedes exportar a CSV para Excel o guardar un respaldo completo.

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
