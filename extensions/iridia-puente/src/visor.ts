import { Enums, getRenderingEngines, metaData, utilities as csUtils } from '@cornerstonejs/core';
import type { Types } from '@cornerstonejs/core';

import { Comando, ErrorPuente, Estado, Layout, SerieResumen } from './contrato';
import { presetDe } from './validar';

/** Subconjunto de OHIF que usa el puente (no se importan tipos del host). */
export type DisplaySet = {
  displaySetInstanceUID: string;
  StudyInstanceUID: string;
  SeriesInstanceUID: string;
  SeriesNumber?: number | string | null;
  SeriesDescription?: string;
  Modality?: string;
  numImageFrames?: number;
  isReconstructable?: boolean;
  unsupported?: boolean;
  madeInClient?: boolean;
  instances?: { BodyPartExamined?: string; StudyDescription?: string; ProtocolName?: string }[];
};

type Suscribible = {
  EVENTS: Record<string, string>;
  subscribe: (evento: string, cb: () => void) => { unsubscribe: () => void };
};

type Servicios = {
  displaySetService: Suscribible & {
    getActiveDisplaySets: () => DisplaySet[];
    getDisplaySetByUID: (uid: string) => DisplaySet | undefined;
  };
  viewportGridService: Suscribible & {
    getState: () => {
      activeViewportId: string | null;
      isHangingProtocolLayout: boolean;
      viewports: Map<string, { displaySetInstanceUIDs?: string[] }>;
    };
  };
  hangingProtocolService: {
    getState: () => { protocolId?: string };
    getViewportsRequireUpdate: (viewportId: string, uid: string, esHP: boolean) => unknown[];
  };
  cornerstoneViewportService: Suscribible & {
    getCornerstoneViewport: (id: string) => Types.IViewport | null | undefined;
  };
};

export type Host = {
  servicesManager: { services: Servicios };
  commandsManager: { run: (nombre: string, opciones?: Record<string, unknown>) => unknown };
};

type Vista = {
  id: string;
  viewport: Types.IStackViewport | Types.IVolumeViewport;
  displaySet: DisplaySet;
};

const PROTOCOLOS: Record<Layout, string> = {
  uno: 'default',
  mpr: 'mpr',
  '3d': 'mprAnd3DVolumeViewport',
};

const CABEZA =
  /head|brain|skull|face|neck|orbit|sinus|cabeza|cerebro|craneo|cráneo|encefalo|encéfalo|cuello/i;

const NO_IMAGEN = ['SEG', 'SR', 'RTSTRUCT', 'RTPLAN', 'RTDOSE', 'PR', 'KO', 'SM', 'ECG', 'DOC'];

// Por debajo de los 5 s / 10 s que espera la app, para contestar siempre nosotros.
const ESPERA_MS = 4500;
const ESPERA_CAPTURA_MS = 9000;

function esStack(viewport: unknown): viewport is Types.IStackViewport {
  return (viewport as Types.IViewport).type === Enums.ViewportType.STACK;
}

function numeroSerie(ds: DisplaySet): number | null {
  const valor = ds.SeriesNumber;
  if (valor === undefined || valor === null || valor === '') {
    return null;
  }
  return Number.isFinite(Number(valor)) ? Number(valor) : null;
}

function redondear(valor: number): number {
  return Math.round(valor * 1000) / 1000;
}

/** Lee y maneja el visor. No sabe nada de postMessage. */
export class Visor {
  private readonly host: Host;
  /** Ya hubo imagen: de acá en más, no tenerla es transitorio (se está dibujando). */
  private huboImagen = false;
  /** Plazo del comando en curso (el puente los ejecuta de a uno). */
  private limite = 0;

  constructor(host: Host) {
    this.host = host;
  }

  private get servicios(): Servicios {
    return this.host.servicesManager.services;
  }

  /** Series que se pueden mostrar, por número; una entrada por SeriesInstanceUID. */
  private displaySets(): DisplaySet[] {
    const vistos = new Set<string>();
    return this.servicios.displaySetService
      .getActiveDisplaySets()
      .filter(
        ds =>
          !ds.unsupported &&
          !ds.madeInClient &&
          !NO_IMAGEN.includes(ds.Modality ?? '') &&
          (ds.numImageFrames ?? 0) > 0
      )
      .sort((a, b) => (numeroSerie(a) ?? Infinity) - (numeroSerie(b) ?? Infinity) || 0)
      .filter(ds => !vistos.has(ds.SeriesInstanceUID) && vistos.add(ds.SeriesInstanceUID));
  }

