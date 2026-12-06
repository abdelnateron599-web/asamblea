# Guía operativa y aprobación previa

Esta guía no sustituye el ensayo. La app **no se considera lista para la asamblea** mientras no se hayan completado las pruebas de base de datos, capacidad, seguridad y red del recinto. No se ha desplegado ni se ha tocado el proyecto remoto.

## Antes de preparar el evento

1. Confirma con el titular de la cuenta Supabase cuál es el proyecto, región, estado Free, consumo de DB/egress/MAU/Realtime, cuota restante y uso compartido. Revisa pausas por inactividad y reactiva el proyecto con antelación si hace falta.
2. Revisa con el titular de Vercel si la organización puede usar Hobby bajo la regla de uso personal/no comercial. No basta con que el evento dure un día. Si no se confirma, preparar Pages estático conservando Supabase; no cambiar DNS sin aprobación.
3. Haz un inventario del esquema remoto y compara tabla por tabla/función por función con el preflight y supuestos de `supabase/migrations/202612050001_voting_security.sql`. Exporta primero respaldo cifrado y prueba una restauración en un proyecto desechable. No corras la migración propuesta directamente en producción.
4. En la copia sintética: aplica migración, ejecuta `supabase/tests/voting_integrity.sql`, prueba roles/RLS como `anon`, administrador y usuario Auth sin allowlist; revisa `EXPLAIN (ANALYZE, BUFFERS)` de snapshot y agregados; valida estado cerrado, idempotencia, cierre concurrente y rollback sin datos.
5. Tras autorización de migración y esquema validado, crea usuario(s) administrador(es) con MFA configurado si el proyecto/plan lo permite y registra únicamente sus UUID en `asamblea_private.app_admins`. Prueba que otro usuario autenticado no lee ni cambia papeletas, credenciales, resultados ni estado de ronda.
6. Aplica primero las migraciones 001, 002 y 003 en el proyecto aislado. Emite/importa códigos de cuatro cifras y verifica que se mantengan ceros iniciales (por ejemplo, `0042`). Tras la migración 002, los códigos largos anteriores dejan de funcionar, aunque sus registros se conservan. La migración 003 hace que el porcentaje se calcule con códigos numéricos habilitados. Los códigos nuevos solo tienen 10.000 combinaciones y son fáciles de adivinar; la aceptación de ese riesgo debe ser explícita. Reparte sin lista nominal que relacione persona y código, si el reglamento pide secreto. Los códigos solo se muestran en la sesión que los crea; descárgalos una vez en una ubicación controlada y distribúyelos de forma segura.
7. Revisa cuotas reales compartidas en ambos proveedores y evita actualizaciones/cambios de configuración el día del evento. Congela la versión de la app y SQL aprobados. Mantén el panel de Supabase y contacto técnico accesibles a responsables.

## Ensayo general de carga aislado

Usa solo un proyecto Supabase desechable autorizado, una asamblea sintética, pregunta/opción sintética y códigos creados para la prueba. Nunca apuntes a producción ni compartas las variables/archivo de códigos.

`k6` debe instalarse en una máquina de ensayo. El script rechaza dominios fuera de `*.supabase.co`, exige una marca de aprobación y ref exacta del proyecto, exige códigos únicos de cuatro cifras y solo acepta 500/750/1000 VUs. `scripts/load-codes.json` está ignorado por Git. Separa pruebas y supervisa el panel; detén ante errores 429/5xx, cuotas cerca del límite, error de DB o datos no sintéticos.

Ejemplo en PowerShell, después de configurar el proyecto desechable y cargar sus datos sintéticos:

```powershell
$env:ASAMBLEA_LOAD_APPROVAL = 'SYNTHETIC_ISOLATED_PROJECT_ONLY'
$env:SUPABASE_URL = 'https://<ref-desechable>.supabase.co'
$env:ASAMBLEA_ISOLATED_PROJECT_REF = '<ref-desechable>'
$env:SUPABASE_ANON_KEY = '<anon-de-prueba>'
$env:K6_CODES_FILE = 'scripts/load-codes.json'
$env:K6_RUN_UUID = '<uuid-aleatorio-de-esta-prueba>'
$env:K6_OPTION_ID = '<uuid-opcion-sintetica>'
$env:K6_USERS = '500'
$env:K6_SEND_MODE = 'burst'
k6 run scripts/voting-load.js
```

