/**
 * Álbum del Agasajo Navideño 2026 - Asociación de Árbitros Independiente Quito
 * Las fotos se guardan en una carpeta del Google Drive de quien publica la aplicación.
 */
const NOMBRE_CARPETA = 'Album Agasajo Navideño 2026';
const MAX_BYTES = 8 * 1024 * 1024;

/** Respuesta JSON para la página alojada fuera de Google. */
function json_(funcion) {
  let r;
  try { r = { ok: true, datos: funcion() }; } catch (e) { r = { ok: false, error: e.message }; }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  return json_(() => {
    const d = JSON.parse(e.postData.contents);
    return subirFoto(d.foto, d.autor);
  });
}

function doGet(e) {
  if (e && e.parameter && e.parameter.api === 'lista') return json_(listarFotos);
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Agasajo Navideño 2026')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Devuelve la carpeta del álbum; la crea y la comparte (solo lectura) la primera vez. */
function obtenerCarpeta_() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('CARPETA_ID');
  if (id) return DriveApp.getFolderById(id);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    id = props.getProperty('CARPETA_ID');
    if (id) return DriveApp.getFolderById(id);
    const carpeta = DriveApp.createFolder(NOMBRE_CARPETA);
    carpeta.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    props.setProperty('CARPETA_ID', carpeta.getId());
    return carpeta;
  } finally {
    lock.releaseLock();
  }
}

/** Recibe una foto JPEG en base64 y la guarda. */
function subirFoto(base64, autor) {
  if (typeof base64 !== 'string' || base64.length > MAX_BYTES * 1.4) {
    throw new Error('La foto es demasiado grande.');
  }
  const bytes = Utilities.base64Decode(base64);
  // Todo JPEG empieza con los bytes FF D8 (en Apps Script los bytes tienen signo).
  if ((bytes[0] & 255) !== 0xFF || (bytes[1] & 255) !== 0xD8) {
    throw new Error('El archivo no es una foto válida.');
  }
  const nombre = String(autor || '').replace(/[^\p{L}\p{N} .-]/gu, '').trim().slice(0, 40);
  const archivo = Date.now() + '__' + nombre + '.jpg';
  const f = obtenerCarpeta_().createFile(Utilities.newBlob(bytes, 'image/jpeg', archivo));
  CacheService.getScriptCache().remove('fotos');
  return { id: f.getId(), autor: nombre };
}

/** Lista de fotos (más recientes primero), enlace a la carpeta y dirección de la página. */
function listarFotos() {
  const cache = CacheService.getScriptCache();
  const guardado = cache.get('fotos');
  if (guardado) return JSON.parse(guardado);
  const carpeta = obtenerCarpeta_();
  const fotos = [];
  const it = carpeta.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const m = f.getName().match(/^(\d+)__(.*)\.jpg$/);
    if (m) fotos.push({ id: f.getId(), autor: m[2], t: Number(m[1]) });
  }
  fotos.sort((a, b) => b.t - a.t);
  const r = { fotos: fotos, carpeta: carpeta.getUrl(), pagina: ScriptApp.getService().getUrl() };
  try { cache.put('fotos', JSON.stringify(r), 30); } catch (e) { /* lista muy larga: sin caché */ }
  return r;
}
