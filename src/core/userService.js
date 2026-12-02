/**
 * Servicio de usuarios y autenticación:
 * - Registro inicial en primer uso (`USR-XXXXXX` + contraseña SHA-256 con sal).
 * - Inicio de sesión de usuario por código `USR-XXXXXX` o nombre + contraseña.
 * - Gestión de contraseñas de usuarios por el Administrador (búsqueda por nombre y área).
 * - Gestión de contraseña propia del Administrador (`configuracion/admin` o almacenamiento local).
 */

import { construirDocumentoUsuario } from './firestoreSchema.js';
import {
  comparacionConstante,
  crearHashPassword,
  sha256Hex,
  verificarHashPassword
} from './authCrypto.js';
import {
  esCodigoUsuarioValido,
  normalizarFechaOpcional,
  validarPassword,
  validarRegistroUsuario
} from '../modules/tickets/ticketRules.js';
import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from './firebaseClient.js';

export const CLAVE_PERFIL_LOCAL = 'sistema_tickets_perfil_v1';
export const CLAVE_SESION_USUARIO = 'sistema_tickets_user_session_v1';
const CLAVE_USUARIOS_LOCAL_DB = 'sistema_tickets_local_usuarios_v1';
const CLAVE_ADMIN_LOCAL_CONFIG = 'sistema_tickets_local_admin_v1';
const EVENTO_USUARIOS_LOCALES = 'sistema_tickets_usuarios_locales_actualizados';

function guardarJsonLocal(clave, valor) {
  globalThis.localStorage.setItem(clave, JSON.stringify(valor));
}

function leerJsonLocal(clave, fallback = null) {
  try {
    const crudo = globalThis.localStorage.getItem(clave);
    return crudo ? JSON.parse(crudo) : fallback;
  } catch {
    return fallback;
  }
}

function leerUsuariosLocalesMapa() {
  const mapa = leerJsonLocal(CLAVE_USUARIOS_LOCAL_DB, {});
  return mapa && typeof mapa === 'object' ? mapa : {};
}

function guardarUsuariosLocalesMapa(mapa) {
  guardarJsonLocal(CLAVE_USUARIOS_LOCAL_DB, mapa);
  notificarCambioLocal(EVENTO_USUARIOS_LOCALES, { total: Object.keys(mapa).length });
}

function sanitizarUsuarioParaUI(usuario) {
  if (!usuario) return null;
  return {
    user_id: usuario.user_id,
    nombre_apellido: usuario.nombre_apellido,
    area_trabajo: usuario.area_trabajo,
    deshabilitado: Boolean(usuario.deshabilitado),
    creado_en: usuario.creado_en || null,
    actualizado_en: usuario.actualizado_en || null,
    password_actualizada_en: usuario.password_actualizada_en || null,
    tiene_password: Boolean(usuario.password_hash && usuario.password_salt)
  };
}

function ordenarUsuariosDesc(lista) {
  return [...lista].sort((a, b) => {
    const msA = normalizarFechaOpcional(a?.creado_en)?.getTime() ?? 0;
    const msB = normalizarFechaOpcional(b?.creado_en)?.getTime() ?? 0;
    return msB - msA;
  });
}

function guardarSesionActiva(perfil) {
  const perfilLimpio = {
    user_id: perfil.user_id,
    nombre_apellido: perfil.nombre_apellido,
    area_trabajo: perfil.area_trabajo,
    creado_en: perfil.creado_en || null
  };
  guardarJsonLocal(CLAVE_PERFIL_LOCAL, perfilLimpio);
  globalThis.sessionStorage.setItem(CLAVE_SESION_USUARIO, JSON.stringify({ user_id: perfil.user_id }));
  return perfilLimpio;
}

/**
 * Obtiene el perfil recordado en el equipo local si existe y es íntegro.
 *
 * @returns {{ user_id: string, nombre_apellido: string, area_trabajo: string, creado_en: string | null } | null}
 */
export function obtenerPerfilLocal() {
  const perfil = leerJsonLocal(CLAVE_PERFIL_LOCAL, null);
  if (!perfil || !esCodigoUsuarioValido(perfil.user_id)) {
    return null;
  }

  const validacion = validarRegistroUsuario(perfil);
  if (!validacion.valido) {
    return null;
  }

  return {
    user_id: perfil.user_id,
    nombre_apellido: validacion.datosLimpios.nombre_apellido,
    area_trabajo: validacion.datosLimpios.area_trabajo,
    creado_en: perfil.creado_en || null
  };
}

