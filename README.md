# RutaEstudio · MVP

> Convierte tus entregas en un plan semanal ajustado a tu horario laboral, con recordatorios antes de que sea tarde y semáforo de riesgo por materia.

RutaEstudio es el producto mínimo viable del proyecto de emprendimiento (Politécnico Grancolombiano). Está pensado para estudiantes de educación superior virtual que trabajan: conocen sus fechas de entrega, pero no planifican el tiempo que cada entrega requiere frente a su jornada laboral, lo que lleva a entregas tardías, estrés y riesgo de deserción.

**Persona de referencia:** Andrés, 27 años, trabaja 48 h a la semana en un *call center* con turnos rotativos y estudia de noche y los fines de semana.

---

## Novedades de la versión 2.0.0 (diciembre de 2026)

Mejoras derivadas de la prueba con usuarios de la versión 1 (Tabla 22 del informe):

| Hallazgo de la prueba v1 | Cambio en la v2 |
|---|---|
| Crear materias y registrar entregas costaba (T2) | La materia se crea desde el mismo formulario de la entrega («➕ Nueva materia…») y un asistente de 3 pasos guía el primer uso |
| Costaba ubicar los bloques de una entrega en el plan (T3) | Botón **Ver en el plan** en cada entrega y en el aviso de registro: abre la semana correcta y resalta los bloques y el cierre |
| Exportar recordatorios era confuso (T5) | Un solo botón **📅 Agregar todo a mi calendario** (bloques + cierres) y guía para Android, iPhone y computador |
| El tiempo de registro no se identificaba (T6) | Panel **Tiempo de registro** separado de los porcentajes («1,2 min por entrega») con la meta de 5 min |
| Disposición a pagar incierta (H5) | Tarjeta **Plan Premium (COP 9.900 al mes)** con botón de lista de espera |
| — | Service worker «red primero» para que cada versión llegue de inmediato; enlaces editables en `config.js` |


## 1. Qué hace

| Función | Descripción |
|---|---|
| Bienvenida y perfil | Perfil local (nombre, correo opcional, programa) con aviso de privacidad (Ley 1581 de 2012). Botones **Cargar datos de demostración** y **Borrar todos mis datos**. |
| Materias | Crear, editar y eliminar materias con nombre y color. |
| Entregas | Registro rápido: materia, tipo (Foro, Quiz, Trabajo escrito, Parcial, Lectura, Otro), fecha y hora de cierre (por defecto 11:55 p. m.), horas estimadas (valor por defecto según el tipo), horas invertidas y estado. Atajos de fecha, título sugerido y autocompletado. |
| Semana tipo | Agrega de un clic las entregas que se repiten cada semana (lectura el lunes, foro el miércoles, quiz el domingo…), durante 1 a 16 semanas. |
| Mi horario | Turnos de trabajo por día (varios turnos y turnos que cruzan la medianoche), máximo de horas de estudio por día, franja preferida (mañana, tarde o noche), hora más temprana y más tardía, margen de seguridad y tiempo de traslado. Permite cambiar el turno solo en una semana concreta. |
| Plan semanal | Reparte las horas pendientes en bloques de 30 min a 2 h antes de cada cierre, sin chocar con el trabajo. Navegación entre semanas, botón **✓ Hecho** por bloque (suma horas invertidas y recalcula), alerta «faltan X h para cumplir Y» con sugerencias. |
| Semáforo de riesgo | Por entrega y por materia: verde (cabe con holgura), amarillo (cabe justo o cierra en menos de 72 h con trabajo pendiente) y rojo (no cabe o está vencida). |
| Recordatorios | Lista «Próximos cierres» con avisos a 3 días y 1 día, notificaciones del navegador (con permiso y con la app abierta), exportación `.ics` de entregas y del plan con alarmas 3 días y 1 día antes, y enlace «Agregar a Google Calendar» por entrega. |
| Progreso | % de entregas completadas a tiempo, horas planificadas frente a disponibles en la semana, conteo por semáforo y tiempo promedio de registro de una entrega (sirve para validar la hipótesis H4: registrar entregas toma menos de 5 minutos). |
| Opinión | Botón **Danos tu opinión** que abre la URL configurada en `FEEDBACK_URL`. |
| Respaldo | Exportar e importar todos los datos en JSON. |
| PWA | Se puede instalar en el celular o el computador y funciona sin conexión (service worker). |