  series(): SerieResumen[] {
    return this.displaySets().map(ds => ({
      uid: ds.SeriesInstanceUID,
      numero: numeroSerie(ds),
      descripcion: ds.SeriesDescription ?? '',
      modalidad: ds.Modality ?? '',
      cortes: ds.numImageFrames ?? 0,
      esVolumen: ds.isReconstructable === true,
    }));
  }

  /** Cabeza o cuello en cualquier serie: ahí no se hace 3D (TCIA prohíbe reconstruir caras). */
  private esCabeza(): boolean {
    return this.displaySets().some(ds => {
      const i = ds.instances?.[0];
      return CABEZA.test(
        [i?.BodyPartExamined, i?.StudyDescription, i?.ProtocolName, ds.SeriesDescription].join(' ')
      );
    });
  }

  private layout(): Layout {
    const { protocolId } = this.servicios.hangingProtocolService.getState();
    if (protocolId === PROTOCOLOS.mpr) {
      return 'mpr';
    }
    return protocolId === PROTOCOLOS['3d'] ? '3d' : 'uno';
  }

  /** El viewport activo; si es el render 3D (no tiene cortes), el primero con cortes. */
  private vista(): Vista | null {
    const { activeViewportId, viewports } = this.servicios.viewportGridService.getState();
    const ids = [activeViewportId, ...viewports.keys()];
    for (const id of ids) {
      const viewport = id && this.servicios.cornerstoneViewportService.getCornerstoneViewport(id);
      const uid = id && viewports.get(id)?.displaySetInstanceUIDs?.[0];
      const displaySet = uid && this.servicios.displaySetService.getDisplaySetByUID(uid);
      if (!id || !viewport || !displaySet) {
        if (id === activeViewportId) {
          return null; // el activo todavía se está montando
        }
        continue;
      }
      if (esStack(viewport) || viewport.type === Enums.ViewportType.ORTHOGRAPHIC) {
        const vista = { id, displaySet, viewport: viewport as unknown as Vista['viewport'] };
        if (!this.lista(vista)) {
          return null;
        }
        this.huboImagen = true;
        return vista;
      }
    }
    return null;
  }

  /**
   * Lista = lo que está EN PANTALLA es la serie y el corte que informa el viewport.
   * Importa porque la app da por revisado cada corte que aparece en `estado`.
   */
  private lista({ viewport, displaySet }: Vista): boolean {
    if (viewport.viewportStatus !== Enums.ViewportStatus.RENDERED) {
      return false;
    }
    if (esStack(viewport)) {
      const imageId = viewport.getCurrentImageId();
      return (
        !!imageId &&
        viewport.getCornerstoneImage()?.imageId === imageId &&
        metaData.get('instance', imageId)?.SeriesInstanceUID === displaySet.SeriesInstanceUID
      );
    }
    return (
      !!viewport.getImageData() &&
      viewport.getAllVolumeIds().some(id => id.includes(displaySet.displaySetInstanceUID))
    );
  }

  private exigirVista(): Vista {
    const vista = this.vista();
    if (!vista) {
      throw new ErrorPuente('sin_viewport', 'Todavía no hay una imagen en pantalla');
    }
    return vista;
  }

  private corte({ viewport }: Vista): number {
    return (esStack(viewport) ? viewport.getCurrentImageIdIndex() : viewport.getSliceIndex()) + 1;
  }

  estado(): Estado | null {
    const vista = this.vista();
    const voi = vista?.viewport.getProperties()?.voiRange;
    if (!vista || !voi) {
      return null;
    }
    const { displaySet, viewport } = vista;
    const { windowWidth, windowCenter } = csUtils.windowLevel.toWindowLevel(voi.lower, voi.upper);
    const centro = redondear(windowCenter);
    const ancho = redondear(windowWidth);
    return {
      studyUid: displaySet.StudyInstanceUID,
      serie: {
        uid: displaySet.SeriesInstanceUID,
        numero: numeroSerie(displaySet),
        descripcion: displaySet.SeriesDescription ?? '',
      },
      corte: this.corte(vista),
      total: viewport.getNumberOfSlices(),
      ventana: {
        centro,
        ancho,
        preset: displaySet.Modality === 'CT' ? presetDe(centro, ancho) : null,
      },
      zoom: redondear(viewport.getZoom()),
      layout: this.layout(),
    };
  }

