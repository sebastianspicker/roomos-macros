//Configuration that is edited on the device
//[Collection_Probe Configuration Start]************************/
export const config = {
  // true allows the UI tests (a probe panel, a text input and Message Send). false never changes anything.
  active: false,
  // How long the events are logged, in minutes (counted from the Done line).
  eventMinutes: 30,
  // At most this many events are logged per kind, then one line says that the rest is suppressed.
  maxEventsPerKind: 20
};
//[Collection_Probe Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
