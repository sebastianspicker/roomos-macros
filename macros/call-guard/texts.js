//Default texts; single texts can be overridden in config.texts. The PIN texts are merged in from shared/pin.js
import { PIN_TEXTS } from '../shared/pin.js';

export const texts = {
  en: {
    ...PIN_TEXTS.en,
    blockedTitle: 'Call not permitted',
    blockedText: 'Calls to this destination are not permitted. The call was ended.',
    blockedHostText: 'Calls to {host} are not permitted. The call was ended.',
    unknownText: 'The destination of this call could not be checked. The call was ended.',
    incomingText: 'Calls from this caller are not permitted. The call was ended.',
    panelName: 'Allow other call',
    panelNameActive: 'Calls allowed: {min} min',
    bypassActiveText: 'Other calls are allowed for another {min} min.',
    endNow: 'End now',
    close: 'Close'
  },
  de: {
    ...PIN_TEXTS.de,
    blockedTitle: 'Anruf nicht erlaubt',
    blockedText: 'Anrufe zu diesem Ziel sind nicht erlaubt. Der Anruf wurde beendet.',
    blockedHostText: 'Anrufe zu {host} sind nicht erlaubt. Der Anruf wurde beendet.',
    unknownText: 'Das Ziel dieses Anrufs konnte nicht geprüft werden. Der Anruf wurde beendet.',
    incomingText: 'Anrufe von diesem Anrufer sind nicht erlaubt. Der Anruf wurde beendet.',
    panelName: 'Anderen Anruf erlauben',
    panelNameActive: 'Anrufe erlaubt: {min} Min.',
    bypassActiveText: 'Andere Anrufe sind noch {min} Min. erlaubt.',
    endNow: 'Jetzt beenden',
    close: 'Schließen'
  }
};
