# Auditoría técnica de AsambleaApp

**Fecha de referencia de cuotas y términos: 5 de diciembre de 2026.** Las páginas oficiales cambian; confirmar límites en cada panel antes del evento.

## Resultado ejecutivo

El repositorio contiene una SPA Angular 21 que consume Supabase directamente por HTTPS. `vercel.json` configura reescrituras y cabeceras, pero no tuvimos acceso al panel de Vercel ni evidencia del dominio/proyecto conectado. No hay backend propio ni funciones Vercel en el código: PostgREST/Supabase RPC ejecuta la operación de voto en PostgreSQL. Tampoco hay migraciones SQL previas en el repositorio.

Se mantuvo esa arquitectura y se preparó una migración SQL transaccional para aislar credenciales y papeletas, y para hacer el voto idempotente. La primera ejecución manual reportada falló con PostgreSQL `42830`: el índice único compuesto requerido por la FK de `secret_ballots` se creaba demasiado tarde. El orden ya está corregido localmente. No tuve acceso al proyecto para confirmar si el intento hizo rollback; verifica el estado de `asamblea_private` y del índice antes de reintentar. No se puede confirmar todavía la seguridad efectiva de RLS remoto ni la capacidad de 500 envíos.

La SPA ahora evita Realtime y consultas repetidas desde teléfonos; una pantalla de proyección autorizada consulta un resumen agregado cada 2 s mientras está visible y conectada, también entre preguntas. Se puede habilitar el desglose por opción desde el panel; el valor predeterminado es apagado. Cerrar o perder la pantalla no bloquea la escritura de votos.

## Estado inicial encontrado

- Angular 21, TypeScript, SPA con rutas `/attendee`, `/qr`, `/display`, `/admin/login`, `/admin/dashboard` y `/admin/assembly/:id`.
- Cliente `@supabase/supabase-js` en navegador, autenticación Supabase y RPC heredadas `cast_anonymous_vote` / `check_if_voted`; CRUD de administración consultaba tablas directamente.
- Había un servicio Realtime usado por móviles, administración y proyección, además de rutas administrativas sin autorización de servidor suficiente. El fallback de voto podía leer `responses`; había riesgo de exposición de papeletas y códigos por lecturas directas.
- El esquema efectivo, RPC desplegadas, grants/RLS, región, estado del proyecto, pool/conexiones, cuotas consumidas, pausas y respaldos no se pudieron inspeccionar. Los nombres y columnas esperados por la nueva migración se verifican parcialmente con preflight, no sustituyen la comparación manual del esquema completo.
- `package.json` no tenía lint. El spec inicial de Angular esperaba texto de plantilla antiguo. El lockfile estaba desfasado respecto de `package.json`; se sincronizó dentro de rangos declarados, se retiró `xlsx` y se añadió Playwright.
- El archivo `.env` local está excluido de Git. Sus valores no se incluyeron en la salida ni en este informe.

## Arquitectura implementada en el código

```text
Móvil -- HTTPS: contexto puntual / enviar voto --> PostgREST RPC -- transacción --> PostgreSQL
       sin Realtime / sin polling / sin voto local                  |-- derechos + idempotencia
                                                                    `-- papeleta separada
