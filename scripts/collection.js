//The macros of the collection: the one list that scripts/build.js, scripts/size.js, scripts/deploy.js and the collection tests read
//name: the macro name on the device (dist/<name>.js); slug: the folder macros/<slug>/ of its source, from which dir, entry
//(main.js), banner (banner.txt) and config (config.js) are derived, all relative to the repository root;
//treeshake: optional, default false (USB Mode relies on it); contract: true runs the collection contract test on dist/<name>.js,
//prefix: the PanelId and WidgetId prefix of the macro (checked by the contract test);
//contractAllowLogs: optional list of RegExps for warn/error logs that the contract test accepts when it boots the default configuration;
//contractNoPanel: optional, true when the default configuration installs no panel (e.g. a required setting is empty)
const ENTRIES = [
  { name: 'USB_Mode_Version_2', slug: 'usb-mode' },
  { name: 'Soft_Mute', slug: 'soft-mute', treeshake: true, contract: true, prefix: 'prjMUTE_' },
  { name: 'Language_Selector', slug: 'language-selector', treeshake: true, contract: true, prefix: 'prjLANG_' },
  { name: 'Room_Control', slug: 'room-control', treeshake: true, contract: true, prefix: 'prjRC_' },
  { name: 'Camera_Control', slug: 'camera-control', treeshake: true, contract: true, prefix: 'prjCAM_' },
  { name: 'Image_Tuning', slug: 'image-tuning', treeshake: true, contract: true, prefix: 'prjIMG_' },
  { name: 'Audio_Tuning', slug: 'audio-tuning', treeshake: true, contract: true, prefix: 'prjAUD_' },
  { name: 'Join_Zoom', slug: 'join-zoom', treeshake: true, contract: true, prefix: 'prjZOOM_' },
  { name: 'Room_Reset', slug: 'room-reset', treeshake: true, contract: true, prefix: 'prjRR_', contractNoPanel: true },
  { name: 'Meeting_End_Warning', slug: 'meeting-end-warning', treeshake: true, contract: true, prefix: 'prjMEW_', contractNoPanel: true },
  { name: 'Scheduler', slug: 'scheduler', treeshake: true, contract: true, prefix: 'prjSCH_', contractNoPanel: true },
  { name: 'Quick_Help', slug: 'quick-help', treeshake: true, contract: true, prefix: 'prjQH_' },
  {
    name: 'Settings_Pro', slug: 'settings-pro', treeshake: true, contract: true, prefix: 'prjSP_',
    contractAllowLogs: [/No PIN is set/], contractNoPanel: true
  },
  {
    name: 'Help_Button', slug: 'help-button', treeshake: true, contract: true, prefix: 'prjHELP_',
    contractAllowLogs: [/No notification target is configured/], contractNoPanel: true
  },
  {
    name: 'Call_Feedback', slug: 'call-feedback', treeshake: true, contract: true, prefix: 'prjCF_',
    contractAllowLogs: [/No notification target is configured/], contractNoPanel: true
  },
  {
    name: 'Call_Guard', slug: 'call-guard', treeshake: true, contract: true, prefix: 'prjCG_',
    contractAllowLogs: [/There is no allow list/], contractNoPanel: true
  },
  { name: 'SIP_Join', slug: 'sip-join', treeshake: true, contract: true, prefix: 'prjSIP_' },
  {
    name: 'Health_Monitor', slug: 'health-monitor', treeshake: true, contract: true, prefix: 'prjHM_',
    contractAllowLogs: [/No notification target is configured/], contractNoPanel: true
  },
  {
    name: 'Room_Usage', slug: 'room-usage', treeshake: true, contract: true, prefix: 'prjRU_',
    contractAllowLogs: [/No notification target is configured/], contractNoPanel: true
  },
  { name: 'Collection_Probe', slug: 'collection-probe', treeshake: true, contract: true, prefix: 'prjPROBE_', contractNoPanel: true },
  { name: 'USB_Mode_Diagnostics', slug: 'usb-diagnostics', treeshake: true, contract: true, prefix: 'prjDIAG_', contractNoPanel: true },
  {
    name: 'Macro_Manager', slug: 'macro-manager', treeshake: true, contract: true, prefix: 'prjMM_',
    contractAllowLogs: [/No PIN is set/], contractNoPanel: true
  }
];

export const MACROS = ENTRIES.map(macro => ({
  ...macro,
  dir: `macros/${macro.slug}/`,
  entry: `macros/${macro.slug}/main.js`,
  banner: `macros/${macro.slug}/banner.txt`,
  config: `macros/${macro.slug}/config.js`
}));

//Size budgets, shared by scripts/size.js (npm run size) and the size test of test/collection/contract.test.js
export const BUNDLE_BUDGET_KB = 135;
//The whole of dist/. The assumed macro storage of a device is 2 MB; this leaves about 300 KB of it for the storage macros and others
export const COLLECTION_BUDGET_KB = 1740;
