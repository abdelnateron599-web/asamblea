# Informe de rendimiento del sistema de votaciones

**Fecha:** 10 de diciembre de 2026
**Alcance:** reestructuración del voto anónimo con cookie, build local, pruebas de interfaz y una carga local del contenido estático.
**Veredicto para 500 participantes votando simultáneamente: NO APTO todavía.** No hay evidencia de escritura concurrente en PostgreSQL ni de capacidad de Vercel/Supabase; no se afirma que el sistema tolere esa carga.

## Resumen verificable

| Medida | Resultado | Alcance |
|---|---:|---|
| Build de producción Angular | Pasó; 281,50 kB iniciales raw, 76,11 kB de transferencia estimada | Build local con URL y clave anon de loopback ficticias |
| Chunk diferido del participante | 17,38 kB raw, 4,34 kB de transferencia estimada | Informe del build, no medición de una red móvil |
| Pruebas de funciones API | 5/5 pasaron | Unidad con `fetch` de Supabase sustituido; verifica cookie, origen, límite de tamaño y llamada saliente |
| Pruebas unitarias Angular | 11/11 pasaron | Estado e interfaz del participante y pantalla administrativa |
| Playwright móvil simulado | 8/8 pasaron en Chromium Pixel 7 y WebKit iPhone 13 | Las rutas `/api` se interceptan; comprueba la interfaz, no la base real |
| Playwright del informe HTML | Pasó: 17 filas visibles, filtro funcional, gráfica dibujada, 0 errores de navegador | Verifica la página del informe, no carga de votación |
| k6 de entrada estática | 1.000 iteraciones en 9,999 s; 14.000 solicitudes; 1.399,49 solicitudes/s | Solo HTML, bundles y chunks locales; no consulta API ni vota |
| Latencia HTTP estática | avg 1,67 ms · p95 3,38 ms · p99 8,72 ms | Medida en loopback en esta computadora |
| Duración k6 de una entrada estática | avg 11,48 ms · p95 18,05 ms · p99 73,34 ms | Incluye shell, recursos y chunks; no ejecuta JavaScript ni mide renderizado del navegador |
| Errores HTTP / iteraciones descartadas | 0% / 0 | Solo en la carga estática anterior |
| Votos enviados / almacenados / conciliados | 0 / 0 / no medido | No se ejecutó un flujo de voto contra Postgres |
| Actualización del panel con una escritura real | No medido | El navegador administrativo real no se conectó a una base local o de staging |
| Pruebas progresivas del backend 50–1.000 | No ejecutadas | Supabase local inaccesible; no hay staging configurado |
| Capacidad máxima comprobada | 1.000 llegadas estáticas en 10 s | No equivale a 1.000 conexiones simultáneas ni a 1.000 votos |

La ejecución k6 más reciente programó 1.000 llegadas a 100/s y configuró un máximo de 1.000 VUs, pero el máximo observado fue **1 VU activo** porque cada vuelta estática terminó rápidamente. Sus 1.000 iteraciones verifican llegadas y entrega de recursos, no 1.000 usuarios concurrentes. k6 también pudo inspeccionar la configuración de los escenarios de flujo, ráfaga, duplicados y soak; `inspect` no ejecutó solicitudes ni se cuenta como prueba de backend.

El muestreador local registró en la última ejecución 641.228.800 bytes (611,4 MiB) para el proceso k6 y 135,7% de un núcleo en su muestreo máximo; la computadora reportó 16 núcleos y 17,1 GB de memoria. Son muestras de una prueba estática, no consumo de Vercel o Supabase.

## Estado inicial y cambios implementados

Antes del cambio, el participante ingresaba un código manual y el cliente llamaba RPC de votación en Supabase. Esa entrada y sus validaciones dejaron de usarse. Se conservaron las tablas y los registros históricos de códigos; no se borraron datos.

Ahora el QR/enlace contiene el ID de asamblea. Una función Node en Vercel crea una identidad UUID firmada en una cookie persistente `HttpOnly`, `SameSite=Lax` y `Secure` bajo HTTPS. La clave de firma y `SUPABASE_SERVICE_ROLE_KEY` se usan solo en servidor. Las respuestas dinámicas se marcan `private, no-store`.