/**
 * Retorna el perfil autenticado en la sesión actual del navegador,
 * o `null` si aún no ha iniciado sesión con su contraseña.
 */
export function obtenerSesionActivaUsuario() {
  const perfil = obtenerPerfilLocal();
  if (!perfil) return null;

  try {
    const crudo = globalThis.sessionStorage.getItem(CLAVE_SESION_USUARIO);
    const sesion = crudo ? JSON.parse(crudo) : null;
    if (sesion?.user_id === perfil.user_id) {
      return perfil;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Cierra la sesión activa del usuario actual (mantiene el código recordado en el equipo
 * para facilitar el siguiente inicio de sesión con contraseña).
 */
export function cerrarSesionUsuario() {
  globalThis.sessionStorage.removeItem(CLAVE_SESION_USUARIO);
}

/**
 * Registra un nuevo usuario en primer uso con contraseña propia:
 * 1. Valida `nombre_apellido`, `area_trabajo` (texto libre) y contraseña (mín. 6 caracteres).
 * 2. Genera el código único `USR-XXXXXX` y deriva el hash SHA-256 con sal aleatoria.
 * 3. Persiste en Firestore (`usuarios/{user_id}`) o almacenamiento local.
 * 4. Inicia la sesión del usuario en el navegador.
 *
 * @param {{ nombre_apellido: string, area_trabajo: string, password: string, confirmar_password?: string }} datos
 */
export async function registrarUsuarioInicial(datos) {
  const valPerfil = validarRegistroUsuario(datos);
  if (!valPerfil.valido) {
    throw new Error(valPerfil.errores.join(' '));
  }

  const valPass = validarPassword(datos.password, datos.confirmar_password);
  if (!valPass.valido) {
    throw new Error(valPass.errores.join(' '));
  }

  const ahora = new Date();
  const { hash, salt } = await crearHashPassword(valPass.password);
  const docBase = construirDocumentoUsuario(
    {
      ...valPerfil.datosLimpios,
      password_hash: hash,
      password_salt: salt
    },
    ahora,
    (d) => d.toISOString()
  );

  const contexto = await obtenerContextoDatos();
  let enColaOffline = false;

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const payloadFirestore = construirDocumentoUsuario(
      {
        ...valPerfil.datosLimpios,
        user_id: docBase.user_id,
        password_hash: hash,
        password_salt: salt
      },
      ahora,
      (d) => Timestamp.fromDate(d)
    );
    const refUsuario = doc(contexto.db, COLECCIONES.USUARIOS, docBase.user_id);
    const estadoEscritura = await resolverEscrituraConSoporteOffline(setDoc(refUsuario, payloadFirestore));
    enColaOffline = estadoEscritura.enColaOffline;
  } else {
    const usuariosLocales = leerUsuariosLocalesMapa();
    usuariosLocales[docBase.user_id] = docBase;
    guardarUsuariosLocalesMapa(usuariosLocales);
  }

  const perfil = guardarSesionActiva(docBase);

  return {
    perfil,
    modo: contexto.modo,
    enColaOffline
  };
}

async function buscarUsuarioParaLogin(identificador) {
  const limpio = String(identificador ?? '').trim();
  if (!limpio) {
    throw new Error('Ingresa tu código USR-XXXXXX o tu Nombre y Apellido.');
  }

  const contexto = await obtenerContextoDatos();
  const esCodigo = esCodigoUsuarioValido(limpio.toUpperCase());

  if (contexto.modo === 'firebase') {
    const { collection, doc, getDoc, getDocs } = contexto.firestore;

    if (esCodigo) {
      const snap = await getDoc(doc(contexto.db, COLECCIONES.USUARIOS, limpio.toUpperCase()));
      return snap.exists() ? snap.data({ serverTimestamps: 'estimate' }) : null;
    }

    const snapTodos = await getDocs(collection(contexto.db, COLECCIONES.USUARIOS));
    const objetivo = limpio.toLowerCase();
    const coincidencias = snapTodos.docs
      .map((d) => d.data({ serverTimestamps: 'estimate' }))
      .filter((u) => String(u?.nombre_apellido || '').trim().toLowerCase() === objetivo);

    if (coincidencias.length > 1) {
      throw new Error('Existen varios usuarios con ese nombre. Ingresa tu código único USR-XXXXXX.');
    }
    return coincidencias[0] || null;
  }

  const mapa = leerUsuariosLocalesMapa();
  if (esCodigo) {
    return mapa[limpio.toUpperCase()] || null;
  }

  const objetivo = limpio.toLowerCase();
  const coincidencias = Object.values(mapa).filter(
    (u) => String(u?.nombre_apellido || '').trim().toLowerCase() === objetivo
  );

  if (coincidencias.length > 1) {
    throw new Error('Existen varios usuarios con ese nombre. Ingresa tu código único USR-XXXXXX.');
  }
  return coincidencias[0] || null;
}

/**
 * Inicia sesión verificando el identificador (`USR-XXXXXX` o Nombre y Apellido)
 * y la contraseña del usuario contra su hash almacenado.
 *
 * @param {{ identificador: string, password: string }} params
 */
export async function iniciarSesionUsuario({ identificador, password }) {
  const clave = typeof password === 'string' ? password : '';
  if (!clave) {
    throw new Error('Ingresa tu contraseña.');
  }

  const usuario = await buscarUsuarioParaLogin(identificador);
  if (!usuario) {
    throw new Error('No se encontró un usuario registrado con ese código o nombre.');
  }
  if (usuario.deshabilitado) {
    throw new Error('Tu cuenta se encuentra suspendida o deshabilitada. Contacta al Administrador.');
  }

  if (!usuario.password_hash || !usuario.password_salt) {
    throw new Error(
      'Este usuario aún no tiene contraseña asignada. Solicita al Administrador que establezca una clave desde el módulo Usuarios.'
    );
  }

  const coincide = await verificarHashPassword(clave, usuario.password_hash, usuario.password_salt);
  if (!coincide) {
    throw new Error('Contraseña incorrecta. Verifica tus datos o solicita un cambio al Administrador.');
  }

  const creadoStr = normalizarFechaOpcional(usuario.creado_en)?.toISOString() || null;
  const perfil = guardarSesionActiva({
    user_id: usuario.user_id,
    nombre_apellido: usuario.nombre_apellido,
    area_trabajo: usuario.area_trabajo,
    creado_en: creadoStr
  });

  return { perfil };
}

/**
 * Suscribe un listener en tiempo real con todos los usuarios registrados
 * para el módulo Usuarios del Panel de Administración.
 */
export async function escucharTodosLosUsuarios(onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { collection, onSnapshot } = contexto.firestore;
    const consulta = collection(contexto.db, COLECCIONES.USUARIOS);

    return onSnapshot(
      consulta,
      { includeMetadataChanges: true },
      (snapshot) => {
        const usuarios = snapshot.docs.map((docSnap) =>
          sanitizarUsuarioParaUI(docSnap.data({ serverTimestamps: 'estimate' }))
        );
        onData({ usuarios: ordenarUsuariosDesc(usuarios), modo: 'firebase' });
      },
      (err) => {
        if (typeof onError === 'function') {
          onError(err);
        }
      }
    );
  }

  const emitirLocal = () => {
    const lista = Object.values(leerUsuariosLocalesMapa()).map(sanitizarUsuarioParaUI);
    onData({ usuarios: ordenarUsuariosDesc(lista), modo: 'local' });
  };

  emitirLocal();
  return suscribirCambioLocal(EVENTO_USUARIOS_LOCALES, emitirLocal);
}

/**
 * Permite al Administrador restablecer la contraseña de un usuario olvidada.
 *
 * @param {{ user_id: string, nueva_password: string, confirmar_password?: string }} params
 */
export async function actualizarPasswordUsuarioPorAdmin({ user_id, nueva_password, confirmar_password }) {
  if (!esCodigoUsuarioValido(user_id)) {
    throw new Error('Código de usuario inválido.');
  }

  const valPass = validarPassword(nueva_password, confirmar_password);
  if (!valPass.valido) {
    throw new Error(valPass.errores.join(' '));
  }

  const ahora = new Date();
  const { hash, salt } = await crearHashPassword(valPass.password);
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc, Timestamp } = contexto.firestore;
    const marca = Timestamp.fromDate(ahora);
    const refUsuario = doc(contexto.db, COLECCIONES.USUARIOS, user_id);
    const estadoEscritura = await resolverEscrituraConSoporteOffline(
      updateDoc(refUsuario, {
        password_hash: hash,
        password_salt: salt,
        password_actualizada_en: marca,
        actualizado_en: marca
      })
    );
    return { modo: 'firebase', enColaOffline: estadoEscritura.enColaOffline };
  }

  const mapa = leerUsuariosLocalesMapa();
  if (!mapa[user_id]) {
    throw new Error(`No se encontró el usuario ${user_id}.`);
  }

  const iso = ahora.toISOString();
  mapa[user_id] = {
    ...mapa[user_id],
    password_hash: hash,
    password_salt: salt,
    password_actualizada_en: iso,
    actualizado_en: iso
  };
  guardarUsuariosLocalesMapa(mapa);
  return { modo: 'local', enColaOffline: false };
}

