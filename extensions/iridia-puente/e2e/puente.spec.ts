import { expect, Page, test } from '@playwright/test';

const ACRIN = '1.3.6.1.4.1.14519.5.2.1.7009.2403.334240657131972136850343327463';

type Estado = {
  studyUid: string;
  serie: { uid: string; numero: number | null };
  corte: number;
  total: number;
  ventana: { centro: number; ancho: number; preset: string | null };
  zoom: number;
  layout: string;
};
type Serie = { uid: string; numero: number; modalidad: string; cortes: number; esVolumen: boolean };
type Datos = { ok: boolean; estado: Estado; error?: string; resultado?: any };

let page: Page;
let series: Serie[];
let contador = 0;

/** Manda un sobre desde el host y espera su respuesta (null si no llega en `espera` ms). */
function mandar(sobre: Record<string, unknown>, espera = 12_000): Promise<Datos | null> {
  const id = `c-${++contador}`;
  const completo = { canal: 'iridia-puente', v: 1, tipo: 'comando', id, ...sobre };
  return page.evaluate(
    ([mensaje, ms]) =>
      new Promise<any>(resolve => {
        const fin = (datos: unknown) => {
          removeEventListener('message', alRecibir);
          clearTimeout(reloj);
          resolve(datos);
        };
        const alRecibir = (e: MessageEvent) =>
          e.data?.tipo === 'respuesta' && e.data.id === mensaje.id && fin(e.data.datos);
        const reloj = setTimeout(() => fin(null), ms);
        addEventListener('message', alRecibir);
        const visor = document.getElementById('visor') as HTMLIFrameElement;
        visor.contentWindow!.postMessage(mensaje, '*');
      }),
    [completo, espera] as const
  );
}

async function comando(nombre: string, args: Record<string, unknown> = {}): Promise<Datos> {
  const datos = await mandar({ datos: { nombre, args } });
  expect(datos, `sin respuesta a ${nombre}`).not.toBeNull();
  return datos!;
}

async function bien(nombre: string, args: Record<string, unknown> = {}): Promise<Estado> {
  const datos = await comando(nombre, args);
  expect(datos, JSON.stringify(datos)).toMatchObject({ ok: true });
  return datos.estado;
}

const mensajes = (tipo: string): Promise<any[]> =>
  page.evaluate(t => (window as any).mensajes.filter((m: any) => m.data?.tipo === t), tipo);

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await page.goto(`/host?estudio=${ACRIN}`);
  await expect.poll(async () => (await mensajes('listo')).length, { timeout: 90_000 }).toBe(1);
  series = (await mensajes('listo'))[0].data.datos.series;
  // La TC más larga: los presets en HU solo aplican a TC.
  const tc = series
    .filter(s => s.modalidad === 'CT' && s.esVolumen)
    .sort((a, b) => b.cortes - a.cortes)[0];
  await bien('serie', { uid: tc.uid });
});

test.afterAll(() => page.close());

test('listo llega una vez, con todas las series de imagen y sin datos del paciente', async () => {
  const listos = await mensajes('listo');
  expect(listos).toHaveLength(1);
  const { datos } = listos[0].data;
  expect(datos.studyUid).toBe(ACRIN);
  const respuesta = await page.request.get(
    `/api/modules/visor/dicom-web/studies/${ACRIN}/series?includefield=00201209`
  );
  const esperadas = (await respuesta.json())
    .filter((s: any) => ['CT', 'PT'].includes(s['00080060'].Value[0]))
    .map((s: any) => s['0020000E'].Value[0]);
  expect(series.map(s => s.uid).sort()).toEqual(esperadas.sort());
  expect(await mensajes('error')).toHaveLength(0);

  const estudio = await page.request.get(
    `/api/modules/visor/dicom-web/studies?StudyInstanceUID=${ACRIN}&includefield=00100010`
  );
  const [e] = await estudio.json();
  const todo = await page.evaluate(() => JSON.stringify((window as any).mensajes));
  for (const tag of ['00100010', '00100020', '00100030']) {
    const valor = e[tag]?.Value?.[0];
    const texto = typeof valor === 'object' ? valor?.Alphabetic : valor;
    if (texto) {
      expect(todo).not.toContain(String(texto));
    }
  }
});

test('siguiente y anterior mueven n cortes y frenan en los extremos', async () => {
  const inicio = await bien('ir_a', { corte: 20 });
  expect((await bien('siguiente', { n: 10 })).corte).toBe(inicio.corte + 10);
  expect((await bien('siguiente')).corte).toBe(31);
  expect((await bien('anterior', { n: 5 })).corte).toBe(26);
  expect((await bien('anterior', { n: 500 })).corte).toBe(1);
  const ultimo = await bien('siguiente', { n: 500 });
  expect(ultimo.corte).toBe(ultimo.total);
  expect((await bien('primero')).corte).toBe(1);
  expect((await bien('ultimo')).corte).toBe(ultimo.total);
});

