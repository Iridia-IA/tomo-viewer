// Sin tipar con `Button`: importar @ohif/core ataría el modo al host (ver create-ohif).
const boton = (id: string, icon: string, label: string) => ({
  id,
  uiType: 'ohif.toolButton',
  props: {
    icon,
    label,
    tooltip: label,
    commands: {
      commandName: 'setToolActiveToolbar',
      commandOptions: { toolGroupIds: ['default', 'mpr', 'volume3d'] },
    },
    evaluate: 'evaluate.cornerstoneTool',
  },
});

const toolbarButtons = [
  boton('WindowLevel', 'tool-window-level', 'Ventana'),
  boton('Zoom', 'tool-zoom', 'Zoom'),
  boton('Pan', 'tool-move', 'Paneo'),
  boton('Length', 'tool-length', 'Longitud'),
  boton('StackScroll', 'tool-stack-scroll', 'Desplazar cortes'),
  {
    id: 'windowLevelMenu',
    uiType: 'ohif.windowLevelMenu',
    props: {
      icon: 'WindowLevel',
      label: 'Ventana',
      tooltip: 'Presets de ventana',
      evaluate: { name: 'evaluate.windowLevelMenu' },
    },
  },
];

export default toolbarButtons;
