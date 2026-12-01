import { Comando, ErrorPuente, Layout, PRESETS, PresetVentana } from './contrato';

type Args = Record<string, unknown>;

const LAYOUTS: readonly string[] = ['uno', 'mpr', '3d'];

function invalido(mensaje: string): never {
  throw new ErrorPuente('argumento_invalido', mensaje);
}

function esObjeto(valor: unknown): valor is Args {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

/** Exige que las claves presentes sean exactamente las de `claves`. */
function soloClaves(args: Args, ...claves: string[]): void {
  const extra = Object.keys(args).find(clave => !claves.includes(clave));
  if (extra !== undefined) {
    invalido('Hay argumentos que el comando no admite');
  }
}

function numero(args: Args, clave: string, min: number, max: number): number {
  const valor = args[clave];
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor < min || valor > max) {
    invalido(`${clave} tiene que ser un número entre ${min} y ${max}`);
  }
  return valor as number;
}

function entero(args: Args, clave: string, min: number, max: number): number {
  const valor = numero(args, clave, min, max);
  if (!Number.isInteger(valor)) {
    invalido(`${clave} tiene que ser un entero`);
  }
  return valor;
}

function pasos(args: Args): number {
  soloClaves(args, 'n');
  return args.n === undefined ? 1 : entero(args, 'n', 1, 500);
}

type Validador = (args: Args) => Comando;

function sinArgs(nombre: 'primero' | 'ultimo' | 'reset' | 'estado'): Validador {
  return args => {
    soloClaves(args);
    return { nombre };
  };
}

/** Mapa CERRADO (un `Map`: "constructor" o "__proto__" no resuelven a nada). */
const VALIDADORES = new Map<unknown, Validador>([
  ['siguiente', args => ({ nombre: 'siguiente', n: pasos(args) })],
  ['anterior', args => ({ nombre: 'anterior', n: pasos(args) })],
  [
    'ir_a',
    args => {
      soloClaves(args, 'corte');
      // El máximo real (total) depende de la serie: se valida al ejecutar.
      return { nombre: 'ir_a', corte: entero(args, 'corte', 1, Number.MAX_SAFE_INTEGER) };
    },
  ],
  ['primero', sinArgs('primero')],
  ['ultimo', sinArgs('ultimo')],
  ['reset', sinArgs('reset')],
  ['estado', sinArgs('estado')],
  [
    'zoom',
    args => {
      if ('ajustar' in args) {
        soloClaves(args, 'ajustar');
        return args.ajustar === true
          ? { nombre: 'zoom', factor: null }
          : invalido('ajustar solo admite true');
      }
      soloClaves(args, 'factor');
      return { nombre: 'zoom', factor: numero(args, 'factor', 0.25, 8) };
    },
  ],
  [
    'ventana',
    args => {
      if ('preset' in args) {
        soloClaves(args, 'preset');
        const { preset } = args;
        if (typeof preset !== 'string' || !Object.prototype.hasOwnProperty.call(PRESETS, preset)) {
          return invalido('preset desconocido');
        }
        const nombrePreset = preset as PresetVentana;
        return { nombre: 'ventana', ...PRESETS[nombrePreset], preset: nombrePreset };
      }
      soloClaves(args, 'centro', 'ancho');
      return {
        nombre: 'ventana',
        centro: numero(args, 'centro', -2000, 4000),
        ancho: numero(args, 'ancho', 1, 6000),
        preset: null,
      };
    },
  ],
  [
    'serie',
    args => {
      if ('uid' in args) {
        soloClaves(args, 'uid');
        return typeof args.uid === 'string' && /^[0-9.]{1,64}$/.test(args.uid)
          ? { nombre: 'serie', por: 'uid', uid: args.uid }
          : invalido('uid no es un UID DICOM');
      }
      if ('paso' in args) {
        soloClaves(args, 'paso');
        return args.paso === 1 || args.paso === -1
          ? { nombre: 'serie', por: 'paso', paso: args.paso }
          : invalido('paso solo admite 1 o -1');
      }
      soloClaves(args, 'numero');
      return {
        nombre: 'serie',
        por: 'numero',
        numero: entero(args, 'numero', -(2 ** 31), 2 ** 31 - 1),
      };
    },
  ],
  [
    'layout',
    args => {
      soloClaves(args, 'tipo');
      return typeof args.tipo === 'string' && LAYOUTS.includes(args.tipo)
        ? { nombre: 'layout', tipo: args.tipo as Layout }
        : invalido('tipo tiene que ser uno, mpr o 3d');
    },
  ],
  [
    'capturar',
    args => {
      soloClaves(args, 'formato');
      return args.formato === undefined || args.formato === 'png'
        ? { nombre: 'capturar' }
        : invalido('formato solo admite png');
    },
  ],
]);

/** Convierte `datos` de un sobre `comando` en un Comando tipado, o tira ErrorPuente. */
export function validarComando(datos: unknown): Comando {
  const validador = esObjeto(datos) ? VALIDADORES.get(datos.nombre) : undefined;
  if (!esObjeto(datos) || !validador) {
    throw new ErrorPuente('comando_desconocido', 'El comando no existe en el contrato');
  }
  const args = datos.args === undefined ? {} : datos.args;
  if (!esObjeto(args)) {
    return invalido('args tiene que ser un objeto');
  }
  return validador(args);
}

/** Vacío o ausente = mismo origen. No se admiten comodines ni el origen opaco "null". */
export function resolverOrigenes(configurados: unknown, propio: string): string[] {
  if (!Array.isArray(configurados) || configurados.length === 0) {
    return [propio];
  }
  return configurados.filter(origen => {
    try {
      return typeof origen === 'string' && origen !== 'null' && new URL(origen).origin === origen;
    } catch (_e) {
      return false;
    }
  });
}

export function presetDe(centro: number, ancho: number): PresetVentana | null {
  const nombres = Object.keys(PRESETS) as PresetVentana[];
  return (
    nombres.find(
      nombre =>
        Math.abs(PRESETS[nombre].centro - centro) < 0.5 &&
        Math.abs(PRESETS[nombre].ancho - ancho) < 0.5
    ) ?? null
  );
}
