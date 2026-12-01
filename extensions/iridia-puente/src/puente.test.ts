import { Puente, VisorPuente } from './puente';
import { PRESETS } from './contrato';
import { presetDe, resolverOrigenes, validarComando } from './validar';

const codigo = (datos: unknown) => {
  try {
    validarComando(datos);
    return 'ok';
  } catch (e) {
    return (e as { codigo: string }).codigo;
  }
};

describe('validarComando', () => {
  it.each([
    ['siguiente', undefined],
    ['anterior', { n: 500 }],
    ['ir_a', { corte: 1 }],
    ['primero', {}],
    ['ultimo', {}],
    ['zoom', { factor: 0.25 }],
    ['zoom', { ajustar: true }],
    ['ventana', { centro: -2000, ancho: 1 }],
    ['serie', { numero: 3 }],
    ['serie', { uid: '1.2.3' }],
    ['serie', { paso: -1 }],
    ['layout', { tipo: '3d' }],
    ['reset', {}],
    ['capturar', { formato: 'png' }],
    ['estado', {}],
  ])('acepta %s %j', (nombre, args) => expect(codigo({ nombre, args })).toBe('ok'));

  it.each([
    ['siguiente', { n: 0 }],
    ['siguiente', { n: 501 }],
    ['siguiente', { n: 1.5 }],
    ['siguiente', { n: '3' }],
    ['ir_a', {}],
    ['ir_a', { corte: 0 }],
    ['zoom', { factor: 8.01 }],
    ['zoom', { factor: NaN }],
    ['zoom', { factor: 2, ajustar: true }],
    ['ventana', { preset: 'toString' }],
    ['ventana', { preset: 'pulmon', ancho: 3 }],
    ['ventana', { centro: 4001, ancho: 100 }],
    ['ventana', { centro: 40 }],
    ['serie', { paso: 2 }],
    ['serie', { uid: '<x>' }],
    ['layout', { tipo: 'cuatro' }],
    ['capturar', { formato: 'jpeg' }],
    ['reset', { x: 1 }],
    ['estado', []],
    ['estado', null],
  ])('rechaza %s %j', (nombre, args) =>
    expect(codigo({ nombre, args })).toBe('argumento_invalido')
  );

  it.each(['setHangingProtocol', 'constructor', '__proto__', '', undefined, 3])(
    'no conoce %p',
    nombre => expect(codigo({ nombre, args: {} })).toBe('comando_desconocido')
  );
});

it('reconoce cada preset por sus valores', () => {
  Object.entries(PRESETS).forEach(([nombre, p]) =>
    expect(presetDe(p.centro, p.ancho)).toBe(nombre)
  );
  expect(presetDe(1, 2)).toBeNull();
});

it('la allowlist vacía es el mismo origen y no admite comodines', () => {
  expect(resolverOrigenes([], 'http://a')).toEqual(['http://a']);
  expect(resolverOrigenes(undefined, 'http://a')).toEqual(['http://a']);
  expect(resolverOrigenes(['*', 'null', 'http://b/', 'http://c'], 'http://a')).toEqual([
    'http://c',
  ]);
});

describe('Puente', () => {
  const estado = { studyUid: '1', corte: 1 } as unknown as ReturnType<VisorPuente['estado']>;
  let visor: jest.Mocked<VisorPuente>;
  let puente: Puente;
  const enviar = async (data: unknown, origin = window.location.origin) => {
    const source = { postMessage: jest.fn() };
    const evento = new MessageEvent('message', { data, origin });
    Object.defineProperty(evento, 'source', { value: source });
    window.dispatchEvent(evento);
    await new Promise(resolve => setTimeout(resolve, 5));
    return source.postMessage;
  };
  const comando = (nombre: string) => ({
    canal: 'iridia-puente',
    v: 1,
    tipo: 'comando',
    id: 'c-1',
    datos: { nombre, args: {} },
  });

  beforeEach(() => {
    visor = {
      estado: jest.fn(() => estado),
      series: jest.fn(() => []),
      ejecutar: jest.fn(async () => undefined),
      observar: jest.fn(() => () => undefined),
    };
    puente = new Puente(visor, []);
  });
  afterEach(() => puente.destruir());

  it('responde al origen que preguntó', async () => {
    const respuesta = await enviar(comando('estado'));
    expect(respuesta).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'respuesta', id: 'c-1', datos: { ok: true, estado } }),
      window.location.origin
    );
  });

  it.each([
    ['otro origen', comando('estado'), 'https://otro.example'],
    ['otro canal', { ...comando('estado'), canal: 'x' }, undefined],
    ['otro tipo', { ...comando('estado'), tipo: 'estado' }, undefined],
    ['sin id', { ...comando('estado'), id: undefined }, undefined],
    ['no es objeto', 'hola', undefined],
  ])('ignora: %s', async (_caso, datos, origen) => {
    expect(await enviar(datos, origen)).not.toHaveBeenCalled();
    expect(visor.ejecutar).not.toHaveBeenCalled();
  });

  it('otra versión responde version', async () => {
    const respuesta = await enviar({ ...comando('estado'), v: 2 });
    expect(respuesta.mock.calls[0][0].datos.error).toBe('version');
  });

  it('un error inesperado no filtra su detalle', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    visor.ejecutar.mockRejectedValue(new Error('PEREZ^JUAN'));
    const respuesta = await enviar(comando('reset'));
    expect(JSON.stringify(respuesta.mock.calls)).not.toContain('PEREZ');
    expect(respuesta.mock.calls[0][0].datos.error).toBe('interno');
  });

  it('al destruirse deja de escuchar', async () => {
    puente.destruir();
    expect(await enviar(comando('estado'))).not.toHaveBeenCalled();
  });
});
