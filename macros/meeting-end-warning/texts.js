//Default texts; single texts can be overridden in config.texts
export const texts = {
  en: {
    alertTitle: 'Meeting ends soon',
    alertText: 'This meeting ends in {minutes} minutes (at {time}).',
    alertTextOne: 'This meeting ends in 1 minute (at {time}).',
    alertNext: 'The room is booked again from {time}.',
    promptTitle: 'Meeting ends',
    promptText: 'The booking has ended and the room is booked again from {time}. End the call?',
    optionEnd: 'End call',
    optionContinue: 'Continue'
  },
  de: {
    alertTitle: 'Besprechung endet bald',
    alertText: 'Diese Besprechung endet in {minutes} Minuten (um {time} Uhr).',
    alertTextOne: 'Diese Besprechung endet in 1 Minute (um {time} Uhr).',
    alertNext: 'Der Raum ist ab {time} Uhr wieder gebucht.',
    promptTitle: 'Besprechung endet',
    promptText: 'Die Buchung ist zu Ende und der Raum ist ab {time} Uhr wieder gebucht. Anruf beenden?',
    optionEnd: 'Anruf beenden',
    optionContinue: 'Weiter'
  }
};
