# Pruebas del sistema de votación anónima

## Alcance y protección de datos

`voting-load.js` usa la URL de la aplicación y los endpoints reales `/api/voter-context` y `/api/submit-vote`. En Vercel, esos endpoints llaman las RPC transaccionales de Supabase desde el servidor con `SUPABASE_SERVICE_ROLE_KEY`; k6 no simula las respuestas de la base. Playwright tiene dos grupos: `voting.spec.ts` prueba estados de interfaz con respuestas controladas; `real-voting.spec.ts` recorre la aplicación y la base aislada sin interceptar esas APIs.

Los scripts de carga rechazan destinos distintos de loopback local o de un host Vercel y project ref aislados confirmados. No uses cuentas, claves, URL ni datos de producción. Los manifiestos y resultados quedan en `.load-test-artifacts/`, excluido de Git. Las preguntas y asambleas generadas son sintéticas; no hay una tarea de borrado automático.

La identidad usa una cookie aleatoria firmada por el servidor, con vigencia de siete días, `HttpOnly`, `SameSite=Lax` y `Secure` bajo HTTPS. La base guarda un hash ligado a la asamblea, no el UUID crudo; la tabla de participación no contiene la opción y la papeleta no contiene la identidad. Borrar la cookie, usar otro navegador o dispositivo permite obtener otra identidad. Esto limita votos accidentales repetidos dentro de una cookie, pero no garantiza un voto por persona física. No se usan huellas de dispositivo ni bloqueos por IP.

## Requisitos locales

En esta sesión Docker Desktop estaba instalado, pero Docker no pudo abrir su motor por un error de permisos. Por eso todavía no hay resultados de carga de Vercel Functions, Supabase/Postgres ni de escritura de votos. Cuando Docker esté disponible, usa solo el stack local:

```powershell
$env:SUPABASE_TELEMETRY_DISABLED = '1'
$env:SUPABASE_NO_UPDATE_NOTIFIER = '1'
npm.cmd exec -- supabase start
npm.cmd exec -- supabase status
npm.cmd exec -- supabase db reset
```

`db reset` reconstruye solo la base local. No uses `--linked` ni `--remote`. El esquema base `20261204000000_local_test_schema.sql` es sintético para bases vacías; no lo apliques a una base que ya tenga datos.

En Supabase Studio local (`http://127.0.0.1:54323`), crea un usuario administrador de pruebas. Después de las migraciones, agrega su UUID a la lista admin desde el SQL Editor local:

```sql
INSERT INTO asamblea_private.app_admins(user_id)
SELECT id FROM auth.users WHERE email = 'admin-pruebas@local.test'
ON CONFLICT (user_id) DO NOTHING;
```

En PowerShell, configura credenciales locales. Copia el `service_role key` de `supabase status` solo en la variable de servidor. Genera una clave de cookie nueva para pruebas y mantenla igual mientras dure cada ejecución:

```powershell
$env:ASAMBLEA_LOAD_APPROVAL = 'LOCAL_ISOLATED_STACK_ONLY'
$env:ASAMBLEA_ISOLATED_PROJECT_REF = 'local'
$env:SUPABASE_URL = 'http://127.0.0.1:54321'
$env:SUPABASE_ANON_KEY = '<anon key de supabase status>'
$env:SUPABASE_SERVICE_ROLE_KEY = '<service_role key de supabase status>'
$env:VOTER_COOKIE_SECRET = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
$env:LOAD_TEST_ADMIN_EMAIL = 'admin-pruebas@local.test'
$env:LOAD_TEST_ADMIN_PASSWORD = '<contraseña local de prueba>'
npm.cmd run load:fixtures
```

El fixture crea una asamblea y preguntas sintéticas independientes. No crea códigos ni identidades por adelantado: cada participante de la prueba recibe su identidad desde `/api/voter-context`.

## Pruebas de interfaz y API

Las pruebas unitarias de las funciones Node verifican la firma y atributos de cookie, rechazo de origen externo y validación de solicitudes. No sustituyen una prueba de base de datos.

```powershell
npm.cmd run test:api
npm.cmd run test
npm.cmd run test:e2e:mobile
```

Para la prueba móvil con base real local, compila el build y arranca el servidor local que incluye los handlers `/api`:

```powershell
$env:ASAMBLEA_IGNORE_ENV_FILE = '1'
$env:SUPABASE_URL = 'http://127.0.0.1:54321'
$env:SUPABASE_ANON_KEY = '<anon key local>'
npm.cmd run build
$env:SUPABASE_SERVICE_ROLE_KEY = '<service_role key local>'
$env:VOTER_COOKIE_SECRET = '<la misma clave aleatoria de esta ejecución>'
npm.cmd run load:serve
```

Deja esa terminal abierta. En una segunda terminal con las mismas variables locales:

```powershell
$env:E2E_REAL_APPROVAL = 'LOCAL_ISOLATED_STACK_ONLY'
$env:E2E_BASE_URL = 'http://127.0.0.1:4300'
$env:E2E_SUPABASE_URL = $env:SUPABASE_URL
$env:ASAMBLEA_ISOLATED_PROJECT_REF = 'local'
$env:LOAD_TEST_ADMIN_EMAIL = 'admin-pruebas@local.test'
$env:LOAD_TEST_ADMIN_PASSWORD = '<contraseña local de prueba>'
npm.cmd run load:activate -- playwright
npm.cmd run test:e2e:real
```

Esta prueba usa el fixture `playwright`. Comprueba la cookie real, voto, recarga con la misma identidad, respuesta administrativa y las limitaciones al borrar la cookie o usar otro perfil. Los votos extra de esas dos últimas comprobaciones se escriben solamente en la pregunta sintética aislada.

La prueba SQL transaccional `supabase/tests/voting_integrity.sql` verifica rechazos, idempotencia, ronda siguiente, límite por cookie, cierre de asamblea, separación de papeleta y permisos. Ejecútala en Supabase Studio **local** después de aplicar todas las migraciones. Las carreras simultáneas requieren la prueba k6.

## Pruebas de k6

Grafana k6 debe estar instalado en la computadora generadora; `npm run load:k6` registra CPU y memoria del proceso k6. Compila y sirve el build local siguiendo el bloque anterior. En otra terminal:

```powershell
$env:ASAMBLEA_WEB_LOAD_APPROVAL = 'LOCAL_TEST_APP_ONLY'
$env:ASAMBLEA_AUTHORIZED_WEB_HOST = '127.0.0.1:4300'
$env:K6_WEB_URL = "http://127.0.0.1:4300/attendee?assembly=$((Get-Content .load-test-artifacts/fixtures.json | ConvertFrom-Json).assemblyId)"
$env:K6_FIXTURES_FILE = '../.load-test-artifacts/fixtures.json' # ruta relativa a scripts/voting-load.js
$env:K6_DUPLICATE_MODE = 'none'

foreach ($size in @(50, 100, 250, 500, 750, 1000)) {
  $env:K6_QUESTION_KEY = "users_$size"
  $env:K6_USERS = "$size"
  $env:K6_SEND_MODE = 'flow'
  $env:K6_PROFILE_SECONDS = '0'
  npm.cmd run load:activate -- $env:K6_QUESTION_KEY
  if ($LASTEXITCODE -ne 0) { throw "No se pudo activar $env:K6_QUESTION_KEY" }
  npm.cmd run load:k6 -- run scripts/voting-load.js
  if ($LASTEXITCODE -ne 0) { throw "Falló k6 para $env:K6_QUESTION_KEY" }
  npm.cmd run load:reconcile
  if ($LASTEXITCODE -ne 0) { throw "Falló la conciliación de $env:K6_QUESTION_KEY" }
}
```

Cada VU abre la ruta Angular, descarga el shell, assets y chunk diferido, consulta contexto para obtener cookie propia y emite un voto. La prueba `burst_500` prepara 500 cookies distintas con 500 solicitudes de contexto en paralelo y luego arranca 500 envíos de voto dentro de una ventana de un segundo. Los votos se concilian después:

```powershell
$env:K6_QUESTION_KEY = 'burst_500'
$env:K6_USERS = '500'
$env:K6_SEND_MODE = 'burst'
$env:K6_PROFILE_SECONDS = '0'
npm.cmd run load:activate -- burst_500
npm.cmd run load:k6 -- run scripts/voting-load.js
npm.cmd run load:reconcile
```

Para probar concurrencia con la misma identidad, activa una pregunta distinta por ejecución. Se espera exactamente un voto almacenado; el resto debe responder `already_confirmed` con la misma clave o `already_voted` con claves distintas:

```powershell
$env:K6_USERS = '50'
$env:K6_SEND_MODE = 'flow'
$env:K6_PROFILE_SECONDS = '0'
$env:K6_DUPLICATE_MODE = 'same-request'
$env:K6_QUESTION_KEY = 'duplicate_same_request'
npm.cmd run load:activate -- duplicate_same_request
npm.cmd run load:k6 -- run scripts/voting-load.js
$env:K6_EXPECTED_ACCEPTED = '1'
npm.cmd run load:reconcile

$env:K6_DUPLICATE_MODE = 'same-identity'
$env:K6_QUESTION_KEY = 'duplicate_same_identity'
npm.cmd run load:activate -- duplicate_same_identity
npm.cmd run load:k6 -- run scripts/voting-load.js
$env:K6_EXPECTED_ACCEPTED = '1'
npm.cmd run load:reconcile
```

