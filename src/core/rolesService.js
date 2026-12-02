/**
 * Servicio de Roles y Permisos Granulares (`configuracion/roles`)
 * en Cloud Firestore y modo local (`localStorage` + `BroadcastChannel`).
 */

import { crearHashPassword, verificarHashPassword } from './authCrypto.js';
import {
  COLECCIONES,
  notificarCambioLocal,
  obtenerContextoDatos,
  resolverEscrituraConSoporteOffline,
  suscribirCambioLocal
} from './firebaseClient.js';
import {
  ROLES_DEFECTO,
  crearSesionSuperAdmin,
  normalizarListaRoles
} from './rolesRules.js';
import { verificarPasswordAdmin } from './userService.js';

const CLAVE_ROLES_LOCAL_DB = 'sistema_tickets_local_roles_v1';
const EVENTO_ROLES_LOCAL = 'sistema_tickets_roles_actualizados';

function leerRolesLocales() {
  try {
    const crudo = globalThis.localStorage.getItem(CLAVE_ROLES_LOCAL_DB);
    const parsed = crudo ? JSON.parse(crudo) : null;
    if (parsed && Array.isArray(parsed.roles)) {
      return normalizarListaRoles(parsed.roles);
    }
  } catch {
    // fallback
  }
  return normalizarListaRoles(ROLES_DEFECTO);
}

export async function obtenerRolesDisponibles() {
  const contexto = await obtenerContextoDatos();
  if (contexto.modo === 'firebase') {
    try {
      const { doc, getDoc } = contexto.firestore;
      const snap = await getDoc(doc(contexto.db, COLECCIONES.CONFIGURACION, 'roles'));
      if (snap.exists() && Array.isArray(snap.data()?.roles)) {
        return normalizarListaRoles(snap.data().roles);
      }
    } catch {
      // fallback a defecto
    }
  }
  return leerRolesLocales();
}

export async function escucharRoles(onData, onError) {
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, onSnapshot } = contexto.firestore;
    const refRoles = doc(contexto.db, COLECCIONES.CONFIGURACION, 'roles');
    return onSnapshot(
      refRoles,
      { includeMetadataChanges: true },
      (snap) => {
        const roles = snap.exists() && Array.isArray(snap.data()?.roles)
          ? normalizarListaRoles(snap.data().roles)
          : normalizarListaRoles(ROLES_DEFECTO);
        onData({ roles, modo: 'firebase' });
      },
      (err) => {
        if (typeof onError === 'function') onError(err);
      }
    );
  }

  const emitirLocal = () => {
    onData({ roles: leerRolesLocales(), modo: 'local' });
  };

  emitirLocal();
  return suscribirCambioLocal(EVENTO_ROLES_LOCAL, emitirLocal);
}

export async function guardarRoles(roles = []) {
  const limpios = normalizarListaRoles(roles);
  const ahora = new Date();
  const contexto = await obtenerContextoDatos();

  if (contexto.modo === 'firebase') {
    const { doc, setDoc, Timestamp } = contexto.firestore;
    const refRoles = doc(contexto.db, COLECCIONES.CONFIGURACION, 'roles');
    const payload = {
      roles: limpios,
      actualizadoEn: Timestamp.fromDate(ahora)
    };
    const res = await resolverEscrituraConSoporteOffline(setDoc(refRoles, payload));
    return { roles: limpios, modo: 'firebase', enColaOffline: res.enColaOffline };
  }

  globalThis.localStorage.setItem(
    CLAVE_ROLES_LOCAL_DB,
    JSON.stringify({ roles: limpios, actualizadoEn: ahora.toISOString() })
  );
  notificarCambioLocal(EVENTO_ROLES_LOCAL, { total: limpios.length });
  return { roles: limpios, modo: 'local', enColaOffline: false };
}

export async function crearCredencialRol(clave) {
  const texto = typeof clave === 'string' ? clave.trim() : '';
  if (texto.length < 6) {
    throw new Error('La clave del perfil debe tener al menos 6 caracteres.');
  }
  return crearHashPassword(texto);
}

export async function autenticarPerfilWorkspace({ perfilId = 'superadmin', clave }) {
  const claveLimpia = typeof clave === 'string' ? clave.trim() : '';
  if (!claveLimpia) {
    throw new Error('Ingresa la clave de acceso.');
  }

  if (!perfilId || perfilId === 'superadmin') {
    const ok = await verificarPasswordAdmin(claveLimpia);
    if (!ok) {
      throw new Error('Contraseña de Súper Administrador incorrecta.');
    }
    return crearSesionSuperAdmin();
  }

  const roles = await obtenerRolesDisponibles();
  const rol = roles.find((r) => r.id === perfilId);
  if (!rol) {
    throw new Error('El perfil seleccionado no existe.');
  }
  if (!rol.activo) {
    throw new Error('Este perfil se encuentra desactivado.');
  }
  if (!rol.password_hash || !rol.password_salt) {
    throw new Error('Este perfil aún no tiene clave configurada. Solicita al Súper Administrador asignarle una.');
  }

  const coincide = await verificarHashPassword(claveLimpia, rol.password_hash, rol.password_salt);
  if (!coincide) {
    throw new Error(`Clave incorrecta para el perfil ${rol.nombre}.`);
  }

  return {
    tipo: 'rol',
    id: rol.id,
    nombre: rol.nombre,
    permisos: { ...rol.permisos }
  };
}
