// Historical periods of Montbéliard. They colour the interface and the
// timeline, and give visitors a one-line sense of "where they are" in time.
// Blurbs only state facts found in the project's sources (see events.json).

export const ERAS = [
  {
    from: 1716, to: 1793,
    name: 'Principauté de Wurtemberg',
    blurb: 'Une terre francophone et luthérienne, gouvernée par les ducs de Wurtemberg.',
    color: '#6d3b74',
  },
  {
    from: 1793, to: 1815,
    name: 'Révolution et Empire',
    blurb: 'La principauté devient française : les clés de la ville sont remises en 1793.',
    color: '#2f4d8a',
  },
  {
    from: 1815, to: 1914,
    name: 'Âge industriel',
    blurb: 'Horlogeries, filatures, fonderies, canal et chemin de fer : la ville s’industrialise.',
    color: '#a2361f',
  },
  {
    from: 1914, to: 1945,
    name: 'Temps des guerres',
    blurb: 'Deux guerres mondiales, l’occupation, puis la libération le 17 novembre 1944.',
    color: '#5a5634',
  },
  {
    from: 1945, to: 1975,
    name: 'Reconstruction et croissance',
    blurb: 'Nouveaux quartiers, rivières couvertes, ponts : la ville s’étend de toutes parts.',
    color: '#24706b',
  },
  {
    from: 1975, to: 2026,
    name: 'Ville d’aujourd’hui',
    blurb: 'Rues piétonnes, friches devenues parcs : la ville se réinvente.',
    color: '#3f6b2e',
  },
];

export const eraAt = (year) => ERAS.find((e) => year < e.to) ?? ERAS[ERAS.length - 1];
