import { CANAL, CodigoError, ErrorPuente, Estado, SerieResumen, VERSION } from './contrato';
import type { Comando } from './contrato';
import { resolverOrigenes, validarComando } from './validar';

/** Lo que el puente necesita del visor (inyectable en los tests unitarios). */
export type VisorPuente = {
  estado: () => Estado | null;
  series: () => SerieResumen[];
  ejecutar: (comando: Comando) => Promise<unknown>;
  observar: (alCambiar: () => void) => () => void;
};

const DEBOUNCE_ESTADO_MS = 150;
/** `listo` espera a que la lista de series deje de crecer... */
const QUIETUD_SERIES_MS = 500;
/** ...pero si el estudio no aparece en este plazo, se avisa con `error`. */
const PLAZO_CARGA_MS = 60000;

type Mensaje = { tipo: 'respuesta' | 'listo' | 'estado' | 'error'; id?: string; datos: unknown };

export class Puente {
  private readonly origenes: string[];
  private cola: Promise<void> = Promise.resolve();
  private activo = true;
  private listoEnviado = false;
  private ultimoEstado = '';
  private firmaSeries = '';
  private reloj: ReturnType<typeof setTimeout> | undefined;
  private relojListo: ReturnType<typeof setTimeout> | undefined;
  private readonly relojCarga: ReturnType<typeof setTimeout>;
  private readonly dejarDeObservar: () => void;

  constructor(
    private readonly visor: VisorPuente,
    origenesPermitidos: unknown
  ) {
    this.origenes = resolverOrigenes(origenesPermitidos, window.location.origin);
    window.addEventListener('message', this.alRecibir);
    this.relojCarga = setTimeout(
      () => this.emitirError('interno', 'El estudio no terminó de cargar'),
      PLAZO_CARGA_MS
    );
    this.dejarDeObservar = visor.observar(this.alCambiar);
  }

  destruir(): void {
    if (!this.activo) {
      return;
    }
    this.activo = false;
    window.removeEventListener('message', this.alRecibir);
    this.dejarDeObservar();
    clearTimeout(this.reloj);
    clearTimeout(this.relojListo);
    clearTimeout(this.relojCarga);
    if (!this.listoEnviado) {
      this.emitirError('interno', 'El visor salió del modo sin haber cargado el estudio');
    }
  }

  private readonly alRecibir = (evento: MessageEvent): void => {
    const sobre = evento.data;
    if (
      !this.origenes.includes(evento.origin) ||
      !evento.source ||
      typeof sobre !== 'object' ||
      sobre === null ||
      sobre.canal !== CANAL ||
      sobre.tipo !== 'comando' ||
      // Sin id no hay a qué responder.
      typeof sobre.id !== 'string' ||
      sobre.id === ''
    ) {
      return;
    }
    const origen = evento.source as Window;
    const responder = (datos: unknown) =>
      origen.postMessage(
        { canal: CANAL, v: VERSION, tipo: 'respuesta', id: sobre.id, datos },
        evento.origin
      );
    // En serie: cada comando parte del estado que dejó el anterior.
    this.cola = this.cola.then(() => this.atender(sobre, responder));
  };

  private async atender(
    sobre: { v?: unknown; datos?: unknown },
    responder: (datos: unknown) => void
  ): Promise<void> {
    try {
      if (sobre.v !== VERSION) {
        throw new ErrorPuente('version', `El visor habla la versión ${VERSION} del contrato`);
      }
      const comando = validarComando(sobre.datos);
      if (!this.activo) {
        throw new ErrorPuente('interno', 'El visor salió del modo');
      }
      const resultado = await this.visor.ejecutar(comando);
      const estado = this.visor.estado();
      if (!estado) {
        throw new ErrorPuente('sin_viewport', 'No hay una imagen en pantalla');
      }
      responder({ ok: true, estado, ...(resultado === undefined ? {} : { resultado }) });
    } catch (e) {
      // El detalle de un error inesperado queda en la consola: podría traer datos del estudio.
      const esperado = e instanceof ErrorPuente;
      if (!esperado) {
        console.error('[iridia-puente]', e);
      }
      responder({
        ok: false,
        error: esperado ? e.codigo : 'interno',
        mensaje: esperado ? e.message : 'Error inesperado del visor',
      });
    }
  }

  private readonly alCambiar = (): void => {
    clearTimeout(this.reloj);
    this.reloj = setTimeout(this.publicar, DEBOUNCE_ESTADO_MS);
  };

  private readonly publicar = (): void => {
    const estado = this.visor.estado();
    if (!estado) {
      return;
    }
    if (!this.listoEnviado) {
      this.programarListo();
      return;
    }
    const firma = JSON.stringify(estado);
    if (firma !== this.ultimoEstado) {
      this.ultimoEstado = firma;
      this.emitir({ tipo: 'estado', datos: estado });
    }
  };

  private programarListo(): void {
    const firma = JSON.stringify(this.visor.series());
    if (this.relojListo !== undefined && firma === this.firmaSeries) {
      return;
    }
    this.firmaSeries = firma;
    clearTimeout(this.relojListo);
    this.relojListo = setTimeout(() => {
      this.relojListo = undefined;
      const estado = this.visor.estado();
      const series = this.visor.series();
      if (!estado || JSON.stringify(series) !== this.firmaSeries) {
        this.alCambiar();
        return;
      }
      this.listoEnviado = true;
      clearTimeout(this.relojCarga);
      this.ultimoEstado = JSON.stringify(estado);
      this.emitir({ tipo: 'listo', datos: { studyUid: estado.studyUid, series, estado } });
    }, QUIETUD_SERIES_MS);
  }

  private emitirError(error: CodigoError, mensaje: string): void {
    this.emitir({ tipo: 'error', datos: { error, mensaje } });
  }

  private emitir(mensaje: Mensaje): void {
    if (window.parent === window) {
      return;
    }
    // Con targetOrigin explícito el navegador descarta la entrega a cualquier otro padre.
    this.origenes.forEach(origen =>
      window.parent.postMessage({ canal: CANAL, v: VERSION, ...mensaje }, origen)
    );
  }
}
