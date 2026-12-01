import i18n from 'i18next';

import { id } from './id';
import toolbarButtons from './toolbarButtons';

const ohif = {
  layout: '@ohif/extension-default.layoutTemplateModule.viewerLayout',
  sopClassHandler: '@ohif/extension-default.sopClassHandlerModule.stack',
  thumbnailList: '@ohif/extension-default.panelModule.seriesList',
  viewport: '@ohif/extension-cornerstone.viewportModule.cornerstone',
  tools: '@ohif/extension-cornerstone.utilityModule.tools',
};

const PUENTE = '@iridia/extension-puente.utilityModule.puente';

const extensionDependencies = {
  '@ohif/extension-default': '>=3.14.0-beta.0 <4',
  '@ohif/extension-cornerstone': '>=3.14.0-beta.0 <4',
  '@iridia/extension-puente': '>=3.14.0-beta.0 <4',
};

const NO_IMAGEN = ['SEG', 'RTSTRUCT', 'RTPLAN', 'PR', 'SR', 'KO', 'DOC', 'SM', 'ECG'];

/** Los presets del contrato, en el menú de ventana del viewport. */
const PRESETS_TC = [
  { id: 'cerebro', description: 'Cerebro', window: '80', level: '40' },
  { id: 'subdural', description: 'Subdural', window: '200', level: '75' },
  { id: 'acv', description: 'ACV', window: '40', level: '40' },
  { id: 'pulmon', description: 'Pulmón', window: '1500', level: '-600' },
  { id: 'mediastino', description: 'Mediastino', window: '350', level: '50' },
  { id: 'abdomen', description: 'Abdomen', window: '400', level: '50' },
  { id: 'higado', description: 'Hígado', window: '150', level: '30' },
  { id: 'hueso', description: 'Hueso', window: '2000', level: '500' },
];

type Parametros = { servicesManager: any; extensionManager: any; commandsManager: any };

function crearToolGroups({ servicesManager, extensionManager }: Parametros): void {
  const { toolGroupService } = servicesManager.services;
  const { toolNames, Enums } = extensionManager.getModuleEntry(ohif.tools).exports;
  const { Primary, Auxiliary, Secondary, Wheel } = Enums.MouseBindings;
  const comunes = [
    { toolName: toolNames.Pan, bindings: [{ mouseButton: Auxiliary }] },
    { toolName: toolNames.Zoom, bindings: [{ mouseButton: Secondary }, { numTouchPoints: 2 }] },
  ];
  for (const grupo of ['default', 'mpr']) {
    toolGroupService.createToolGroupAndAddTools(grupo, {
      active: [
        { toolName: toolNames.WindowLevel, bindings: [{ mouseButton: Primary }] },
        ...comunes,
        {
          toolName: toolNames.StackScroll,
          bindings: [{ mouseButton: Wheel }, { numTouchPoints: 3 }],
        },
      ],
      passive: [{ toolName: toolNames.Length }],
    });
  }
  toolGroupService.createToolGroupAndAddTools('volume3d', {
    active: [
      { toolName: toolNames.TrackballRotateTool, bindings: [{ mouseButton: Primary }] },
      ...comunes,
    ],
  });
}

const modeInstance = {
  id,
  routeName: 'iridia-informe',
  displayName: 'Informe',
  extensions: extensionDependencies,
  hangingProtocol: 'default',
  sopClassHandlers: [ohif.sopClassHandler],
  validationTags: { study: [], series: [] },

  modeCustomizations: {
    'cornerstone.windowLevelPresets': { $set: { CT: PRESETS_TC } },
    // Sin fecha ni descripción (texto libre del equipo) sobre la imagen; quedan ventana y corte.
    'viewportOverlay.topLeft': { $set: [] },
    // "Corte 10 de 27": el número de instancia del DICOM confunde con el orden del corte.
    'viewportOverlay.bottomRight': {
      $set: [
        {
          id: 'Corte',
          inheritsFrom: 'ohif.overlayItem',
          label: '',
          title: 'Corte',
          contentF: ({ imageSliceData }: any) =>
            imageSliceData?.numberOfSlices > 0
              ? `Corte ${imageSliceData.imageIndex + 1} de ${imageSliceData.numberOfSlices}`
              : null,
        },
      ],
    },
    // Sin deshacer/rehacer ni paciente en el encabezado.
    'ohif.headerRightSide': { $set: { items: [] } },
    // Solo el estudio que se informa: sin otros estudios del paciente en el panel.
    'studyBrowser.studyMode': { $set: 'primary' },
  },

  isValidMode: ({ modalities }: { modalities: string }) => ({
    valid: modalities.split('\\').some(modalidad => !NO_IMAGEN.includes(modalidad)),
    description: 'El estudio no tiene imágenes para informar',
  }),

  onModeEnter(parametros: Parametros): void {
    const { servicesManager, extensionManager } = parametros;
    const { toolbarService, measurementService } = servicesManager.services;
    i18n.addResourceBundle(
      'es',
      'WindowLevelActionMenu',
      {
        'Back to Display Options': 'Volver',
        Grayscale: 'Escala de grises',
        'Modality Window Presets': 'Ventanas',
        'Display Color bar': 'Mostrar barra de color',
        'Color LUT': 'Escala de color',
        'Preview in viewport': 'Vista previa',
      },
      true,
      true
    );
    i18n.changeLanguage('es');
    measurementService.clearMeasurements();
    crearToolGroups(parametros);
    toolbarService.register(toolbarButtons);
    toolbarService.updateSection('primary', [
      'WindowLevel',
      'Zoom',
      'Pan',
      'Length',
      'StackScroll',
    ]);
    toolbarService.updateSection('viewportActionMenu.bottomLeft', ['windowLevelMenu']);
    extensionManager.getModuleEntry(PUENTE).exports.iniciar(parametros);
  },

  onModeExit({ servicesManager, extensionManager }: Parametros): void {
    extensionManager.getModuleEntry(PUENTE)?.exports.detener();
    const {
      toolGroupService,
      syncGroupService,
      segmentationService,
      cornerstoneViewportService,
      uiDialogService,
      uiModalService,
    } = servicesManager.services;
    uiDialogService.hideAll();
    uiModalService.hide();
    toolGroupService.destroy();
    syncGroupService.destroy();
    segmentationService.destroy();
    cornerstoneViewportService.destroy();
  },

  routes: [
    {
      path: 'iridia-informe',
      layoutTemplate: () => ({
        id: ohif.layout,
        props: {
          leftPanels: [ohif.thumbnailList],
          leftPanelClosed: true,
          leftPanelResizable: true,
          rightPanels: [],
          rightPanelClosed: true,
          viewports: [{ namespace: ohif.viewport, displaySetsToDisplay: [ohif.sopClassHandler] }],
        },
      }),
    },
  ],
};

const mode = {
  id,
  modeFactory: () => modeInstance,
  extensionDependencies,
};

export default mode;
