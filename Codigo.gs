/**
 * Álbum del Agasajo Navideño 2026 - Asociación de Árbitros Independiente Quito
 * Las fotos se guardan en una carpeta del Google Drive de quien publica la aplicación.
 */
const NOMBRE_CARPETA = 'Album Agasajo Navideño 2026';
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO = 30 * 1024 * 1024;

/** Respuesta JSON para la página alojada fuera de Google. */
function json_(funcion) {
  let r;
  try { r = { ok: true, datos: funcion() }; } catch (e) { r = { ok: false, error: e.message }; }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  return json_(() => {
    const d = JSON.parse(e.postData.contents);
    if (d.parte) return subirParte(d);
    return d.video ? subirVideo(d.video, d.autor) : subirFoto(d.foto, d.autor);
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
  return guardar_(bytes, 'image/jpeg', 'jpg', autor);
}

/** Recibe un video corto (MP4, MOV, 3GP o WebM) en base64 y lo guarda. */
function subirVideo(base64, autor) {
  if (typeof base64 !== 'string' || base64.length > MAX_VIDEO * 1.4) {
    throw new Error('El video es demasiado grande.');
  }
  const bytes = Utilities.base64Decode(base64);
  const tipo = tipoVideo_(bytes);
  const r = guardar_(bytes, tipo[0], tipo[1], autor);
  r.video = true;
  return r;
}

/** Reconoce el tipo de video por sus primeros bytes. */
function tipoVideo_(bytes) {
  const b = i => bytes[i] & 255;
  const texto = i => String.fromCharCode(b(i), b(i + 1), b(i + 2), b(i + 3));
  if (texto(4) === 'ftyp') {
    const marca = texto(8);
    if (/^(heic|heix|mif1|msf1|avif)$/.test(marca)) throw new Error('El archivo no es un video válido.');
    return marca === 'qt  ' ? ['video/quicktime', 'mov'] : ['video/mp4', 'mp4'];
  } else if (b(0) === 0x1A && b(1) === 0x45 && b(2) === 0xDF && b(3) === 0xA3) {
    return ['video/webm', 'webm'];
  }
  throw new Error('El archivo no es un video válido.');
}

/**
 * Recibe un video de cualquier tamaño por partes y las pasa a Drive (carga reanudable).
 * d: { subida, parte (base64), inicio, total, autor, reintento }
 * Devuelve { sigue: byte } mientras faltan partes, o { id, autor, video } al terminar.
 */
function subirParte(d) {
  const clave = 'subida_' + String(d.subida).replace(/[^\w-]/g, '').slice(0, 60);
  const total = Number(d.total), inicio = Number(d.inicio);
  if (!(total > 0) || !(inicio >= 0) || String(d.parte).length > MAX_BYTES * 1.4) throw new Error('Envío no válido.');
  const cache = CacheService.getScriptCache();
  const autor = limpiar_(d.autor);
  let sesion = cache.get(clave);
  if (sesion && d.reintento) {
    // La parte pudo haber llegado aunque se perdiera la respuesta: Drive dice por dónde va.
    const estado = respuesta_(enviar_(sesion, 'bytes */' + total), autor);
    if (estado.id || estado.sigue !== inicio) return estado;
  }
  const bytes = Utilities.base64Decode(d.parte);
  if (!sesion) {
    if (inicio !== 0) throw new Error('La subida expiró.');
    sesion = abrirSesion_(tipoVideo_(bytes), total, autor);
    cache.put(clave, sesion, 21600);
  }
  return respuesta_(enviar_(sesion, 'bytes ' + inicio + '-' + (inicio + bytes.length - 1) + '/' + total, bytes), autor);
}

function abrirSesion_(tipo, total, autor) {
  const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'X-Upload-Content-Type': tipo[0],
      'X-Upload-Content-Length': String(total)
    },
    payload: JSON.stringify({ name: Date.now() + '__' + autor + '.' + tipo[1], mimeType: tipo[0], parents: [obtenerCarpeta_().getId()] }),
    muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) throw new Error('Drive no aceptó el video (' + r.getResponseCode() + ').');
  const h = r.getHeaders();
  return h.Location || h.location;
}

function enviar_(sesion, rango, bytes) {
  return UrlFetchApp.fetch(sesion, {
    method: 'put',
    contentType: 'application/octet-stream',
    headers: { 'Content-Range': rango },
    payload: bytes || '',
    followRedirects: false,
    muteHttpExceptions: true
  });
}

function respuesta_(r, autor) {
  const codigo = r.getResponseCode();
  if (codigo === 200 || codigo === 201) {
    CacheService.getScriptCache().remove('fotos');
    return { id: JSON.parse(r.getContentText()).id, autor: autor, video: true };
  }
  if (codigo !== 308) throw new Error('Drive rechazó una parte (' + codigo + ').');
  const h = r.getHeaders(), rango = h.Range || h.range;
  return { sigue: rango ? Number(rango.split('-')[1]) + 1 : 0 };
}

/** Ejecutar una vez desde el editor para autorizar y comprobar; no crea ningún archivo. */
function probarVideos() {
  const sesion = abrirSesion_(['video/mp4', 'mp4'], 1000, 'Prueba');
  console.log('Videos grandes listos: ' + Boolean(sesion));
}

function limpiar_(autor) {
  return String(autor || '').replace(/[^\p{L}\p{N} .-]/gu, '').trim().slice(0, 40);
}

function guardar_(bytes, mime, extension, autor) {
  const nombre = limpiar_(autor);
  const archivo = Date.now() + '__' + nombre + '.' + extension;
  const f = obtenerCarpeta_().createFile(Utilities.newBlob(bytes, mime, archivo));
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
    const m = f.getName().match(/^(\d+)__(.*)\.(jpg|mp4|mov|webm)$/);
    if (m) fotos.push({ id: f.getId(), autor: m[2], t: Number(m[1]), video: m[3] !== 'jpg' });
  }
  fotos.sort((a, b) => b.t - a.t);
  const r = { fotos: fotos, carpeta: carpeta.getUrl(), pagina: ScriptApp.getService().getUrl() };
  try { cache.put('fotos', JSON.stringify(r), 30); } catch (e) { /* lista muy larga: sin caché */ }
  return r;
}