La migración `202612050004_anonymous_cookie_voting.sql` agrega RPC server-only, límites por cookie, unicidad por participante/pregunta y por clave idempotente, y locks transaccionales. La participación conserva el hash de identidad y el identificador de solicitud; la papeleta guarda pregunta y opción sin identidad. Las RPC antiguas de códigos quedaron revocadas para clientes y roles de servicio, pero sus datos no se eliminaron.

El participante guarda una solicitud pendiente en `localStorage` para repetir la misma clave después de desconectarse o cerrar el navegador. Solo muestra éxito ante `accepted` o `already_confirmed`. La cookie no es una prueba de persona: borrarla, cambiar navegador o dispositivo genera una identidad nueva. No se usan huellas de dispositivo ni bloqueo por IP.

La pantalla del participante no abre canales Realtime ni sondea resultados. `/display` actualiza un snapshot agregado cada segundo y es la única pantalla que mantiene actualización automática. La reconciliación compara derechos consumidos, papeletas y suma por opciones.

## Correcciones y pruebas locales

- Eliminados el formulario y validación de códigos del participante, métodos de emisión/consulta desde el cliente y la utilidad de cuatro dígitos sin referencias restantes.
- Los enlaces QR incluyen `assembly=<uuid>` y entran directamente a la pregunta.
- Se agregaron límites de 30 consultas de contexto y 20 intentos de voto por identidad/minuto. Las repeticiones de la misma clave aceptada recuperan su resultado y no consumen el límite; los intentos frescos que exceden el límite reciben `429`.
- La misma clave idempotente recupera `already_confirmed` aunque la pregunta o asamblea se cierre después de guardar el voto; ningún voto nuevo pasa la validación de cierre.
- La ruta de voto valida origen, cookie firmada, formato de IDs, contenido JSON y tamaño. El secreto de servicio nunca se devuelve al navegador.
- Se agregó una prueba SQL transaccional para validar identidad anónima, repetición, opción inválida, siguiente ronda, límites, cierre y separación de papeleta. **No pudo ejecutarse** porque no arrancó Postgres local.
- Se prepararon fixtures v2 sin códigos manuales, pruebas k6 con flujo real por las rutas de aplicación y scripts de conciliación administrativa. Sus llamadas de carga no se ejecutaron aún contra la base.
- El build conserva la estructura visual. Angular aún reporta advertencias de dependencias CommonJS (`canvg`, `jspdf`, `qrcode`); no se agregaron dependencias para este cambio.

No hay métricas de voto antes/después. El cambio de ruta y controles de consistencia se implementó, pero la latencia, tasa de error, condiciones de carrera, voto perdido y resultados almacenados siguen sin medición de extremo a extremo.

## Bloqueo de la prueba de integración

`supabase status` no pudo inspeccionar el stack local: Supabase CLI no encontró Docker/PODMAN en el `PATH`. Al ejecutar el Docker CLI por ruta completa, `docker info` encontró el cliente, pero el motor rechazó la conexión al pipe `docker_engine` con `permission denied`. No se aplicaron migraciones, no se generaron fixtures reales ni se crearon votos. No se accedió a una base remota.

También falta configurar staging autorizado en Vercel y un proyecto Supabase aislado. Las pruebas de Playwright sin interceptores y el k6 de flujo completo necesitan el motor local operativo o ese staging. Los pasos de configuración manual están en [scripts/LOAD_TESTS.md](scripts/LOAD_TESTS.md).

## Infraestructura y límites publicados

No se pudieron inspeccionar los planes, región, compute, uso, pool, egress o cuotas de las cuentas de este proyecto. Los valores siguientes son referencias públicas, no mediciones ni una validación de las cuentas concretas.