## 2. Privacidad

- No hay servidor, cuentas ni analítica: **todos los datos se guardan solo en el `localStorage` del navegador** de la persona usuaria.
- Al crear el perfil se muestra el aviso de privacidad y se pide la autorización de tratamiento de datos (Ley 1581 de 2012, Colombia).
- En **Perfil** la persona puede exportar sus datos (JSON), importarlos o borrarlos por completo.

## 3. Estructura de archivos

```
MVP-RutaStudio/
├── index.html             Estructura, navegación y diálogos
├── styles.css             Estilos mobile-first e identidad visual
├── planner.js             Motor de planificación (lógica pura, también se usa en Node)
├── app.js                 Interfaz, almacenamiento, recordatorios, .ics, respaldo
├── manifest.webmanifest   Manifiesto PWA
├── config.js              Enlaces editables (formulario de opinión, lista de espera, precio Premium)
├── sw.js                  Service worker (uso sin conexión)
├── icons/                 logo.svg, icon.svg, íconos PNG 192/512, maskable y apple-touch
├── tests/planner.test.js  21 pruebas del planificador (Node, sin dependencias)
├── package.json           Scripts opcionales: npm test / npm start
├── vercel.json            Cabeceras para un despliegue opcional en Vercel
└── .nojekyll              Evita que GitHub Pages procese el sitio con Jekyll
```

## 4. Cómo usarla

1. Abre la app y crea tu perfil (o pulsa **Cargar datos de demostración** para ver el caso de Andrés).
2. En **Entregas › Materias** agrega tus materias.
3. En **Horario** registra tus turnos de trabajo y cuántas horas puedes estudiar cada día. Si una semana te cambian el turno, edítala en «Cambio de turno en una semana concreta».
4. Registra tus entregas con **+ Nueva entrega** o usa **Semana tipo**.
5. Revisa **Plan**: ahí están tus bloques de estudio. Al terminar uno, pulsa **✓ Hecho**.
6. En **Inicio** revisa el semáforo, los próximos cierres y tu progreso. Activa las notificaciones o exporta el `.ics` a tu calendario.

## 5. Cómo probarla en tu computador

No requiere instalación ni compilación. El service worker necesita `http://localhost` o `https`, así que conviene servir la carpeta:

```bash
python3 -m http.server 8080
# abre http://localhost:8080
```

Pruebas del planificador (Node 16 o superior, sin dependencias):

```bash
node tests/planner.test.js     # o: npm test  → 21 pruebas correctas
```

## 6. Publicación actual

- **Servidor de pruebas (GitHub Pages):** https://juanestebanmartinezm.github.io/MVP-RutaStudio/
- **Formulario de opinión (validación de la versión 2):** https://forms.gle/odDdY3fMY4wfEQeu6
- **Lista de espera del plan Premium (COP 9.900 al mes):** https://forms.gle/dGNXmiWCyM4muitM7

## 7. Despliegue en un servidor de pruebas (sitio estático)

La carpeta `mvp/` es el sitio completo: no tiene backend ni paso de compilación. Todas las rutas son relativas, así que funciona en la raíz de un dominio o en una subcarpeta.

### Opción A · GitHub Pages

1. Crea un repositorio en GitHub (por ejemplo `rutaestudio`).
2. Sube **el contenido** de la carpeta `mvp/` a la raíz del repositorio:
   ```bash
   cd mvp
   git init
   git add .
   git commit -m "RutaEstudio MVP"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/rutaestudio.git
   git push -u origin main
   ```
3. En GitHub ve a **Settings › Pages**.
4. En **Build and deployment › Source** elige **Deploy from a branch**, rama `main` y carpeta `/ (root)`. Guarda.
5. Espera 1 o 2 minutos. La app quedará en `https://TU_USUARIO.github.io/rutaestudio/`.

### Opción B · Netlify