`burst` obtiene una pregunta activa en preflight y programa 500/750/1000 envíos en una ventana objetivo de 1 s; el umbral `max<1000 ms` y los `dropped_iterations` deben pasar. `flow` hace el contexto individual y después envía. Para repartir, usa `K6_PROFILE_SECONDS=10` y luego `30`, `K6_SEND_MODE=flow`. Repite con `K6_DUPLICATE_MODE=same-request` y `same-code` en asambleas/códigos sintéticos separados: debe aceptarse una sola papeleta por derecho y una repetición del mismo ID debe responder `already_confirmed`.

Resultados requeridos en el informe del ensayo: p50/p95/p99 de `vote_confirmation_duration`; solicitudes, errores HTTP/429/5xx, timeouts y `dropped_iterations`; latencia y tamaño de snapshot; CPU/memoria/conexiones/egress/uso API y PostgreSQL según paneles reales; recuentos derechos/papeletas/suma por opción; comportamiento al cerrar durante el envío, perder la respuesta y reconectar la proyección. Prueba además 500 móviles en el mismo Wi-Fi/IP, escaneo QR simultáneo, una pantalla y varios administradores. No extrapoles una simulación local a capacidad del proveedor.

## Durante la asamblea

- **Un operador de votación** y un **responsable técnico** identificados. Mantén la versión congelada; no despliegues ni alteres schema/RLS.
- Antes de abrir puertas: comprobar internet, DNS/HTTPS, QR público `https://<dominio>/attendee`, Wi-Fi sin portal cautivo, AP/backhaul/capacidad, canal de soporte y conexión secundaria (por ejemplo tethering independiente, validado antes).
- En la pantalla administrativa, confirma que el UUID de la asamblea es correcto. La proyección consulta el resumen cada dos segundos mientras está visible y conectada; al reconectar, consulta de inmediato. El proyector requiere sesión de administrador/allowlist; usa una cuenta preparada.
- Escanea el QR con Android/iPhone y prueba código sintético aprobado, carga, error de código, desconexión y mensaje de pendiente antes de abrir el voto real. No uses credenciales reales para ensayo.
- Mantén “Mostrar resultados por opción durante la votación” apagado, salvo que las reglas y presidencia autoricen expresamente mostrarlo. La pantalla sigue mostrando participación; no contiene filas individuales.
- El asistente escanea el QR, introduce su código y confirma una opción. El mensaje de éxito solo aparece al recibir confirmación durable. Si aparece “pendiente”, debe usar “verificar estado”; no se debe introducir una opción en otro dispositivo ni inventar voto offline.
- Revisa en pantalla el estado de conexión/última sincronización. La pérdida de proyección no detiene el registro. Si el RPC de envío no se puede confirmar, no digas que el voto fue aceptado.
- Al cerrar la pregunta, la RPC espera escrituras que ya tomaron los bloqueos y rechaza las que llegan después del cierre. Espera la confirmación de cierre. Los resultados por opción se consultan de PostgreSQL tras cerrar; una discrepancia entre derechos, papeletas o votos asignados a opciones hace fallar la consulta en vez de declarar ganador.

## Pausa y contingencia

