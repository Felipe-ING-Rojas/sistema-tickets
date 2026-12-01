# Sistema de Tickets Local + Firebase Firestore

Aplicación web local modular (HTML5 + CSS3 + JavaScript ES Modules) con soporte offline en **Cloud Firestore** (`persistentLocalCache` + `persistentMultipleTabManager`), diseñada bajo zona horaria obligatoria `America/Santiago`.

---

## Acceso Rápido al Dashboard de Soporte y Credenciales

### 1. Credenciales del Administrador / Soporte
- **Clave inicial por defecto (primer acceso):** `SOPORTE-2026` (o la definida en `soporteConfig.claveAcceso`).
- **Contraseña propia del Administrador:** al ingresar al Panel de Soporte, haz clic en **"Cambiar clave Admin"** en la barra lateral para definir y guardar tu contraseña personal (almacenada con hash SHA-256 + sal en Firestore `configuracion/admin` o almacenamiento local).
- **Gestión de contraseñas de usuarios:** desde el módulo **Usuarios** del Panel de Soporte, busca al usuario por su **Nombre y Apellido** y **Área de trabajo** para restablecerle la clave (manual o con generador de clave temporal) si olvidó su contraseña.

### 2. Cómo levantar la aplicación y ver el Dashboard

Debido a que el proyecto usa **JavaScript ES Modules** (`type="module"`), debes abrirlo mediante un servidor HTTP local (no funciona abriendo el archivo directamente con `file://`).

1. Abre una terminal en la carpeta del proyecto (`sistema-tickets`) y ejecuta:

   ```bash
   python -m http.server 4173 --bind 127.0.0.1
   ```

2. Abre en tu navegador:
   - **Panel de Soporte (Dashboard):** http://127.0.0.1:4173/soporte.html
     - Ingresa la clave `SOPORTE-2026` (o la que hayas definido en `firebase-config.js`).
   - **Vista de Usuario (Portal):** http://127.0.0.1:4173/index.html
   - **Suite de Pruebas Unitarias (`ticketRules.js`):** http://127.0.0.1:4173/tests/ticketRules.test.html
   - **Simulador QA (casos borde 24 h / 48 h en modo local):** http://127.0.0.1:4173/tests/qa-panel.html

*(También puedes acceder a la Vista de Usuario desde el enlace **"Ir a Vista de Usuario"** en la barra lateral del Panel de Soporte).*

---

## Configuración de Firebase (Producción / Multiusuario)

Mientras no exista `firebase-config.js` (o mantenga los valores de ejemplo), la aplicación funciona en **modo local temporal** usando `localStorage` y `BroadcastChannel` para sincronizar pestañas en el mismo navegador.

Para conectar Cloud Firestore real con persistencia offline entre equipos:

1. Crea un proyecto en [Firebase Console](https://console.firebase.google.com/) y habilita **Cloud Firestore**.
2. Copia `firebase-config.example.js` a `firebase-config.js` y completa `firebaseConfig` con las credenciales de tu app web y `soporteConfig.claveAcceso` con tu clave real.
3. Despliega las reglas e índices incluidos en el proyecto:
   - **Reglas de seguridad:** [firestore.rules](firestore.rules)
   - **Índices compuestos:** [firestore.indexes.json](firestore.indexes.json)
     - Si usas Firebase CLI:
       ```bash
       firebase deploy --only firestore:rules,firestore:indexes
       ```
     - Si los creas manualmente en Firestore Console, asegúrate de crear los índices compuestos en la colección `tickets`:
       1. `user_id` (ASC) + `creado_en` (DESC)
       2. `estado` (ASC) + `creado_en` (DESC)
       3. `estado` (ASC) + `creado_en` (ASC)
       4. `estado` (ASC) + `vence_en` (ASC)
       5. `estado` (ASC) + `resuelto_en` (DESC)

---

## Módulos y Reglas de Negocio

- **Vista de Usuario (`index.html`):**
  - En el primer uso del equipo exige registrar **Nombre y Apellido** y **Área de trabajo** (texto libre, sin listas predefinidas).
  - Genera un código único `USR-XXXXXX`, lo registra en `usuarios` y lo persiste localmente.
  - Permite crear tickets (`pendiente`, plazo inicial `24 h`, tope máximo `48 h`) y ver el historial en tiempo real filtrado por `user_id`, mostrando las notas de resolución al instante.
- **Panel de Soporte (`soporte.html`):**
  - **Alerta al ingresar:** avisa de inmediato si existen tickets pendientes que superaron las `24 h`.
  - **Inicio (Home):** tarjetas KPI del mes actual (`Resueltos`, `Pendientes activos`, `Vencidos > 24 h`, `Nulos`, `Rechazados`), tiempo promedio de resolución (horas/minutos), porcentaje resuelto dentro de `24 h` y gráficos en tiempo real por estado y por área de trabajo.
  - **Tickets Nuevos:** únicamente tickets creados en el día calendario actual (`00:00` a `23:59` `America/Santiago`) en estado `pendiente`.
  - **Pendientes:** tickets de días anteriores migrados automáticamente al pasar las `00:00`, ordenados por urgencia, con tiempo abierto y marcados en rojo cuando superan `24 h`.
  - **Acciones:** **Resolver**, **Rechazar** o **Anular** (con comentario obligatorio) y **Extender plazo** con tope estricto de `48 h` desde la creación original.

---

## Estructura del Proyecto

```text
sistema-tickets/
├── README.md
├── .gitignore
├── firebase-config.example.js      # Plantilla Firebase + soporteConfig + caché offline
├── firestore.indexes.json          # Índices compuestos de Firestore
├── firestore.rules                 # Reglas de seguridad Firestore
├── index.html                      # Vista de Usuario
├── soporte.html                    # Panel de Soporte (Dashboard)
├── src/
│   ├── schemas/firestoreSchema.js  # Esquema y constructores de documentos
│   ├── services/
│   │   ├── firebaseClient.js       # Conexión Firebase / fallback local
│   │   ├── ticketService.js        # CRUD y listeners en tiempo real
│   │   └── userService.js          # Perfil local y colección usuarios
│   ├── styles/
│   │   ├── main.css
│   │   └── support.css
│   ├── ui/
│   │   ├── userPortal.js
│   │   └── supportDashboard.js
│   └── utils/
│       └── ticketRules.js          # Reglas puras (America/Santiago, 24h/48h, métricas)
└── tests/
    ├── ticketRules.test.js         # Suite unitaria ESM
    ├── ticketRules.test.html       # Ejecutor visual en navegador
    └── qa-panel.html               # Simulador QA de casos borde (solo modo local)
```