/**
 * Habilita o deshabilita un usuario solicitante (`USR-XXXXXX`).
 */
export async function cambiarEstadoUsuarioPorAdmin({ user_id, deshabilitado }) {
  if (!esCodigoUsuarioValido(user_id)) {
    throw new Error('Código de usuario inválido.');
  }
  const flag = Boolean(deshabilitado);
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, updateDoc, Timestamp } = contexto.firestore;
    const refUsuario = doc(contexto.db, COLECCIONES.USUARIOS, user_id);
    const res = await resolverEscrituraConSoporteOffline(
      updateDoc(refUsuario, {
        deshabilitado: flag,
        actualizado_en: Timestamp.fromDate(ahora)
      })
    );
    return { modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const mapa = leerUsuariosLocalesMapa();
  if (!mapa[user_id]) {
    throw new Error(`No se encontró el usuario ${user_id}.`);
  }
  mapa[user_id] = {
    ...mapa[user_id],
    deshabilitado: flag,
    actualizado_en: ahora.toISOString()
  };
  guardarUsuariosLocalesMapa(mapa);
  return { modo: 'local', enColaOffline: false };
}

/**
 * Elimina definitivamente un usuario solicitante (`USR-XXXXXX`).
 */
export async function eliminarUsuarioPorAdmin(user_id) {
  if (!esCodigoUsuarioValido(user_id)) {
    throw new Error('Código de usuario inválido.');
  }
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, deleteDoc } = contexto.firestore;
    const refUsuario = doc(contexto.db, COLECCIONES.USUARIOS, user_id);
    const res = await resolverEscrituraConSoporteOffline(deleteDoc(refUsuario));
    return { modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  const mapa = leerUsuariosLocalesMapa();
  if (!mapa[user_id]) {
    throw new Error(`No se encontró el usuario ${user_id}.`);
  }
  delete mapa[user_id];
  guardarUsuariosLocalesMapa(mapa);
  return { modo: 'local', enColaOffline: false };
}