Para tres rondas, activa y ejecuta `round_1`, `round_2` y `round_3` consecutivamente. Usa un fixture fresco antes de cada ejecución y concilia cada pregunta.

La prueba `sustain_30m` mantiene 500 VUs durante 30 minutos y consulta el endpoint de contexto cada 30 segundos con la cookie firmada persistente. Esto es una prueba sintética de estabilidad API/DB, no una función de sondeo de los teléfonos: el cliente real no consulta repetidamente y el panel administrativo es el único que actualiza agregados automáticamente.

```powershell
$env:K6_QUESTION_KEY = 'sustain_30m'
$env:K6_USERS = '500'
$env:K6_SEND_MODE = 'soak'
$env:K6_PROFILE_SECONDS = '1800'
$env:K6_DUPLICATE_MODE = 'none'
npm.cmd run load:activate -- sustain_30m
npm.cmd run load:k6 -- run scripts/voting-load.js
```

Los resúmenes contienen RPS, errores HTTP, latencia promedio/p95/p99, duración de entrada/contexto/voto, iteraciones descartadas y conteo de votos. El monitor guarda recursos del generador; la conciliación administrativa comprueba conteo total y suma por opciones. La emulación móvil y la carga local no representan un teléfono físico ni la capacidad del proveedor remoto.

## Informe HTML

Después de las ejecuciones:

```powershell
npm.cmd run load:report
npm.cmd run test:report
```

`PERFORMANCE_REPORT.html` lee solo artefactos locales disponibles. Una fila sin conciliación se marca pendiente y las pruebas no ejecutadas permanecen como “no medido”. No borres ni edites los JSON antes de generar el informe.

## Preparar Vercel y Supabase staging

Haz estas configuraciones manuales antes de probar infraestructura remota:

1. Crea un proyecto Supabase separado y vacío para staging. Elige región próxima al Vercel preview y revisa en el panel el plan, tamaño de cómputo, conexiones/pooling, almacenamiento, egress, uso y límites del momento. No promociones ni vincules esta base a producción.
2. Aplica a esa base el esquema sintético y las migraciones en orden `20261204000000_local_test_schema.sql`, `202612050001_voting_security.sql`, `202612050002_four_digit_codes.sql`, `202612050003_count_active_codes.sql`, `202612050004_anonymous_cookie_voting.sql`. Para un esquema existente del producto, revisa la compatibilidad del baseline y de las migraciones contra un backup y el esquema real antes de aplicarlas.
3. Crea un administrador solo para staging en Supabase Auth y registra su UUID en `asamblea_private.app_admins`. No reutilices credenciales personales.
4. En Vercel, crea/usa un proyecto de **Preview/Staging** separado. Configura variables solo para Preview: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` y `VOTER_COOKIE_SECRET`. La clave service role y la clave aleatoria de cookie deben permanecer server-only; no uses prefijo `VITE_`/`NEXT_PUBLIC_` ni las incluyas en runtime-config.js. Mantén el mismo secreto de cookie entre despliegues durante el evento.
5. Despliega el commit con las funciones en `/api`. Comprueba que `/api/voter-context` y `/api/submit-vote` aparecen como Node.js Functions y que la ruta SPA `/attendee?assembly=<uuid>` sigue resolviendo. Configura el host exacto del preview en las variables de autorización de los scripts.
6. Configura `ASAMBLEA_LOAD_APPROVAL=SYNTHETIC_ISOLATED_PROJECT_ONLY`, `ASAMBLEA_CONFIRM_ISOLATED_DB=YES_ISOLATED_ONLY`, `ASAMBLEA_ISOLATED_PROJECT_REF=<ref exacto>`, `ASAMBLEA_WEB_LOAD_APPROVAL=AUTHORIZED_VERCEL_STAGING_ONLY` y `ASAMBLEA_AUTHORIZED_WEB_HOST=<host exacto>` en la terminal de carga. Ejecuta primero solo 50 VUs, revisa logs/cuotas, concilia y recién entonces escala. Nunca apuntes `K6_WEB_URL` a producción.

Los endpoints fijan `Cache-Control: private, no-store`, usan origen same-origin para voto y llaman Supabase con la key server-side. El participante no mantiene Realtime. La pantalla administrativa actualiza un snapshot agregado con polling de 1 segundo; el impacto en cuotas se debe confirmar en el plan seleccionado.

El límite de Vercel/Supabase no se puede inferir únicamente del número de usuarios. Para 500 participantes, cada persona realiza al menos una llamada de contexto y una de voto, más estáticos; la ráfaga incluye 500 RPC de voto a Postgres. Confirma los límites, región y cuotas de la cuenta antes del ensayo autorizado y del evento. No hay aún métricas remotas de este proyecto.