1. Ante fallo de datos/red no confirmado, comunica “votación en pausa; no se confirma un voto sin respuesta”. No borres ni reinicies votos/códigos y no vuelvas a abrir por simple timeout.
2. Si se puede alcanzar el panel, cierra la pregunta con el botón administrativo y espera el estado confirmado. Si no se puede alcanzar, la mesa registra hora e incidencia y no afirma que el cierre quedó aplicado hasta verificar PostgreSQL.
3. Responsables acuerdan previamente un procedimiento alternativo supervisado con reglas de elegibilidad, secreto y reconciliación. Como la app no revela qué código corresponde a una persona y no se debe crear esa relación, una papeleta manual no debe sumarse automáticamente a votos digitales de estado incierto. Pausa la ronda, concilia primero los votos digitales confirmados y aplica solo el procedimiento aprobado por presidencia; si no se puede evitar doble conteo, no mezclar ambos conteos.
4. Reanudar solo después de recuperar internet/proyecto, comprobar pregunta abierta, verificar votos confirmados y dar instrucción a los asistentes. Reintentar con el mismo código no duplica papeleta; un código ya usado con otro ID no confirma cuál envío fue el ganador.
5. Si el proveedor no se recupera, la presidencia decide suspender o continuar con el procedimiento previamente acordado. Documenta responsables, hora, total digital confirmado, papeletas manuales y forma de conciliación sin publicar opciones individuales.

## Respaldo, exportación y recuperación

- Supabase Free no publica respaldo automático/PITR. Un operador autorizado debe obtener una copia PostgreSQL cifrada fuera del navegador antes de migrar y antes del evento. No guardes contraseñas en comandos o el repositorio; usa el secreto temporal del operador y almacenamiento cifrado con acceso limitado.
- La copia integral puede incluir las credenciales antiguas de `public.tokens` en texto plano. Trátala como material sensible, cifra antes de sacarla de una máquina de confianza, conserva solo el tiempo aprobado y destrúyela según la política de la organización. No envíes papeletas/códigos por correo o chat.
- Verifica integridad del archivo cifrado y restaura una copia en un proyecto desechable (nunca sobre producción) antes del evento. El proceso y la clave deben estar bajo custodia separada. Revisa que el proyecto restaurado no active envíos, QR ni acceso de usuarios reales.
- Después de cada pregunta cerrada, un administrador puede descargar resultados agregados CSV/PDF. Compara suma de opciones con total de papeletas y participación; la RPC de resultados aborta ante diferencia entre derechos nuevos y papeletas o si una papeleta/voto no coincide con una opción existente. Guarda ese agregado en el expediente autorizado; no exportes papeletas individuales.
- Reconciliación final: por pregunta, `derechos_consumidos = papeletas_nuevas`; `total_papeletas = suma de votos por opción`, incluyendo votos legacy solo según el procedimiento aprobado. No declares un resultado definitivo si el RPC falla, hay diferencia, el proveedor no confirma escrituras o faltan los datos de cierre. No borres votos para “arreglar” números.

## Lista de aprobación el día previo

- [ ] Responsable organizador confirmó uso no comercial de Vercel Hobby; o aprobó alojamiento estático alternativo, dominio y DNS.
- [ ] Titular confirmó plan, actividad reciente, región, latencia, cuotas restantes y consumo compartido de Supabase y Vercel.
- [ ] Migración y rollback revisados contra schema real y probados en copia desechable; la organización autorizó manualmente cualquier cambio remoto.
- [ ] Auth/allowlist, MFA/políticas de sesión, RLS, permisos anon y respuestas de error probados con usuarios sintéticos.
- [ ] Backup cifrado generado y restauración ensayada en copia aislada; acceso y expiración de custodia definidos.
- [ ] Carga sintética pasó 500 envíos en 1 s, 500 en 10/30 s, duplicados concurrentes, cierre durante envío, respuesta perdida, reconexión y 750/1000 solo si los límites del entorno lo permiten.
- [ ] Reconciliación exacta en todas las rondas sintéticas; p95/p99 y actualización de pantalla anotados con región/red/cuotas reales.
- [ ] Ensayo con 500 dispositivos o sustituto representativo en el Wi-Fi del recinto, 2 o más administradores y la pantalla; canal alternativo probado.
- [ ] QR HTTPS probado, códigos nuevos distribuidos sin asociación nominal, móvil y lector de pantalla revisados.
- [ ] Presidencia acordó criterio de votación, resultados en vivo (apagados por defecto), cierre, desempates y plan manual sin conteo doble.
- [ ] Versión congelada, despliegues bloqueados durante el evento, responsables y contactos disponibles.

**Si alguna casilla de seguridad, integridad, capacidad o recuperación queda sin probar, no marcar la aplicación como apta.**
