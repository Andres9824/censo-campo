# Servidor en vivo: Google Sheets + Apps Script

## Cómo queda armado

| Pieza | Dónde vive | Para qué sirve |
|---|---|---|
| App de campo | Cualquier hosting https (Cloudflare Pages, Netlify, GitHub Pages) | Los encuestadores la instalan en el celular; funciona sin señal |
| Hoja **Censo comunitario – datos** | Su Google Drive | Pestañas `encuestas` y `personas`; se llena en vivo |
| Carpeta **Censo comunitario - fotos** | Su Google Drive | Fotos de fachada |
| Script `Code.gs` | Dentro de la hoja | Recibe los envíos y valida al administrador |

## Perfiles

- **Administrador:** solo el usuario `admin`, con el PIN definido en `Code.gs` (`ADMIN_USUARIO` y `ADMIN_PIN`). Ese PIN vive solo en el script de su Google y no se publica en la app. El administrador puede:
  - ver el panel en vivo con todas las encuestas;
  - abrir la hoja;
  - enviar la app a los encuestadores;
  - llenar encuestas.
- **Encuestador:** elige "Encuestador/a" y escribe su nombre y apellido en mayúsculas, sin PIN. Puede entrar sin señal. Solo ve y levanta sus propias encuestas, y el servidor no le deja modificar las de otro.

## Instalación manual (si no se hace con clasp)

1. Cree una hoja en sheets.google.com y abra **Extensiones › Apps Script**.
2. Pegue `Code.gs` y, si quiere, cambie `ADMIN_PIN`.
3. Ejecute la función **autorizar** y acepte los permisos.
4. Pulse **Implementar › Nueva implementación › Aplicación web**, con **Ejecutar como: Yo** y **Acceso: Cualquier usuario**.
5. Copie la URL que termina en `/exec` y póngala en `app/data/config.js`, en `servidor`.

Si cambia `Code.gs` más adelante, use **Implementar › Administrar implementaciones › Editar › Versión nueva**. La URL no cambia.
