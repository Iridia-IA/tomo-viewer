/** @type {AppTypes.Config} */
// Visor embebido en la app de informes: mismo origen, detrás de la sesión de Ymir.
// Contrato: PUENTE.md del módulo `visor`. Sin OIDC: alcanza con la cookie same-origin.
window.config = {
  name: 'config/iridia.js',
  routerBasename: '/api/modules/visor/ohif',
  showStudyList: false,
  // Sin nombre, ID ni sexo del paciente en el encabezado.
  showPatientInfo: 'disabled',
  extensions: [],
  modes: ['@iridia/mode-informe'],
  // Vacío = solo el mismo origen. Si se lista alguno, reemplaza al mismo origen.
  iridiaPuente: { origenesPermitidos: [] },
  maxNumberOfWebWorkers: 3,
  showWarningMessageForCrossOrigin: false,
  showCPUFallbackMessage: true,
  showLoadingIndicator: true,
  strictZSpacingForVolumeViewport: true,
  investigationalUseDialog: { option: 'never' },
  defaultDataSourceName: 'dicomweb',
  dataSources: [
    {
      namespace: '@ohif/extension-default.dataSourcesModule.dicomweb',
      sourceName: 'dicomweb',
      configuration: {
        friendlyName: 'PACS',
        name: 'orthanc',
        qidoRoot: '/api/modules/visor/dicom-web',
        wadoRoot: '/api/modules/visor/dicom-web',
        wadoUriRoot: '/api/modules/visor/dicom-web',
        imageRendering: 'wadors',
        thumbnailRendering: 'wadors',
        enableStudyLazyLoad: true,
        supportsFuzzyMatching: false,
        supportsWildcard: true,
        dicomUploadEnabled: false,
        omitQuotationForMultipartRequest: true,
        bulkDataURI: { enabled: true, relativeResolution: 'studies' },
      },
    },
  ],
  httpErrorHandler: error => {
    console.warn(`Error HTTP del PACS (status: ${error.status})`);
  },
};
