//Configuration that is edited on the device
//[USB_Mode_Diagnostics Configuration Start]************************/
export const config = {
  // How long the events are logged, in minutes (counted from the Events line). Then all listeners are removed and "Events end" is logged.
  eventMinutes: 30,
  // At most this many events are logged per kind, then one line says that the rest is suppressed.
  maxEventsPerKind: 20
};
//[USB_Mode_Diagnostics Configuration End]************************/

//DO NOT EDIT below this LINE. You do so at your own risk :)

//Tree-shaking would inline unchanged values of the object above, so a value edited on the device would have no effect.
//Rollup must see config passed to a call that may change it. The object stays extensible (not sealed), so the macro can add
//a default for a key that an older block lacks
Object.assign(config, {});
