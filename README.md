# Mis gastos

App instalable (PWA) para llevar el dinero del mes. React, TypeScript, Vite y Supabase.

## Requisitos

Node 24.15 o posterior de la serie 24.

## Puesta en marcha

1. `npm install`
2. Copia `.env.example` como `.env.local` y completa los valores.
3. `npm run dev`

## Probar en local, sin Supabase

Un servidor de prueba hace de Supabase en tu equipo, con las mismas migraciones y permisos. Los datos viven en memoria y se pierden al detenerlo.

En una terminal de PowerShell, arranca el servidor con datos inventados:

```powershell
$env:SEED = '1'
npm run dev:db
```

Para volver a arrancarlo vacío en la misma terminal, quita las variables antes: `Remove-Item Env:SEED` (y `Remove-Item Env:FAKE_NOW` si la usaste).

```powershell
Remove-Item Env:SEED
# Solo si usaste FAKE_NOW:
# Remove-Item Env:FAKE_NOW
```

Muestra el correo y la clave de la cuenta de prueba. Con `SEED=1`, "hoy" es el 20 de enero de 2027 a las 12:00 de Santo Domingo; `$env:FAKE_NOW` elige otro momento, por ejemplo `'2027-03-10T12:00:00-04:00'`.

En otra terminal, arranca la app apuntando a ese servidor (estas variables mandan sobre `.env.local` solo en esa terminal):

```powershell
$env:VITE_SUPABASE_URL = 'http://127.0.0.1:54330'
$env:VITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_local_test'
npm run dev
```

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run dev:db` | Servidor de prueba que hace de Supabase (puerto 54330) |
| `npm run build` | Compila en `dist/` (incluye `404.html` para GitHub Pages) |
| `npm run preview` | Sirve la compilación |
| `npm run typecheck` | Revisa los tipos |
| `npm test` | Todas las pruebas |
| `npm run test:app` | Pruebas de la app (jsdom) |
| `npm run test:db` | Pruebas de la base de datos (PGlite) |
| `npm run icons` | Regenera los iconos de `public/` |

## Publicar en GitHub Pages

El flujo `.github/workflows/deploy.yml` comprueba, compila y publica con cada cambio en `main`, o a mano desde la pestaña Actions. La ruta base sale del nombre del repositorio (`BASE_PATH`); en local es `/`.

1. Aplica en Supabase las migraciones pendientes de `supabase/migrations` **antes** de publicar código que las necesite, en orden y cada una en su propia transacción, que empiece así:

   ```sql
   begin;
   set local lock_timeout = '5s';
   -- contenido del archivo de la migración
   commit;
   ```

   Las claves foráneas hacia `auth.users` bloquean un momento los inicios de sesión, también los de la otra app que comparte el proyecto. Si no consigue el bloqueo en 5 segundos, la migración falla sin cambiar nada: vuelve a intentarlo más tarde.
2. En el repositorio, Settings > Pages > Source: **GitHub Actions**.
3. Las variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` del flujo son públicas. Nunca uses la clave secreta ni `service_role`.
4. En Supabase, Authentication > URL Configuration, añade la dirección publicada a Redirect URLs. El proyecto de Supabase se comparte con otra app: no cambies su Site URL.
