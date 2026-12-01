import { id } from './id';
import { Puente } from './puente';
import { Host, Visor } from './visor';

type AppConfig = { iridiaPuente?: { origenesPermitidos?: string[] } };

let configuracion: AppConfig = {};
let puente: Puente | null = null;

/** Lo llama el modo en su `onModeEnter`: OHIF no le dice a la extensión qué modo entra. */
function iniciar({ servicesManager, commandsManager }: Host): void {
  puente?.destruir();
  const visor = new Visor({ servicesManager, commandsManager });
  puente = new Puente(visor, configuracion.iridiaPuente?.origenesPermitidos);
}

function detener(): void {
  puente?.destruir();
  puente = null;
}

const extension = {
  id,

  preRegistration({ appConfig = {} }: { appConfig?: AppConfig }): void {
    configuracion = appConfig;
  },

  /** Red de seguridad, por si el modo no llamó a `detener`. */
  onModeExit: detener,

  getUtilityModule() {
    return [{ name: 'puente', exports: { iniciar, detener } }];
  },
};

export default extension;
