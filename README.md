# AsambleaApp

Aplicación Angular de votación que conserva las rutas y la identidad visual existentes. La interfaz es estática; PostgreSQL/Supabase es la fuente de verdad. No se despliega ni se cambia la base remota desde los scripts de este repositorio.

## Requisitos y desarrollo local

- Node.js 22.12+ y npm.
- Copia `.env.example` a `.env` y completa `SUPABASE_URL` y `SUPABASE_ANON_KEY` del proyecto de prueba. El valor `anon` es una clave pública; nunca uses `service_role`, la contraseña PostgreSQL ni credenciales reales en el frontend.
- Ejecuta `npm ci`, `npm start`, `npm run typecheck` y `npm test -- --watch=false`.
- `npm run build` genera la SPA en `dist/asamblea-app/browser`. Para E2E: `npm run test:e2e` (Playwright/Chromium, Supabase simulado).
- No hay script de lint configurado. `scripts/voting-load.js` requiere k6 instalado por separado y no debe apuntar a producción.

## Base de datos y primer administrador

La migración `supabase/migrations/202612050001_voting_security.sql` tuvo un intento reportado que falló con `42830`; el orden del índice requerido por la clave foránea ya está corregido localmente. No se verificó el estado remoto ni el rollback. Primero inspecciona el proyecto y confirma que no quedó ningún objeto parcial; luego prueba la migración en una instancia Supabase desechable con `supabase/tests/voting_integrity.sql`. No la vuelvas a ejecutar en producción sin respaldo, revisión del esquema, autorización y ensayo.

Tras aplicar en un proyecto autorizado, crea la cuenta del administrador en Supabase Auth y añade su UUID a `asamblea_private.app_admins` usando una sesión de base de datos administrativa. Ese alta no se hace desde el navegador. Los guardas de Angular y las RPC verifican esa lista. La autenticación actual es correo/contraseña; MFA y caducidad de sesión deben configurarse/verificarse en Supabase antes del evento.

La migración `202612050002_four_digit_codes.sql` cambia la aplicación para aceptar y emitir únicamente códigos de **4 cifras**. Los registros antiguos se conservan en la base, pero los códigos largos dejan de funcionar mientras esta migración esté activa. La migración `202612050003_count_active_codes.sql` hace que el porcentaje use solo códigos numéricos habilitados; sin ella, el resumen aún puede contar credenciales antiguas. Los códigos se guardan como hash SHA-256, no en claro. Un código de cuatro cifras tiene solo 10.000 combinaciones y puede adivinarse con facilidad; no es adecuado si se requiere resistencia a intentos dirigidos. El espacio es compartido entre asambleas y no se pueden emitir más de 10.000 códigos numéricos vigentes al mismo tiempo. Cada código da **un voto por pregunta** (no uno por asamblea), igual que el contrato anterior del frontend. Aplica las migraciones 001, 002 y 003 en ese orden antes de usar códigos nuevos; no ejecutes los rollbacks después de emitir códigos numéricos o registrar votos.

## Vercel

Configura `SUPABASE_URL`, `SUPABASE_ANON_KEY` y opcionalmente `SUMMARY_POLL_INTERVAL_MS` como variables de build, comando `npm run build` y salida `dist/asamblea-app/browser`. El código solo necesita la clave pública `anon`; el artefacto `runtime-config.js` se genera al compilar y se sirve sin caché. El QR usa la URL HTTPS del mismo dominio y no incluye códigos.

El proyecto incluye `vercel.json`, pero no se inspeccionó el panel de Vercel ni se confirmó el despliegue conectado. **No desplegar desde este trabajo.** Hobby permite únicamente uso personal o no comercial. La organización debe confirmar ese encaje con Vercel; si no aplica, revisar Cloudflare Pages para servir los mismos archivos estáticos, sin cambiar Supabase ni DNS hasta contar con autorización.

## Operación, pruebas y reversión

Lee [AUDITORIA_VOTACIONES.md](AUDITORIA_VOTACIONES.md) y [OPERACION_ASAMBLEA.md](OPERACION_ASAMBLEA.md). Revisa la imagen [diagrama-funcionamiento.svg](diagrama-funcionamiento.svg).

El rollback de la migración 001 está en `supabase/rollback/202612050001_restore_legacy_security.sql`; el de la 002 está en `supabase/rollback/202612050002_restore_long_codes.sql` y se detiene si hay códigos de cuatro cifras. El rollback de la 003 restaura el conteo anterior sin tocar credenciales ni papeletas. Prueba las rutas solo en un proyecto aislado. No borres ni reinicies papeletas para corregir errores.