test('ir_a va al corte 1-based y no recorta en silencio', async () => {
  const { total } = await bien('ir_a', { corte: 33 });
  expect((await bien('estado')).corte).toBe(33);
  expect((await comando('ir_a', { corte: total + 1 })).error).toBe('argumento_invalido');
  expect((await bien('estado')).corte).toBe(33);
});

test('los comandos en ráfaga se atienden en orden', async () => {
  await bien('ir_a', { corte: 10 });
  const estados = await Promise.all([1, 2, 3].map(() => bien('siguiente')));
  expect(estados.map(e => e.corte)).toEqual([11, 12, 13]);
});

test('ventana por preset y por valores', async () => {
  expect((await bien('ventana', { preset: 'pulmon' })).ventana).toEqual({
    centro: -600,
    ancho: 1500,
    preset: 'pulmon',
  });
  expect((await bien('ventana', { centro: 10, ancho: 333 })).ventana).toEqual({
    centro: 10,
    ancho: 333,
    preset: null,
  });
});

test('zoom multiplica, ajustar vuelve a 1 y reset restaura zoom y ventana', async () => {
  const original = await bien('reset');
  expect(original.zoom).toBe(1);
  expect((await bien('zoom', { factor: 2 })).zoom).toBe(2);
  expect((await bien('zoom', { factor: 1.5 })).zoom).toBe(3);
  expect((await bien('zoom', { ajustar: true })).zoom).toBe(1);
  await bien('zoom', { factor: 2 });
  await bien('ventana', { preset: 'hueso' });
  const final = await bien('reset');
  expect(final.zoom).toBe(1);
  expect(final.ventana).toEqual(original.ventana);
  expect(final.corte).toBe(original.corte);
});

test('estado llega como evento, con debounce', async () => {
  await bien('ir_a', { corte: 5 });
  await page.waitForTimeout(600);
  const antes = (await mensajes('estado')).length;
  await Promise.all([1, 2].map(() => bien('siguiente')));
  await expect
    .poll(async () => (await mensajes('estado')).at(-1).data.datos.corte, { timeout: 5000 })
    .toBe(7);
  expect((await mensajes('estado')).length).toBeGreaterThan(antes);
});

test('capturar devuelve un PNG con imagen, que cambia con el corte', async () => {
  await bien('reset');
  await bien('ventana', { preset: 'mediastino' });
  const foto = async (corte: number) => {
    await bien('ir_a', { corte });
    return (await comando('capturar')).resultado as {
      dataUrl: string;
      ancho: number;
      alto: number;
    };
  };
  const a = await foto(30);
  const png = Buffer.from(a.dataUrl.replace('data:image/png;base64,', ''), 'base64');
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(png.readUInt32BE(16)).toBe(a.ancho);
  expect(png.readUInt32BE(20)).toBe(a.alto);
  // No es un canvas vacío: hay tanto negro como tejido.
  const tonos = await page.evaluate(async url => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = Object.assign(document.createElement('canvas'), {
      width: img.width,
      height: img.height,
    });
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return new Set(ctx.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 === 0))
      .size;
  }, a.dataUrl);
  expect(tonos).toBeGreaterThan(50);
  expect((await foto(60)).dataUrl).not.toBe(a.dataUrl);
});

test('capturar no incluye overlays: es idéntica con los textos ocultos', async () => {
  const visor = page.frameLocator('#visor');
  const con = (await comando('capturar')).resultado.dataUrl;
  const textos = visor.locator('.viewport-overlay, [data-cy^="viewport-overlay"], .overlay-item');
  expect(await textos.count()).toBeGreaterThan(0);
  await textos.evaluateAll(els =>
    els.forEach(e => ((e as HTMLElement).style.visibility = 'hidden'))
  );
  expect((await comando('capturar')).resultado.dataUrl).toBe(con);
});

test('toolbar reducida, en castellano y sin panel derecho', async () => {
  const visor = page.frameLocator('#visor');
  for (const id of ['WindowLevel', 'Zoom', 'Pan', 'Length', 'StackScroll']) {
    await expect(visor.locator(`[data-cy="${id}"]`)).toBeVisible();
  }
  await expect(visor.locator('[data-cy="MeasurementTools-split-button-primary"]')).toHaveCount(0);
  await expect(visor.locator('[data-cy^="side-panel-header-right"]')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('visor.png') });
});