/**
 * Permite al usuario recuperar su código `USR-XXXXXX` ingresando Nombre/Apellido y Área de trabajo.
 */
export async function recuperarCodigoUsuario({ nombre_apellido, area_trabajo }) {
  const nombreObj = String(nombre_apellido || '').trim().toLowerCase();
  const areaObj = String(area_trabajo || '').trim().toLowerCase();
  if (!nombreObj || !areaObj) {
    throw new Error('Ingresa tu Nombre y Apellido junto con tu Área de trabajo para buscar tu código.');
  }

  const contexto = await obtenerContextoDatos();
  let lista = [];

  if (contexto.modo === 'firebase') {
    const { collection, getDocs } = contexto.firestore;
    const snap = await getDocs(collection(contexto.db, COLECCIONES.USUARIOS));
    lista = snap.docs.map((d) => d.data({ serverTimestamps: 'estimate' }));
  } else {
    lista = Object.values(leerUsuariosLocalesMapa());
  }

  const coincidencia = lista.find(
    (u) =>
      String(u?.nombre_apellido || '').trim().toLowerCase() === nombreObj &&
      String(u?.area_trabajo || '').trim().toLowerCase() === areaObj
  );

  if (!coincidencia) {
    throw new Error('No se encontró un usuario registrado con ese Nombre y Área de trabajo.');
  }
  if (coincidencia.deshabilitado) {
    throw new Error('La cuenta encontrada se encuentra suspendida. Contacta al Administrador.');
  }

  return {
    user_id: coincidencia.user_id,
    nombre_apellido: coincidencia.nombre_apellido,
    area_trabajo: coincidencia.area_trabajo
  };
}

/**
 * Escucha en tiempo real el estado (habilitado/suspendido) del usuario autenticado en el portal.
 */
