//Default texts of the messages; single texts can be overridden in config.texts.
//The text of a message holds times only, never a title or an organizer
export const texts = {
  en: {
    usageTitle: 'Room usage',
    usageText: 'Figures from {from} to {to} ({samples} samples).',
    noShowTitle: 'Booking without attendance',
    noShowText: 'Nobody came to the booking from {start} to {end}.'
  },
  de: {
    usageTitle: 'Raumnutzung',
    usageText: 'Zahlen von {from} bis {to} ({samples} Messungen).',
    noShowTitle: 'Buchung ohne Anwesenheit',
    noShowText: 'Zur Buchung von {start} bis {end} ist niemand gekommen.'
  }
};