| Servicio | Referencia pública consultada | Consecuencia práctica |
|---|---|---|
| Vercel Hobby | 1.000.000 de invocaciones de Functions incluidas; 4 CPU-horas y 360 GB-horas de memoria. La tabla de limitaciones publica autoescalado hasta 30.000 concurrencias, sujeto a límites de función y disponibilidad. | 500 personas necesitan al menos unas 1.000 invocaciones para contexto y voto, más reintentos. El volumen de cuota parece pequeño frente a 1M, pero la ráfaga, duración y latencia de Supabase deben probarse. Confirma además que el tipo de uso está permitido en el plan elegido. |
| Vercel Functions | El límite depende de Fluid Compute: la tabla estándar de Hobby publica 10 s por defecto y hasta 60 s; con Fluid Compute habilitado, la documentación publica hasta 300 s. La API corta la llamada a Supabase a los 6 s y devuelve error recuperable si agota el tiempo. | Confirmar el modo del proyecto. El autoescalado de Functions no garantiza capacidad del Postgres que recibe 500 RPC; revisar `FUNCTION_THROTTLED` y 5xx en un smoke test autorizado. |
| Supabase Free / Nano | Compute compartido, hasta 0,5 GB de memoria, 500 MB recomendados para la base, 60 conexiones Postgres, pooler hasta 200 clientes y pool predeterminado de 15. | Los 500 requests no crean 500 conexiones Postgres directas porque entran por PostgREST, pero el pool pequeño puede formar cola. La ráfaga de contexto más 500 RPC de voto debe medirse contra el proyecto real. |
| Supabase Realtime Free | 200 conexiones concurrentes, 100 mensajes/s y 100 joins/s. | La app no crea conexiones Realtime para participantes ni para el panel en esta versión; el panel usa un RPC agregado cada segundo. |
| Supabase Free | Proyectos gratuitos pueden pausarse tras una semana sin actividad y el plan tiene cuotas limitadas; Compute gratuito compartido está sujeto a cambios. | Reactivar y calentar la base antes del evento; confirmar cuotas y respaldo/recuperación en el panel de cuenta. |

Fuentes oficiales: [Vercel Hobby](https://vercel.com/docs/plans/hobby), [límites de Vercel Functions](https://vercel.com/docs/functions/limitations), [límites generales de Vercel](https://vercel.com/docs/limits), [compute y conexiones de Supabase](https://supabase.com/docs/guides/platform/compute-and-disk), [administración de conexiones Supabase](https://supabase.com/docs/guides/database/connection-management), [límites Realtime](https://supabase.com/docs/guides/realtime/limits) y [precios/pausa de proyectos Supabase](https://supabase.com/pricing).

## Comparación y decisión

| Área | Antes | Implementado | Evidencia de rendimiento |
|---|---|---|---|
| Entrada participante | Campo y validación de código manual | Enlace QR con asamblea y cookie anónima del servidor | UI móvil simulada pasó; entrada real API/DB no medida |
| Identidad | Credencial ingresada por participante | UUID firmado; hash por asamblea almacenado en DB | Atributos de cookie verificados en tests API de unidad, no en navegador contra Vercel |
| Voto duplicado | Código + RPC anterior | Restricción única y transacción con locks + clave idempotente | SQL no ejecutado; k6 concurrente no ejecutado |
| Actualización administrativa | Polling agregado de 2 s en la medición previa | Polling agregado de 1 s; no hay subscripciones del participante | Propagación real no medida |
| Carga estática local | Medida previa durante preparación | 1.000 llegadas/10 s, 0% errores en build actual | No representa carga de voto |

**Veredicto: NO APTO para certificar 500 votos simultáneos.** El código y los scripts están preparados, pero faltan las pruebas que demuestran que las 500 transacciones se guardan exactamente una vez y que el resumen administrativo coincide. No declarar “soporta 500” hasta ejecutar con Supabase aislado, conciliar las papeletas y derechos y observar p95 de voto bajo 2 s, errores cero y el panel actualizando en menos de 2 s.

## Próximos pasos del responsable del entorno

1. Inicia Docker Desktop y resuelve permiso al pipe `docker_engine`; añade su CLI al `PATH` de la terminal. Repite `supabase status` hasta ver los servicios locales saludables.
2. Ejecuta la base local, crea un admin de pruebas y ejecuta el fixture sintético. No uses producción.
3. Ejecuta las pruebas SQL, Playwright real y k6 progresivo/burst/duplicados/30 min; reconcilia cada pregunta y genera de nuevo el HTML.
4. Solo tras pasar localmente, configura staging separado en Vercel/Supabase, revisa el plan y límites en los dashboards y corre primero 50 VUs. Escala a 500 después de observar logs y cuotas.
5. Antes del evento, fija `VOTER_COOKIE_SECRET` y `SUPABASE_SERVICE_ROLE_KEY` en el ámbito de Preview/producción autorizado que corresponda, usa el mismo secreto durante toda la asamblea, confirma que la base no está pausada y valida pregunta, cierre y pantalla administrativa.
