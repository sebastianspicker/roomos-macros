//Default texts; single texts can be overridden in config.texts. The PIN texts are merged in from shared/pin.js
import { PIN_TEXTS } from '../shared/pin.js';

export const texts = {
  en: {
    ...PIN_TEXTS.en,
    blockedTitle: 'Call not allowed',
    blockedText: 'This call is not allowed here and was ended. Need it? Ask AV/IT support.',
    blockedHostText: 'Calls to {host} are not allowed here. The call was ended. Need it? Ask AV/IT support.',
    unknownText: 'The destination of this call could not be checked. The call was ended.',
    incomingText: 'Calls from this caller are not allowed. The call was ended.',
    panelName: 'Allow call (PIN)',
    panelNameActive: 'Calls allowed: {min} min',
    bypassActiveText: 'Other calls are allowed for another {min} min.',
    endNow: 'End now',
    close: 'Close'
  },
  de: {
    ...PIN_TEXTS.de,
    blockedTitle: 'Anruf nicht erlaubt',
    blockedText: 'Dieser Anruf ist hier nicht erlaubt und wurde beendet. Bei Bedarf: Medientechnik fragen.',
    blockedHostText: 'Anrufe zu {host} sind hier nicht erlaubt. Der Anruf wurde beendet. Bei Bedarf: Medientechnik fragen.',
    unknownText: 'Das Ziel dieses Anrufs konnte nicht geprüft werden. Der Anruf wurde beendet.',
    incomingText: 'Anrufe von diesem Anrufer sind nicht erlaubt. Der Anruf wurde beendet.',
    panelName: 'Anruf freigeben (PIN)',
    panelNameActive: 'Anrufe frei: {min} Min.',
    bypassActiveText: 'Andere Anrufe sind noch {min} Min. erlaubt.',
    endNow: 'Jetzt beenden',
    close: 'Schließen'
  }
};
