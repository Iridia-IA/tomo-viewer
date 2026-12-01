// Imita a Ymir: un solo origen que sirve el build de OHIF y hace de proxy de DICOMweb.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const PUERTO = Number(process.env.PUERTO || 3340);
const ORTHANC = new URL(process.env.ORTHANC || 'http://127.0.0.1:8042');
const DIST = path.resolve(import.meta.dirname, '../../../platform/app/dist');
const OHIF = '/api/modules/visor/ohif/';
const DICOMWEB = '/api/modules/visor/dicom-web/';
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};

const HOST = `<!doctype html><meta charset="utf-8"><title>Host</title>
<style>body{margin:0}iframe{border:0;width:100vw;height:100vh}</style>
<script>
  window.mensajes = [];
  addEventListener('message', e => mensajes.push({ origin: e.origin, data: e.data }));
</script>
<iframe id="visor" allow="clipboard-write"></iframe>
<script>
  const q = new URLSearchParams(location.search);
  document.getElementById('visor').src =
    (q.get('visor') || '') + '${OHIF}iridia-informe?StudyInstanceUIDs=' + q.get('estudio');
</script>`;

http
  .createServer((req, res) => {
    const { pathname, search } = new URL(req.url, 'http://x');
    if (pathname === '/host') {
      res.setHeader('content-type', TIPOS['.html']).end(HOST);
    } else if (pathname.startsWith(DICOMWEB)) {
      if (req.method !== 'GET') {
        res.writeHead(405).end();
        return;
      }
      // Orthanc arma los BulkDataURI con Host/Forwarded, por eso se reenvía el host público.
      const pedido = http.request(
        {
          hostname: ORTHANC.hostname,
          port: ORTHANC.port,
          path: `/dicom-web/${pathname.slice(DICOMWEB.length)}${search}`,
          headers: { accept: req.headers.accept ?? '*/*' },
        },
        respuesta => {
          res.writeHead(respuesta.statusCode, respuesta.headers);
          respuesta.pipe(res);
        }
      );
      pedido.on('error', () => res.headersSent || res.writeHead(502).end());
      pedido.end();
    } else if (pathname.startsWith(OHIF)) {
      const pedido = path.join(DIST, decodeURIComponent(pathname.slice(OHIF.length)));
      const existe =
        pedido.startsWith(DIST + path.sep) &&
        fs.statSync(pedido, { throwIfNoEntry: false })?.isFile();
      const archivo = existe ? pedido : path.join(DIST, 'index.html');
      res.setHeader('content-type', TIPOS[path.extname(archivo)] ?? 'application/octet-stream');
      fs.createReadStream(archivo).pipe(res);
    } else {
      res.writeHead(404).end();
    }
  })
  .listen(PUERTO, () => console.log(`http://localhost:${PUERTO}/host?estudio=<uid>`));