test('serie por número, uid y paso', async () => {
  const actual = (await bien('estado')).serie.uid;
  const otra = series.find(s => s.uid !== actual)!;
  expect((await bien('serie', { uid: otra.uid })).serie.uid).toBe(otra.uid);
  const vuelta = series.find(s => s.uid === actual)!;
  const primeraConNumero = series.find(s => s.numero === vuelta.numero)!;
  expect((await bien('serie', { numero: vuelta.numero })).serie.uid).toBe(primeraConNumero.uid);
  await bien('serie', { uid: series[0].uid });
  expect((await comando('serie', { paso: -1 })).error).toBe('argumento_invalido');
  expect((await bien('serie', { paso: 1 })).serie.uid).toBe(series[1].uid);
  expect((await comando('serie', { numero: 987654 })).error).toBe('argumento_invalido');
  await bien('serie', { uid: actual });
});

test('un preset en HU sobre PET no está soportado', async () => {
  const actual = (await bien('estado')).serie.uid;
  const pet = series.find(s => s.modalidad === 'PT')!;
  await bien('serie', { uid: pet.uid });
  expect((await comando('ventana', { preset: 'pulmon' })).error).toBe('no_soportado');
  await bien('serie', { uid: actual });
});

test('seguridad: otro canal, otra versión, comandos desconocidos y argumentos inválidos', async () => {
  const datos = { nombre: 'siguiente', args: {} };
  const antes = await bien('estado');
  expect(await mandar({ canal: 'otro', datos }, 1500)).toBeNull();
  expect((await mandar({ v: 2, datos }))!.error).toBe('version');
  for (const nombre of ['jumpToImage', 'constructor', '__proto__']) {
    expect((await comando(nombre)).error).toBe('comando_desconocido');
  }
  expect((await comando('zoom', { factor: 9 })).error).toBe('argumento_invalido');
  expect(await bien('estado')).toEqual(antes);
});

test('layout mpr y 3d, y vuelta a uno con la misma serie', async () => {
  const antes = await bien('estado');
  const mpr = await bien('layout', { tipo: 'mpr' });
  expect(mpr.layout).toBe('mpr');
  expect(mpr.serie.uid).toBe(antes.serie.uid);
  expect((await bien('ir_a', { corte: 40 })).corte).toBe(40);
  expect((await bien('siguiente', { n: 10 })).corte).toBe(50);
  expect((await bien('ventana', { preset: 'pulmon' })).ventana.preset).toBe('pulmon');
  await bien('zoom', { factor: 2 });
  const reset = await bien('reset');
  expect(reset).toMatchObject({ zoom: 1, corte: 50 });
  expect((await bien('layout', { tipo: '3d' })).layout).toBe('3d');
  const uno = await bien('layout', { tipo: 'uno' });
  expect(uno).toMatchObject({ layout: 'uno', serie: { uid: antes.serie.uid }, total: antes.total });
});

test('un host de OTRO origen no recibe nada ni puede mandar comandos', async ({ browser }) => {
  await page.close();
  page = await browser.newPage();
  await page.goto(`http://127.0.0.1:3340/host?estudio=${ACRIN}&visor=http://localhost:3340`);
  const canvas = page.frameLocator('#visor').locator('canvas.cornerstone-canvas').first();
  await expect(canvas).toBeVisible({ timeout: 60_000 });
  // Prueba de que el visor está vivo: pide el estado desde adentro, su mismo origen.
  const frame = page.frames().find(f => f.url().includes('iridia-informe'))!;
  const desdeAdentro = () =>
    frame.evaluate(
      () =>
        new Promise(resolve => {
          const alRecibir = (e: MessageEvent) =>
            e.data?.tipo === 'respuesta' && resolve(e.data.datos.estado?.corte ?? null);
          addEventListener('message', alRecibir, { once: false });
          const datos = { nombre: 'estado', args: {} };
          postMessage({ canal: 'iridia-puente', v: 1, tipo: 'comando', id: 'x', datos }, '*');
          setTimeout(() => resolve(null), 3000);
        })
    );
  await expect.poll(desdeAdentro, { timeout: 60_000 }).not.toBeNull();
  const antes = await desdeAdentro();
  expect(await mandar({ datos: { nombre: 'siguiente', args: {} } }, 2000)).toBeNull();
  expect(await desdeAdentro()).toBe(antes);
  const delPuente = await page.evaluate(
    () => (window as any).mensajes.filter((m: any) => m.data?.canal === 'iridia-puente').length
  );
  expect(delPuente).toBe(0);
});

test('un estudio que no existe avisa con error y nunca con listo', async ({ browser }) => {
  await page.close();
  page = await browser.newPage();
  await page.goto('/host?estudio=1.2.3.4');
  await expect.poll(async () => (await mensajes('error')).length, { timeout: 75_000 }).toBe(1);
  expect((await mensajes('error'))[0].data.datos.error).toBe('interno');
  expect(await mensajes('listo')).toHaveLength(0);
});