  /** Espera por sondeo a que el visor esté quieto y se cumpla `condicion`. */
  private async esperar(condicion: (vista: Vista) => boolean): Promise<Vista> {
    for (;;) {
      const vista = this.vista();
      if (vista && condicion(vista)) {
        return vista;
      }
      if (Date.now() > this.limite) {
        throw new ErrorPuente('interno', 'El visor no terminó de aplicar el comando a tiempo');
      }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }

  private async irA(indice: number): Promise<void> {
    const vista = this.exigirVista();
    const { viewport } = vista;
    if (esStack(viewport)) {
      // La espera de abajo decide; acá solo se evita un rechazo sin atender.
      viewport.setImageIdIndex(indice).catch(() => undefined);
    } else {
      csUtils.scroll(viewport as unknown as Parameters<typeof csUtils.scroll>[0], {
        delta: indice - (this.corte(vista) - 1),
      });
    }
    await this.esperar(v => v.id === vista.id && this.corte(v) === indice + 1);
  }

  private async cambiarSerie(destino: DisplaySet): Promise<void> {
    const { id, displaySet } = this.exigirVista();
    if (displaySet.SeriesInstanceUID === destino.SeriesInstanceUID) {
      return;
    }
    if (this.layout() !== 'uno' && !destino.isReconstructable) {
      throw new ErrorPuente('no_soportado', 'La serie no es un volumen y el layout lo requiere');
    }
    const { isHangingProtocolLayout } = this.servicios.viewportGridService.getState();
    const viewportsToUpdate = this.servicios.hangingProtocolService.getViewportsRequireUpdate(
      id,
      destino.displaySetInstanceUID,
      isHangingProtocolLayout
    );
    this.host.commandsManager.run('setDisplaySetsForViewports', { viewportsToUpdate });
    await this.esperar(v => v.displaySet.SeriesInstanceUID === destino.SeriesInstanceUID);
  }

  private async serie(comando: Extract<Comando, { nombre: 'serie' }>): Promise<void> {
    const actual = this.exigirVista().displaySet;
    const todas = this.displaySets();
    let destino: DisplaySet | undefined;
    if (comando.por === 'uid') {
      destino = todas.find(ds => ds.SeriesInstanceUID === comando.uid);
    } else if (comando.por === 'numero') {
      destino = todas.find(ds => numeroSerie(ds) === comando.numero);
    } else {
      const indice = todas.findIndex(ds => ds.SeriesInstanceUID === actual.SeriesInstanceUID);
      destino = indice < 0 ? undefined : todas[indice + comando.paso];
    }
    if (!destino) {
      throw new ErrorPuente('argumento_invalido', 'El estudio no tiene esa serie');
    }
    await this.cambiarSerie(destino);
  }

  private async cambiarLayout(tipo: Layout): Promise<void> {
    const { displaySet } = this.exigirVista();
    if (tipo === '3d' && this.esCabeza()) {
      throw new ErrorPuente('no_soportado', 'Sin 3D en estudios de cabeza');
    }
    if (this.layout() === tipo) {
      return;
    }
    if (tipo !== 'uno' && !displaySet.isReconstructable) {
      throw new ErrorPuente('no_soportado', 'La serie no es un volumen reconstruible');
    }
    const aplicado = this.host.commandsManager.run('setHangingProtocol', {
      protocolId: PROTOCOLOS[tipo],
      restoreCachedLayout: false,
    });
    if (aplicado === false) {
      throw new ErrorPuente('no_soportado', 'El layout no se puede aplicar a este estudio');
    }
    const enLayout = (v: Vista) =>
      this.layout() === tipo && esStack(v.viewport) === (tipo === 'uno');
    await this.esperar(enLayout);
    // El protocolo `default` elige su propia serie: se vuelve a la que se miraba.
    await this.cambiarSerie(displaySet);
  }

  /** Zoom y paneo a "ajustado", sin cambiar de corte (en volumen resetCamera recentra: se vuelve). */
  private async ajustar(vista: Vista, indice: number): Promise<void> {
    vista.viewport.resetCamera({ resetPan: true, resetZoom: true, resetToCenter: false });
    await this.renderizar(vista.viewport);
    if (!esStack(vista.viewport)) {
      await this.irA(indice);
    }
  }

  private async capturar(): Promise<{ dataUrl: string; ancho: number; alto: number }> {
    const { activeViewportId } = this.servicios.viewportGridService.getState();
    this.exigirVista();
    // El 3D no tiene cortes pero sí se puede capturar: se usa el activo tal cual.
    const viewport =
      activeViewportId &&
      this.servicios.cornerstoneViewportService.getCornerstoneViewport(activeViewportId);
    if (!viewport) {
      throw new ErrorPuente('sin_viewport', 'No hay un viewport activo');
    }
    await this.renderizar(viewport);
    // Solo el canvas de la imagen: los overlays son DOM y las anotaciones SVG, quedan afuera.
    const canvas = viewport.getCanvas();
    return { dataUrl: canvas.toDataURL('image/png'), ancho: canvas.width, alto: canvas.height };
  }

  private renderizar(viewport: Pick<Types.IViewport, 'element' | 'render'>): Promise<void> {
    return new Promise((resolve, reject) => {
      const { element } = viewport;
      const evento = Enums.Events.IMAGE_RENDERED;
      const listo = () => {
        clearTimeout(reloj);
        element.removeEventListener(evento, listo);
        resolve();
      };
      const reloj = setTimeout(() => {
        element.removeEventListener(evento, listo);
        reject(new ErrorPuente('interno', 'El visor no llegó a dibujar la imagen'));
      }, this.limite - Date.now());
      element.addEventListener(evento, listo);
      viewport.render();
    });
  }

  /** Ejecuta un comando ya validado. Devuelve `resultado`, si lo hay. */
  async ejecutar(comando: Comando): Promise<unknown> {
    this.limite = Date.now() + (comando.nombre === 'capturar' ? ESPERA_CAPTURA_MS : ESPERA_MS);
    const vista = this.huboImagen ? await this.esperar(() => true) : this.exigirVista();
    const resultado = await this.aplicar(comando, vista);
    await this.esperar(() => true); // el Estado de la respuesta es el que ya está dibujado
    return resultado;
  }

  private async aplicar(comando: Comando, vista: Vista): Promise<unknown> {
    const { viewport } = vista;
    const total = viewport.getNumberOfSlices();
    const actual = this.corte(vista);
    switch (comando.nombre) {
      case 'siguiente':
        return this.irA(Math.min(actual - 1 + comando.n, total - 1));
      case 'anterior':
        return this.irA(Math.max(actual - 1 - comando.n, 0));
      case 'ir_a':
        if (comando.corte > total) {
          throw new ErrorPuente('argumento_invalido', `corte tiene que estar entre 1 y ${total}`);
        }
        return this.irA(comando.corte - 1);
      case 'primero':
        return this.irA(0);
      case 'ultimo':
        return this.irA(total - 1);
      case 'zoom':
        if (comando.factor === null) {
          return this.ajustar(vista, actual - 1);
        }
        viewport.setZoom(viewport.getZoom() * comando.factor);
        return this.renderizar(viewport);
      case 'ventana':
        if (comando.preset && vista.displaySet.Modality !== 'CT') {
          throw new ErrorPuente('no_soportado', 'Los presets en HU solo aplican a series de TC');
        }
        this.host.commandsManager.run('setViewportWindowLevel', {
          viewportId: vista.id,
          windowWidth: comando.ancho,
          windowCenter: comando.centro,
          displaySetInstanceUID: vista.displaySet.displaySetInstanceUID,
        });
        return;
      case 'serie':
        return this.serie(comando);
      case 'layout':
        return this.cambiarLayout(comando.tipo);
      case 'reset':
        viewport.resetProperties(); // en volumen también recentra el corte
        return this.ajustar(vista, actual - 1);
      case 'capturar':
        return this.capturar();
      case 'estado':
        return;
    }
  }

  /** Avisa ante cualquier cosa que pueda mover el Estado. Devuelve cómo dejar de escuchar. */
  observar(alCambiar: () => void): () => void {
    const { viewportGridService, cornerstoneViewportService, displaySetService } = this.servicios;
    const elementos = new Set<HTMLElement>();
    const engancharElementos = () => {
      (getRenderingEngines() ?? []).forEach(motor =>
        motor.getViewports().forEach(({ element }) => {
          if (!elementos.has(element)) {
            elementos.add(element);
            element.addEventListener(Enums.Events.IMAGE_RENDERED, alCambiar);
          }
        })
      );
      alCambiar();
    };
    const bajas = [
      ...['ACTIVE_VIEWPORT_ID_CHANGED', 'GRID_STATE_CHANGED', 'VIEWPORTS_READY'].map(evento =>
        viewportGridService.subscribe(viewportGridService.EVENTS[evento], engancharElementos)
      ),
      cornerstoneViewportService.subscribe(
        cornerstoneViewportService.EVENTS.VIEWPORT_DATA_CHANGED,
        engancharElementos
      ),
      displaySetService.subscribe(displaySetService.EVENTS.DISPLAY_SETS_ADDED, alCambiar),
    ];
    engancharElementos();
    return () => {
      bajas.forEach(baja => baja.unsubscribe());
      elementos.forEach(e => e.removeEventListener(Enums.Events.IMAGE_RENDERED, alCambiar));
    };
  }
}