Panel autenticado -- RPC administrativas --------------------------'
Pantalla autorizada -- snapshot agregado cada 2 s --> RPC -- índices --> PostgreSQL
Vercel -- SPA/archivos estáticos; sin Vercel Functions
```

- El móvil obtiene contexto al entrar o actualizar una ronda. El envío llama directamente a `submit_secret_ballot`; no consulta el estado y después escribe. El servidor decide si el código/pregunta/opción siguen válidos.
- No hay conexión PostgreSQL abierta por participante: las solicitudes HTTPS pasan por la API de Supabase. Son solicitudes HTTP, no conexiones Realtime ni sockets/conexiones PostgreSQL de cada móvil. Aun así, el límite/pool PostgreSQL interno y la capacidad del plan afectan la API; no se pudo consultar el pool real.
- La RPC transaccional bloquea en modo compartido la asamblea y la pregunta; el cierre actualiza esas mismas filas. Un voto que tomó los bloqueos antes del cierre termina primero; un voto que llega tras el cierre efectivo se rechaza. Las claves únicas coordinan dos envíos simultáneos del mismo código.
- Una clave de solicitud aleatoria y su hash permiten reintentar la misma solicitud sin duplicar papeleta. La confirmación no contiene la opción. Si otra solicitud ya consumió el código, la UI indica que está usado, pero no afirma que ese envío en particular fue confirmado.
- La tabla de derechos registra código/pregunta/hash de solicitud. `secret_ballots` conserva opción y pregunta, sin código, identificador de solicitud ni timestamp. La asociación no es criptográficamente imposible para el proveedor/operador: quedan riesgos de correlación por momento de transacción/WAL/logs y acceso privilegiado. La migración 002 genera y acepta solo códigos de cuatro cifras; solo hay 10.000 valores y son fáciles de adivinar. Se aceptó este riesgo a petición del usuario. Los registros de códigos antiguos se conservan, pero los códigos largos dejan de funcionar mientras la migración esté activa.
- Las credenciales permiten **un voto por código y por pregunta**, no uno por asamblea. La restricción única es `(question_id, credential_id)`. Esta decisión conserva el uso por pregunta del contrato frontend heredado; hay que confirmarla con el reglamento.
- Los derechos se insertan en la misma transacción que la papeleta; claves foráneas, `UNIQUE`, transacción revertida ante error y bloqueos coordinan voto/cierre. El resumen de participación cuenta derechos indexados. Resultados por opción se calculan desde papeletas solo al cerrar o cuando un administrador habilita explícitamente la visualización en vivo. La exportación y la proyección no devuelven códigos ni filas individuales.

## Cambios principales

- `angular.json`: desactivada la optimizacion de CSS critico inline en produccion. Angular emitia la hoja con `media="print"` y un `onload` inline; la CSP `script-src 'self'` bloqueaba ese manejador y el navegador no activaba los estilos. Confirmado en la ruta publicada `/admin/login`.

| Archivos/área | Cambio |
|---|---|
| `src/app/core/services/data.service.ts`, `auth.service.ts`, `supabase.service.ts`, `src/app/core/auth/admin.guard.ts`, `app.routes.ts` | RPC HTTPS con `no-store`, timeout 8 s, hasta 2 reintentos transitorios con jitter/`Retry-After`; sesión y allowlist de administradores. No se reintentan rechazos definitivos. |
| `attendee.component.ts` y su spec | Envío con UUID CSPRNG, mismo ID al reintentar, estado pendiente/verificación, confirmación solo al recibir estado durable; móviles sin suscripciones o polling. No se almacena opción pendiente localmente. |
| `display.component.ts`, `dashboard.component.ts`, `assembly-detail.component.ts` | Proyección agregada con polling HTTPS cada 2 s, sin marca de hora ni botón manual; aviso visible solo si hay datos desactualizados; acciones administrativas mediante RPC protegida donde corresponde; borrados se detienen si hay derechos o votos; códigos solo se muestran una vez; exportaciones de resultados agregados y CSV protegido contra fórmulas. Interruptor de resultados en vivo apagado por defecto. |
| `supabase/migrations/202612050001_voting_security.sql` | Migración propuesta, preflight, ACL/RLS y snapshots para rollback, tablas privadas, funciones `SECURITY DEFINER` con `search_path` fijado, código aleatorio/hash, voto transaccional, funciones admin, resumen y conciliación. La ejecución manual reportada falló con `42830`; se adelantó el índice único. El resultado remoto/rollback y la sintaxis PostgreSQL completa siguen sin verificarse. |
| `supabase/migrations/202612050002_four_digit_codes.sql` | Cambia la aplicación a códigos numéricos de cuatro cifras; conserva registros antiguos sin aceptarlos y limita el espacio global a 10.000. No se ejecutó en Supabase remoto; el rollback se detiene si ya existen credenciales de cuatro cifras. |
| `supabase/migrations/202612050003_count_active_codes.sql` | Ajusta el denominador de participación y el total administrativo para contar solo códigos numéricos habilitados; conserva las filas antiguas. No se ejecutó en Supabase remoto. |
| `supabase/rollback/202612050001_restore_legacy_security.sql` | Restaura snapshots de políticas/permisos/RLS y retira funciones/índices/tablas nuevas. Se niega a borrar credenciales/derechos/papeletas si ya existen; no es una reversión operativa después de comenzar a votar. |
| `supabase/rollback/202612050003_restore_all_credential_counts.sql` | Revierte solamente la corrección de conteo; no cambia códigos, derechos ni papeletas. |
| `supabase/tests/voting_integrity.sql`, `e2e/voting.spec.ts`, `scripts/voting-load.js` | Pruebas sintéticas SQL, E2E con Supabase simulado y script k6 con puerta de aprobación, aislamiento por ref exacta y modos de flujo/ráfaga. |
| `.env.example`, `.gitignore`, `scripts/write-runtime-config.mjs`, `vercel.json`, `README.md` | Configuración de build sin secretos, runtime sin caché, CSP y cabeceras, exclusión de `.env`/artefactos, guía básica. |
| `diagrama-funcionamiento.svg` | Diagrama de estado actual y arquitectura prevista tras aplicar y validar la migración. |

## Supabase y límites relevantes

| Servicio | Cuotas gratuitas consultadas | Evaluación para este evento |
|---|---|---|
| **Supabase Free (preferida)** | $0; 500 MB de base, CPU compartida/500 MB RAM, 5 GB de egreso, 50.000 MAU y solicitudes API sin límite publicado de cantidad. Proyecto se pausa tras una semana inactivo. No trae respaldo automático/PITR. Realtime: 200 conexiones simultáneas, 100 mensajes/s, 100 joins/s y 2 M mensajes/mes. | El diseño nuevo usa 0 Realtime para móviles y proyección; por tanto las cuotas de Realtime no limitan el voto. “API ilimitada” no garantiza 500 escrituras concurrentes ni latencia: CPU compartida y cuenta/uso real aún sin comprobar. Mantener Supabase, sin migrar por conjetura. |
| **Vercel Hobby** | 1 M solicitudes CDN, 100 GB Fast Data Transfer, 10 GB Fast Origin Transfer y 1 M invocaciones de Functions mensuales. | Este código es estático; no tiene Functions, así que el límite de invocaciones no es el cuello de botella previsto. Cuotas son de la cuenta y no conocemos el consumo. Los términos limitan Hobby a uso personal o no comercial. No sabemos si el uso institucional concreto entra en “no comercial”: debe confirmarlo el titular con Vercel; no se declara compatible hasta entonces. |
| **Cloudflare Pages estático + Supabase** | Solicitudes a activos estáticos gratuitas e ilimitadas publicadas. | Alternativa si Vercel o sus términos no sirven. Conserva el backend; mover dominio requiere autorización y cambios DNS (no hechos). |
| **Cloudflare Workers/Pages Functions** | Free: 100.000 solicitudes Worker/día, 10 ms CPU por solicitud, 128 MB, 50 subsolicitudes, 6 conexiones salientes simultáneas por solicitud. Páginas estáticas no invocan Worker si no se enrutan así. | No se necesita Worker hoy. Si se añadiera uno, habría que medir sus cuotas y su 429/1027; no lo añadí solo para intermediar RPC. |
| **Workers + Durable Objects SQLite** | Free: 100.000 solicitudes/día, 13.000 GB-s/día; SQLite: 5 M filas leídas/día, 100.000 escritas/día, 5 GB de almacenamiento total y hasta 100 clases. Las sesiones RPC y conexiones WebSocket cuentan según la modalidad. | Alternativa de base solo si pruebas autorizadas muestran un límite en Supabase. Requiere rehacer autorización, atomicidad, consultas, respaldo, reconciliación y operación; no se implementó ni migró. |
| **Workers + D1** | Free: 10 DB, 500 MB/DB, 5 GB total, 7 días Time Travel, 5 M filas leídas/día y 100.000 filas escritas/día; 50 consultas/Worker invocación, consulta hasta 30 s. Cada DB opera serialmente/las peticiones concurrentes pueden esperar. | Puede alcanzar las cuotas nominales para un evento pequeño, pero cuota no equivale a p95. Requiere nueva capa Worker y rediseño SQL/anonimato. Solo considerar con evidencia de falla medible en Supabase. |

Fuentes oficiales consultadas el 5-dic-2026: [límites Realtime](https://supabase.com/docs/guides/realtime/limits), [precio y cuotas de Supabase](https://supabase.com/pricing), [precio Realtime](https://supabase.com/docs/guides/realtime/pricing), [pausa Free](https://supabase.com/docs/guides/platform/free-project-pausing), [respaldos Supabase](https://supabase.com/docs/guides/platform/backups), [pool y límites de conexiones PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres#connection-pooler), [plan Hobby Vercel](https://vercel.com/docs/plans/hobby), [términos Vercel §4](https://vercel.com/legal/terms), [activos estáticos Cloudflare](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [límites Workers](https://developers.cloudflare.com/workers/platform/limits/), [límites y precio Durable Objects](https://developers.cloudflare.com/durable-objects/platform/limits/) / [precio](https://developers.cloudflare.com/durable-objects/platform/pricing/), [límites D1](https://developers.cloudflare.com/d1/platform/limits/) / [precio](https://developers.cloudflare.com/d1/platform/pricing/).

### Consumo estimado, no consumo observado

- Para `R` rondas y 500 personas que participan en cada una: aproximadamente `500 × R × (1 consulta de contexto + 1 envío) = 1.000R` RPC móviles. Añadir reaperturas, asistentes que no votan, errores/reintentos acotados y uso administrativo. Cada ronda permite un contexto actualizado desde acción del usuario; no hay polling móvil.
- Una pantalla a 2 s: 30 llamadas/minuto, 1.800/hora, 7.200 en 4 horas. Es una pantalla, no 500. El intervalo se puede configurar (`SUMMARY_POLL_INTERVAL_MS`, mínimo 1 s y máximo 60 s). Consulta mientras la proyección esté visible y conectada, también entre rondas, así detecta el inicio/cierre de la siguiente pregunta. Al volver visible/online consulta inmediatamente. Una respuesta en vuelo impide solapamiento; si falla, aplica espera progresiva hasta 30 s y muestra aviso de datos desactualizados.
- Egreso de DB se calcula como `500R × (bytes_contexto + bytes_respuesta_voto) + llamadas_snapshot × bytes_snapshot`, sin cabeceras/reintentos. Los tamaños reales no se midieron, por eso no se afirma consumo en GB. Los RPC de voto y confirmación son `no-store`.
- No hay cron, cola, función Vercel, conexión Realtime ni conexión PostgreSQL por usuario en el flujo nuevo. Mensajes/conexiones Realtime previstos: cero. Los archivos estáticos iniciales de producción midieron 283,15 kB raw (transferencia Angular estimada 76,98 kB en primer chunk; fragmentos diferidos aparte). La cuenta Vercel compartida no se pudo consultar.
- No se observó uso ni cuota restante de Supabase/Vercel/Cloudflare, tamaño actual de la DB, región/latencia, reparto de cuenta, ni egress. Confirmarlos en paneles; no inferirlos desde el límite publicado.

## Seguridad y asuntos que siguen abiertos

**Mejoras implementadas en código; falta validación remota:** permisos mínimos en las funciones propuestas; RLS/grants revocados a clientes en papeletas/códigos; solo allowlist admin puede operar; `search_path` fijo y objetos sensibles calificados; consultas RPC con parámetros; CSP, HTTPS y no caché en app/runtime; respuestas genéricas; sin código/elección en URL/telemetría de la app. Los roles normales no deberían ejecutar operaciones admin ni leer las tablas privadas una vez aplicada la migración. El SQL sintético intenta probar parte de esto, pero no se ejecutó.

**Riesgos residuales/bloqueos:**

1. Falta comparar el esquema remoto real, funciones, columnas, constraints, RLS/grants, versiones de PostgreSQL y migraciones externas. El preflight comprueba objetos seleccionados. No aplicar el SQL hasta revisarlo en copia desechable.
2. El SQL supone nombres/tipos como `assemblies(id uuid, name, date, estado, created_by)`, `tokens(id, assembly_id, access_code)`, `survey_questions(id, assembly_id, estado, created_at, orden, enunciado)` y `survey_options(id, question_id, texto_opcion)`, entre otros. Faltan tipos/defaults/NOT NULL/FKs del esquema para cerrar la revisión.
3. La tabla legacy `public.tokens` conserva códigos en texto plano. La migración revoca acceso de API a usuarios, pero no los borra ni los transforma. No limpiarlos sin respaldo, revisión y autorización; emitir/repartir códigos nuevos fuera de cualquier lista nominal.
4. La separación reduce vínculos directos, pero administrador/proveedor con privilegios puede intentar correlacionar orden, WAL, logs, red o tiempos. No es anonimato criptográfico fuerte.
5. La autenticación administrativa es correo/contraseña con allowlist de UUID. MFA, alertas, expiración de sesión, recuperación de cuenta y política de contraseñas dependen de configuración del proyecto y no se pudieron verificar.
6. No hay un rate limiter distribuido propio para intentos de código inválido. Los códigos de cuatro cifras tienen solo 10.000 combinaciones; alguien que pruebe suficientes puede acertarlos. La base guarda hashes, pero eso no aumenta su entropía. Restricciones por credencial e idempotencia evitan votos duplicados, no la adivinación. No se aplicó un límite ingenuo por IP que bloquee 500 asistentes tras el mismo Wi-Fi.
7. No se probaron CORS/CSP desde el dominio publicado, Supabase Auth, MFA, RLS real, SQL ni planes `EXPLAIN`; no hay región/latencia real. La CSP y cabeceras requieren una revisión manual al desplegar, en especial fuentes externas de tipografía.
8. El reintento guarda el UUID de solicitud en memoria de la pestaña. Si se pierde respuesta y se recarga/cierra esa pestaña, el participante debe volver a introducir código y puede ver que ya fue usado, pero la aplicación no puede afirmar que el voto pertenece a esa petición si perdió el UUID. No persiste ni reenvía una elección local.
9. Rondas son selección de una opción individual; abstención es una opción de la pregunta, no una función contable separada. Cuórum, mayorías, desempate y regla jurídica de resultado no se inventaron ni se implementaron.
10. Supabase Free no ofrece respaldo automático ni PITR; proyectos con poca actividad pueden pausarse tras 7 días. Queda pendiente una copia cifrada/restauración ensayada, reactivación previa y acceso al panel.
11. Vercel Hobby tiene 1 h de logs Runtime (plan) y límites compartidos; términos de uso no confirmados para esta organización. El hecho de ser un evento de un día no constituye excepción.

## Verificaciones ejecutadas

| Verificación | Resultado real | Alcance |
|---|---|---|
| `npm run typecheck` | Pasó | TypeScript de aplicación. |
| `npm run build` | Pasó con variables placeholder de prueba; inicial 283,37 kB raw (transferencia estimada 77,13 kB) | Build local; no despliegue. Advertencias CommonJS de `canvg/core-js`, `html2canvas` y `qrcode`. |
| `npm test -- --watch=false` | 5 archivos, 13 pruebas pasaron | Unitarias en entorno local. |
| `npm run test:e2e` | 3 escenarios Chromium pasaron | Supabase falso en rutas Playwright; no prueba Auth/RLS/PostgreSQL real. |
| `npm audit` | 11 vulnerabilidades de desarrollo: 10 moderadas y 1 alta en `tar@7.5.24` (dependencia del árbol Angular CLI/npm). `npm audit fix` ofrece una ruta para `tar`; el intento seguro no cambió el lockfile. La corrección de `minimatch` requiere Angular CLI 22.3.0 (major incompatible); no se forzó. `npm ls tar --omit=dev` mostró árbol vacío. | El análisis anterior con `--omit=dev` registró 0 hallazgos de producción. Revisar al actualizar Angular CLI/tar. |
| Lint | No disponible | No existe `lint` en `package.json`. |
| k6 | Script escrito, no ejecutado | k6 no está instalado y no hay proyecto remoto sintético autorizado. |
| SQL/RLS/integración concurrente/EXPLAIN | Pendiente | No hay Supabase CLI/psql conectado a copia autorizada; la prueba SQL no se corrió. |
| Carga 500/750/1000, red móvil, recinto, recuperación/respaldo | Pendiente | Sin medir; ningún resultado de este informe equivale a capacidad real del proveedor. |

La auditoría completa de seguridad y capacidad **no está aprobada para producción ni lista para el evento** hasta completar los pendientes del checklist operativo con base equivalente a la real.