export async function escucharPerfilUsuario(userId, onData, onError) {
  if (!esCodigoUsuarioValido(userId)) {
    return () => {};
  }
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, onSnapshot } = contexto.firestore;
    const refUsuario = doc(contexto.db, COLECCIONES.USUARIOS, userId);
    return onSnapshot(
      refUsuario,
      { includeMetadataChanges: true },
      (snap) => {
        const data = snap.exists() ? sanitizarUsuarioParaUI(snap.data({ serverTimestamps: 'estimate' })) : null;
        onData({ usuario: data, existe: snap.exists() });
      },
      (err) => {
        if (typeof onError === 'function') onError(err);
      }
    );
  }

  const emitirLocal = () => {
    const mapa = leerUsuariosLocalesMapa();
    const raw = mapa[userId] || null;
    onData({ usuario: sanitizarUsuarioParaUI(raw), existe: Boolean(raw) });
  };
  emitirLocal();
  return suscribirCambioLocal(EVENTO_USUARIOS_LOCALES, emitirLocal);
}

async function leerConfigAdmin() {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, getDoc } = contexto.firestore;
    try {
      const snap = await getDoc(doc(contexto.db, COLECCIONES.CONFIGURACION, 'admin'));
      if (snap.exists()) {
        return snap.data({ serverTimestamps: 'estimate' });
      }
    } catch (error) {
      console.warn('[Admin Auth] Usando respaldo local de configuración admin:', error?.message || error);
    }
  }

  return leerJsonLocal(CLAVE_ADMIN_LOCAL_CONFIG, null);
}

/**
 * Indica si la cuenta de administración ya tiene contraseña personalizada guardada
 * o sigue usando la clave inicial por defecto.
 */
export async function obtenerEstadoPasswordAdmin() {
  const contexto = await obtenerContextoDatos();
  const configGuardada = await leerConfigAdmin();
  const tienePasswordPersonalizada = Boolean(configGuardada?.password_hash);

  return {
    tienePasswordPersonalizada,
    usaClaveEjemplo: !tienePasswordPersonalizada && contexto.usaClaveEjemplo,
    claveEjemplo: contexto.claveSoporte
  };
}

/**
 * Verifica la contraseña del Administrador comparando su hash SHA-256
 * (contra `configuracion/admin` / almacenamiento local, o contra el hash SHA-256
 * de la clave inicial en `soporteConfig.claveAcceso` si aún no se ha personalizado).
 *
 * @param {string} claveIngresada
 * @returns {Promise<boolean>}
 */
export async function verificarPasswordAdmin(claveIngresada) {
  const clave = typeof claveIngresada === 'string' ? claveIngresada : '';
  if (!clave) return false;

  const configGuardada = await leerConfigAdmin();
  if (configGuardada?.password_hash) {
    return verificarHashPassword(clave, configGuardada.password_hash, configGuardada.password_salt || '');
  }

  const contexto = await obtenerContextoDatos();
  const [hashIngresada, hashInicial] = await Promise.all([
    sha256Hex(clave.trim()),
    sha256Hex(String(contexto.claveSoporte || '').trim())
  ]);
  return comparacionConstante(hashIngresada, hashInicial);
}

/**
 * Cambia y persiste la contraseña propia del Administrador.
 *
 * @param {{ claveActual: string, nuevaPassword: string, confirmarPassword?: string }} params
 */
export async function guardarPasswordAdmin({ claveActual, nuevaPassword, confirmarPassword }) {
  const actualValida = await verificarPasswordAdmin(claveActual);
  if (!actualValida) {
    throw new Error('La contraseña actual de administración es incorrecta.');
  }

  const valPass = validarPassword(nuevaPassword, confirmarPassword);
  if (!valPass.valido) {
    throw new Error(valPass.errores.join(' '));
  }

  const ahora = new Date();
  const { hash, salt } = await crearHashPassword(valPass.password);
  const contexto = await obtenerContextoDatos();
  let enColaOffline = false;

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const marca = Timestamp.fromDate(ahora);
    const refAdmin = doc(contexto.db, COLECCIONES.CONFIGURACION, 'admin');
    const res = await resolverEscrituraConSoporteOffline(
      setDoc(refAdmin, {
        password_hash: hash,
        password_salt: salt,
        actualizado_en: marca
      })
    );
    enColaOffline = res.enColaOffline;
  }

  guardarJsonLocal(CLAVE_ADMIN_LOCAL_CONFIG, {
    password_hash: hash,
    password_salt: salt,
    actualizado_en: ahora.toISOString()
  });

  return { modo: contexto.modo, enColaOffline };
}