1. Entra a <https://app.netlify.com/drop>.
2. Arrastra la carpeta `mvp/` a la página.
3. Netlify publica el sitio y entrega una URL `https://nombre-aleatorio.netlify.app` (puedes cambiar el nombre en **Site configuration › Change site name**).
4. Alternativa con repositorio: **Add new site › Import an existing project**, elige el repositorio, deja vacío el comando de *build* y usa como *publish directory* `.` (o `mvp` si subiste la carpeta completa).

### Opción C · Vercel

1. Sube el proyecto a GitHub (pasos de la opción A).
2. En <https://vercel.com/new> importa el repositorio.
3. En **Framework Preset** elige **Other**; deja vacíos *Build Command* y *Output Directory*. Si subiste la carpeta completa, en **Root Directory** escribe `mvp`.
4. Pulsa **Deploy**. Obtendrás una URL `https://rutaestudio.vercel.app` o similar.
   - Con la CLI: `npm i -g vercel` y luego `cd mvp && vercel --prod`.

### Después de publicar

- Abre la URL en el celular: el navegador ofrecerá **Instalar** o **Agregar a pantalla de inicio**.
- Desde la versión 2 el service worker usa «red primero»: cada versión publicada llega de inmediato. Aun así, al publicar una versión nueva cambia el nombre de la caché en `sw.js` (`const CACHE = 'rutaestudio-v2.0.1'`) para limpiar la anterior.

## 8. Configuración

- **Enlaces y precio:** edita `config.js` (se puede hacer desde GitHub con el ícono del lápiz): `FEEDBACK_URL` (botón «Danos tu opinión»), `WAITLIST_URL` (botón de la lista de espera Premium) y `PREMIUM_PRICE`. Si un enlace es `#`, el botón muestra un aviso de que se habilitará pronto.
- **Parámetros del planificador:** en `planner.js`, objeto `DEFAULTS` (bloque mínimo y máximo, pausa entre bloques, margen de seguridad, traslado).

## 9. Cómo funciona el algoritmo de planificación

1. Para cada día entre hoy y el último cierre pendiente calcula los **huecos libres**: la ventana de estudio (hora más temprana a más tardía) menos los turnos de trabajo, con su tiempo de traslado. Los turnos que cruzan la medianoche bloquean también la madrugada del día siguiente, y los cambios de una semana concreta reemplazan el horario base.
2. Ordena los huecos de cada día poniendo primero la **franja preferida** (mañana, tarde o noche).
3. Recorre los días en orden y, en cada hueco, asigna la entrega pendiente con el **cierre más próximo (EDF)**. Si dos entregas cierran al mismo tiempo, va primero la que tiene más horas restantes.
4. Cada bloque dura entre **30 min y 2 h**, deja **15 min de pausa** con el siguiente, no supera el **máximo diario** (descontando lo ya estudiado ese día) y termina antes del **cierre menos el margen de seguridad** (3 h por defecto).
5. Si algo no cabe, una segunda pasada intenta ubicarlo usando el margen de seguridad: la entrega queda en **amarillo** («cabe justo»).
6. Lo que aún no cabe se reporta como **rojo** con las horas faltantes y sugerencias: subir el máximo diario si hay tiempo libre bloqueado por el tope, ampliar la franja, ajustar la estimación o hablar con el tutor.
7. El plan se recalcula cada vez que cambian las entregas, el horario o se marca un bloque como hecho.

## 10. Limitaciones conocidas (MVP)

- Los datos viven en un solo navegador: no se sincronizan entre dispositivos (para eso se usa el respaldo JSON).
- Las notificaciones del navegador solo funcionan mientras la app está abierta (no hay servidor de *push*). Para avisos garantizados se recomienda exportar el `.ics` al calendario.
- **Los recordatorios por WhatsApp o correo y la sincronización entre dispositivos llegarán con el plan Premium** (requieren cuentas y un servidor). El correo del perfil se guarda localmente para entonces.
- El formato de los campos nativos de fecha y hora (por ejemplo, «p. m.» o «PM») lo define el idioma del navegador; bajo el campo de fecha la app muestra siempre la fecha completa en formato colombiano.
- El plan se calcula con la zona horaria del dispositivo.
