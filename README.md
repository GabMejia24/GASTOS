# Mis gastos

App instalable (PWA) para llevar el dinero del mes. React, TypeScript, Vite y Supabase.

## Requisitos

Node 24.15 o posterior de la serie 24.

## Puesta en marcha

1. `npm install`
2. Copia `.env.example` como `.env.local` y completa los valores.
3. `npm run dev`

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Compila en `dist/` (incluye `404.html` para GitHub Pages) |
| `npm run preview` | Sirve la compilación |
| `npm run typecheck` | Revisa los tipos |
| `npm test` | Todas las pruebas |
| `npm run test:app` | Pruebas de la app (jsdom) |
| `npm run test:db` | Pruebas de la base de datos (PGlite) |
| `npm run icons` | Regenera los iconos de `public/` |

## Publicar en GitHub Pages

El flujo `.github/workflows/deploy.yml` comprueba, compila y publica con cada cambio en `main`, o a mano desde la pestaña Actions. La ruta base sale del nombre del repositorio (`BASE_PATH`); en local es `/`.

1. En el repositorio, Settings > Pages > Source: **GitHub Actions**.
2. Las variables `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` del flujo son públicas. Nunca uses la clave secreta ni `service_role`.
3. En Supabase, Authentication > URL Configuration, añade la dirección publicada a Redirect URLs. El proyecto de Supabase se comparte con otra app: no cambies su Site URL.
