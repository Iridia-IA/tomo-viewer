/** Contrato v1 con la app. Fuente de verdad: PUENTE.md del módulo `visor` de Ymir. */
export const CANAL = 'iridia-puente';
export const VERSION = 1;

export const PRESETS = {
  cerebro: { ancho: 80, centro: 40 },
  subdural: { ancho: 200, centro: 75 },
  acv: { ancho: 40, centro: 40 },
  pulmon: { ancho: 1500, centro: -600 },
  mediastino: { ancho: 350, centro: 50 },
  abdomen: { ancho: 400, centro: 50 },
  higado: { ancho: 150, centro: 30 },
  hueso: { ancho: 2000, centro: 500 },
} as const;

export type PresetVentana = keyof typeof PRESETS;
export type Layout = 'uno' | 'mpr' | '3d';

export type CodigoError =
  | 'version'
  | 'comando_desconocido'
  | 'argumento_invalido'
  | 'sin_viewport'
  | 'no_soportado'
  | 'interno';

export type SerieResumen = {
  uid: string;
  numero: number | null;
  descripcion: string;
  modalidad: string;
  cortes: number;
  esVolumen: boolean;
};

export type Estado = {
  studyUid: string;
  serie: { uid: string; numero: number | null; descripcion: string };
  corte: number;
  total: number;
  ventana: { centro: number; ancho: number; preset: PresetVentana | null };
  zoom: number;
  layout: Layout;
};

export type Comando =
  | { nombre: 'siguiente' | 'anterior'; n: number }
  | { nombre: 'ir_a'; corte: number }
  | { nombre: 'primero' | 'ultimo' | 'reset' | 'capturar' | 'estado' }
  | { nombre: 'zoom'; factor: number | null }
  | { nombre: 'ventana'; centro: number; ancho: number; preset: PresetVentana | null }
  | { nombre: 'serie'; por: 'numero'; numero: number }
  | { nombre: 'serie'; por: 'uid'; uid: string }
  | { nombre: 'serie'; por: 'paso'; paso: 1 | -1 }
  | { nombre: 'layout'; tipo: Layout };

export class ErrorPuente extends Error {
  readonly codigo: CodigoError;

  constructor(codigo: CodigoError, mensaje: string) {
    super(mensaje);
    this.codigo = codigo;
  }
}
