// All user-facing text, in English and French.
// The language comes from a saved choice, else the browser language; English otherwise.
// Usage: `L().play.newGrid`, `L().room.gotBingo(name)`.

export type Lang = "en" | "fr";
export const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "fr", label: "Français" },
];

const KEY = "bingo:lang";
const nbsp = " "; // French puts a (non-breaking) space before ! ? : ;

const s = (n: number, one: string, many: string) => (n === 1 ? one : many);

const en = {
  common: {
    copy: "Copy",
    copied: "Copied!",
    copyFailed: "Copy failed",
    play: "Play",
    back: "Back",
    close: "Close",
    printCards: "Print cards",
    language: "Language",
  },
  grid: {
    joker: "JOKER",
    jokerSquare: "Joker: already crossed",
    category: (n: number) => `Category ${n}`,
  },
  game: {
    bingo: (lines: number) => `BINGO!${lines > 1 ? ` ×${lines}` : ""}`,
    fullCard: "FULL CARD! ",
    tapsLeft: (text: string, n: number) => `${text}, ${n} taps left`,
    copyLink: "Copy bingo link",
    clear: "Clear",
    newGrid: "Shuffle",
    confirmClear: "Clear all your crossed boxes?",
    confirmNewGrid: "Get a new shuffled grid? Your crossed boxes will be cleared.",
    brokenLink: "This bingo link is broken or incomplete. Check that the whole link was copied.",
    cantOpen: "Can't open this bingo",
  },
  validate: {
    title: "Give your bingo a title.",
    size: (min: number, max: number) => `Grid size must be ${min}–${max}.`,
    addCategory: "Add at least one category.",
    turnOnCategory: "Turn on at least one category.",
    negative: "Percentages can't be negative.",
    total: (sum: number) => `Percentages add up to ${sum}%, they must total 100%.`,
    short: (label: string, need: number, has: number) => `“${label}” needs ${need} ${s(need, "sentence", "sentences")} but has ${has}.`,
    randomPercent: "Random counters: % of boxes must be 0–100.",
    randomRange: (max: number) => `Random counters: min and max must be whole numbers from 1 to ${max}, and min can't be above max.`,
    jokerRange: (max: number) => `Jokers: min and max must be whole numbers from 0 to ${max}, and min can't be above max.`,
    needSentence: "Add at least one sentence.",
    rangeNeedsFull: (sum: number, cells: number) =>
      `Random jokers replace sentences, so the sentences must fill the grid first: the categories give ${sum} ${s(sum, "cell", "cells")} and the grid has ${cells}. Add sentences, or choose "Auto" to fill the missing cells with jokers.`,
    rangeHint: `Random jokers replace sentences, so every cell needs a sentence first. Choose "Auto" to fill the missing cells with jokers instead.`,
    countsTotal: (sum: number, cells: number) =>
      `The categories give ${sum} ${s(sum, "cell", "cells")} but the grid has ${cells}. Change the numbers, or turn on jokers to fill the rest.`,
  },
  file: {
    notJson: "This file isn't valid JSON.",
    notBingo: "This file isn't a bingo saved from this app.",
    noItems: (n: number) => `Category ${n} has no sentence list.`,
  },
  editor: {
    heading: "Make your bingo",
    save: "Save",
    saveTitle: "Download this bingo as a .json file",
    import: "Import",
    importTitle: "Load a bingo from a .json file saved with Save",
    untitled: "untitled",
    confirmImport: (title: string) => `Replace your current draft with “${title}”?`,
    loadExample: "Load example",
    confirmExample: "Replace your current draft with the example?",
    startBlank: "Start blank",
    confirmBlank: "Clear everything and start from scratch?",
    title: "Title",
    titlePlaceholder: "e.g. Family dinner bingo",
    grid: "Grid",
    gridSize: "Grid size",
    freeCentre: "Joker in the centre",
    oddOnly: "Only odd sizes have a centre square",
    colourStyle: "Category colour",
    underline: "Underline",
    filled: "Filled",
    font: "Font",
    theme: "Theme",
    themeNone: "None",
    themes: { winter: "Winter", halloween: "Halloween", valentine: "Valentine", party: "Party" },
    accent: "Accent colour",
    accentReset: "Back to the default pink",
    accentResetLabel: "Reset accent colour",
    categories: "Categories",
    categoryOn: "Category is on: click to leave it out",
    categoryOff: "Category is off: click to use it",
    useCategory: "Use this category",
    categoryName: "Category name",
    categoryColor: "Colour of this category",
    percentage: "Percentage",
    removeCategory: "Remove category",
    sentencesPlaceholder: "One sentence per line.\nEnd a line with x3 to need 3 taps.",
    sentencesLabel: "Sentences, one per line",
    badge: (cells: number, sentences: number, counted: number) =>
      `${cells} ${s(cells, "cell", "cells")} · ${sentences} ${s(sentences, "sentence", "sentences")}` +
      (counted ? ` · ${counted} with a counter` : ""),
    badgeOff: (sentences: number) => `Off · ${sentences} ${s(sentences, "sentence", "sentences")}`,
    addCategory: "+ Add category",
    split: "Split % evenly (active)",
    autoBalance: "Auto balance",
    autoBalanceTitle: "Spread cells as evenly as possible without asking a category for more sentences than it has",
    notEnough: (n: number) => `Not enough sentences: the active categories need at least ${n} in total.`,
    countersTitle: "Counters",
    countersHelp1: "Some boxes can need several taps before they're crossed. Set it per sentence by ending the line with ",
    countersHelp2: ", or give a random share of the other boxes a random count:",
    randomCounters: "Random counters",
    percentBoxes: "% of boxes",
    minTaps: "Min taps",
    maxTaps: "Max taps",
    cellsToFill: (n: number) => `${n} cells to fill · `,
    assigned: (p: number) => `${p}% assigned`,
    shareBy: "Share by",
    byCells: "Cells",
    byPercent: "%",
    byCellsTitle: "Give each category a number of cells",
    byPercentTitle: "Give each category a share of the grid in percent",
    cellCount: "Number of cells",
    cellsUnit: (n: number) => s(n, "cell", "cells"),
    jokersTitle: "Jokers",
    jokersHelp: "Jokers are already-crossed squares. They fill the cells your sentences don't, so a grid can be made even when there aren't enough.",
    jokersOn: "Fill with jokers",
    jokersAuto: (n: number) => `Auto: as many as needed (${n} now)`,
    jokersRange: "Random per player (replaces sentences)",
    jokersRangeHelp: "The sentences must fill the grid. Each player then gets between min and max of their sentences replaced by jokers.",
    jokersSwapped: (j: { min: number; max: number }) =>
      (j.min === j.max ? `${j.min}` : `${j.min}–${j.max}`) + ` replaced by ${s(j.max, "a joker", "jokers")} per player`,
    gridSettings: "Grid settings",
    jokersMin: "Min jokers",
    jokersMax: "Max jokers",
    jokersOffHelp: "Off: strict mode, the categories must fill the grid exactly.",
    sentencesPlusJokers: (t: { min: number; max: number }, j: { min: number; max: number }) =>
      (t.min === t.max ? `${t.min} ${s(t.min, "sentence", "sentences")}` : `${t.min}–${t.max} sentences`) + " + " +
      (j.min === j.max ? `${j.min} ${s(j.min, "joker", "jokers")}` : `${j.min}–${j.max} jokers`),
    sentencesGiven: (n: number) => `${n} ${s(n, "cell", "cells")} given`,
    ready: "Ready to generate.",
    fixFirst: "Fix the issues above to see a preview.",
    fixThese: "Fix these first:",
    preview: "Preview a grid",
    previewHeading: "Preview (each player gets their own shuffle)",
    create: "Create share link",
    liveLink: "Live room link: everyone gets their own grid and sees each other's progress.",
    liveLinkLabel: "Live room link",
    offlineLink: "Offline link: works without the server, no live room.",
    offlineLinkLabel: "Offline link",
    shareLink: "Share this link. Anyone who opens it gets their own grid:",
    shareLinkLabel: "Share link",
    serverRefused: (msg: string) => `The server refused the bingo: ${msg}`,
    hostLink: "Host link (keep it private): manage this room (remove players, end it) from any device.",
    hostLinkLabel: "Host link",
    noServer: "Short links and live rooms need the bingo server. This page is running without it.",
  },
  print: {
    heading: "Print cards",
    cards: "Cards",
    count: "Number of cards",
    shuffle: "Shuffle again",
    print: "Print",
    help: "Every card is a different random grid, one per page. Use your browser's print dialog to print or save as PDF.",
    foot: (k: number, n: number, code: string) => `Card ${k} of ${n} · #${code}`,
  },
  room: {
    loading: "Loading bingo…",
    notFound: "This bingo doesn't exist (anymore). Check the link.",
    unreachable: "Can't reach the bingo server right now. Try again in a moment.",
    noLonger: "You're no longer in this room. Join again to play.",
    endedTitle: "This room has ended",
    endedText: "The host closed this bingo. Thanks for playing!",
    endRoom: "End room",
    endRoomTitle: "You created this room: end it for everyone",
    confirmEnd: "End this room for everyone? All cards are deleted and the link stops working.",
    yourName: "Your name",
    join: "Join",
    pickName: "Pick a name so the others can see your card",
    alreadyPlaying: (names: string) => `Already playing: ${names}`,
    first: "You're the first one here.",
    players: "Players",
    notStarted: "Not started",
    fullCard: "FULL CARD",
    bingo: (lines: number) => `BINGO${lines > 1 ? ` ×${lines}` : ""}`,
    remove: (name: string) => `Remove ${name} from the room`,
    removeLabel: (name: string) => `Remove ${name}`,
    confirmRemove: (name: string) => `Remove ${name} from the room? Their card is deleted.`,
    thatsYou: "That's you",
    seeCard: (name: string) => `See ${name}'s card`,
    online: "Online",
    offline: "Offline",
    you: " (you)",
    status: (online: number, total: number) => `${online} online · ${total} ${s(total, "player", "players")}`,
    bar: (online: number, lead: string) => `Players · ${online} online${lead ? ` · ${lead}` : ""}`,
    lead: (name: string, what: string) => `${name}: ${what}`,
    points: (n: number) => `${n.toLocaleString("en")} pts`,
    leader: "Most points",
    scoreDetail: (cells: number, lines: number, full: number) =>
      `Cells ${cells} · Lines ${lines}` + (full ? ` · Full card ${full}` : ""),
    notStartedYet: (name: string) => `${name} hasn't started yet.`,
    cardOf: (name: string) => `${name}'s card`,
    filledCard: (name: string) => `${name} filled the whole card!`,
    gotBingo: (name: string) => `${name} got BINGO!`,
    wasRemoved: (name: string) => `${name} was removed`,
    left: (name: string) => `${name} left`,
    removedByHost: "The host removed you from this room.",
    youLeft: "You left the room.",
    playingAs: (name: string) => `Playing as ${name}. `,
    leave: "Leave room",
    confirmLeave: "Leave this room? Your card is removed from the list. You can join again later (with any name).",
    reconnecting: " · reconnecting…",
    deviceLink: "Copy link for another device",
    deviceLinkTitle: "Opens your card on another phone or computer. Keep it private: anyone with it plays as you.",
    deviceCopied: "Link copied: open it on your other device",
    hostLink: "Copy host link",
    hostLinkTitle: "Lets you remove players and end the room from another device. Keep it private.",
    hostCopied: "Host link copied: keep it private",
    nowHost: "You can now manage this room from this device.",
    nowYou: (name: string) => `Welcome back, ${name}: your card is here.`,
  },
  /** Server messages (the API answers in English) shown to the user. */
  server: {} as Record<string, string>,
};

export type Messages = typeof en;

const fr: Messages = {
  common: {
    copy: "Copier",
    copied: `Copié${nbsp}!`,
    copyFailed: "Échec de la copie",
    play: "Jouer",
    back: "Retour",
    close: "Fermer",
    printCards: "Imprimer des cartes",
    language: "Langue",
  },
  grid: {
    joker: "JOKER",
    jokerSquare: `Joker${nbsp}: déjà cochée`,
    category: (n) => `Catégorie ${n}`,
  },
  game: {
    bingo: (lines) => `BINGO${nbsp}!${lines > 1 ? ` ×${lines}` : ""}`,
    fullCard: `CARTON PLEIN${nbsp}! `,
    tapsLeft: (text, n) => `${text}, encore ${n} appuis`,
    copyLink: "Copier le lien du bingo",
    clear: "Effacer",
    newGrid: "Mélanger",
    confirmClear: `Effacer toutes vos cases cochées${nbsp}?`,
    confirmNewGrid: `Tirer une nouvelle grille${nbsp}? Vos cases cochées seront effacées.`,
    brokenLink: "Ce lien de bingo est cassé ou incomplet. Vérifiez qu'il a été copié en entier.",
    cantOpen: "Impossible d'ouvrir ce bingo",
  },
  validate: {
    title: "Donnez un titre à votre bingo.",
    size: (min, max) => `La grille doit faire entre ${min} et ${max} cases de côté.`,
    addCategory: "Ajoutez au moins une catégorie.",
    turnOnCategory: "Activez au moins une catégorie.",
    negative: "Les pourcentages ne peuvent pas être négatifs.",
    total: (sum) => `Les pourcentages font ${sum}${nbsp}%, ils doivent faire 100${nbsp}%.`,
    short: (label, need, has) => `«${nbsp}${label}${nbsp}» a besoin de ${need} ${s(need, "phrase", "phrases")} mais n'en a que ${has}.`,
    randomPercent: `Compteurs aléatoires${nbsp}: le % de cases doit être entre 0 et 100.`,
    randomRange: (max) => `Compteurs aléatoires${nbsp}: min et max doivent être des nombres entiers de 1 à ${max}, et min ne peut pas dépasser max.`,
    jokerRange: (max) => `Jokers${nbsp}: min et max doivent être des nombres entiers de 0 à ${max}, et min ne peut pas dépasser max.`,
    needSentence: "Ajoutez au moins une phrase.",
    rangeNeedsFull: (sum, cells) =>
      `Les jokers aléatoires remplacent des phrases, il faut donc d'abord que les phrases remplissent la grille${nbsp}: les catégories donnent ${sum} ${s(sum, "case", "cases")} et la grille en a ${cells}. Ajoutez des phrases, ou choisissez «${nbsp}Auto${nbsp}» pour compléter avec des jokers.`,
    rangeHint: `Les jokers aléatoires remplacent des phrases, il faut donc d'abord une phrase par case. Choisissez «${nbsp}Auto${nbsp}» pour compléter avec des jokers.`,
    countsTotal: (sum, cells) =>
      `Les catégories donnent ${sum} ${s(sum, "case", "cases")} mais la grille en a ${cells}. Changez les nombres, ou activez les jokers pour compléter.`,
  },
  file: {
    notJson: "Ce fichier n'est pas un JSON valide.",
    notBingo: "Ce fichier n'est pas un bingo enregistré avec cette appli.",
    noItems: (n) => `La catégorie ${n} n'a pas de liste de phrases.`,
  },
  editor: {
    heading: "Créez votre bingo",
    save: "Enregistrer",
    saveTitle: "Télécharger ce bingo en fichier .json",
    import: "Importer",
    importTitle: "Charger un bingo depuis un fichier .json enregistré avec Enregistrer",
    untitled: "sans titre",
    confirmImport: (title) => `Remplacer votre brouillon actuel par «${nbsp}${title}${nbsp}»${nbsp}?`,
    loadExample: "Charger l'exemple",
    confirmExample: `Remplacer votre brouillon actuel par l'exemple${nbsp}?`,
    startBlank: "Partir de zéro",
    confirmBlank: `Tout effacer et repartir de zéro${nbsp}?`,
    title: "Titre",
    titlePlaceholder: "ex. Bingo du repas de famille",
    grid: "Grille",
    gridSize: "Taille de la grille",
    freeCentre: "Joker au centre",
    oddOnly: "Seules les tailles impaires ont une case centrale",
    colourStyle: "Couleur des catégories",
    underline: "Soulignée",
    filled: "Remplie",
    font: "Police",
    theme: "Thème",
    themeNone: "Aucun",
    themes: { winter: "Hiver", halloween: "Halloween", valentine: "Saint-Valentin", party: "Fête" },
    accent: "Couleur d'accent",
    accentReset: "Revenir au rose par défaut",
    accentResetLabel: "Réinitialiser la couleur d'accent",
    categories: "Catégories",
    categoryOn: `Catégorie activée${nbsp}: cliquez pour l'exclure`,
    categoryOff: `Catégorie désactivée${nbsp}: cliquez pour l'utiliser`,
    useCategory: "Utiliser cette catégorie",
    categoryName: "Nom de la catégorie",
    categoryColor: "Couleur de cette catégorie",
    percentage: "Pourcentage",
    removeCategory: "Supprimer la catégorie",
    sentencesPlaceholder: "Une phrase par ligne.\nTerminez une ligne par x3 pour exiger 3 appuis.",
    sentencesLabel: "Phrases, une par ligne",
    badge: (cells, sentences, counted) =>
      `${cells} ${s(cells, "case", "cases")} · ${sentences} ${s(sentences, "phrase", "phrases")}` +
      (counted ? ` · ${counted} avec compteur` : ""),
    badgeOff: (sentences) => `Désactivée · ${sentences} ${s(sentences, "phrase", "phrases")}`,
    addCategory: "+ Ajouter une catégorie",
    split: "Répartir les % (actives)",
    autoBalance: "Équilibrer",
    autoBalanceTitle: "Répartir les cases le plus équitablement possible sans demander à une catégorie plus de phrases qu'elle n'en a",
    notEnough: (n) => `Pas assez de phrases${nbsp}: les catégories actives doivent en avoir au moins ${n} au total.`,
    countersTitle: "Compteurs",
    countersHelp1: "Certaines cases peuvent demander plusieurs appuis avant d'être cochées. Pour une phrase précise, terminez la ligne par ",
    countersHelp2: `, ou donnez un compteur aléatoire à une partie des autres cases${nbsp}:`,
    randomCounters: "Compteurs aléatoires",
    percentBoxes: "% de cases",
    minTaps: "Appuis min",
    maxTaps: "Appuis max",
    cellsToFill: (n) => `${n} cases à remplir · `,
    assigned: (p) => `${p}${nbsp}% attribués`,
    shareBy: "Répartir en",
    byCells: "Cases",
    byPercent: "%",
    byCellsTitle: "Donner à chaque catégorie un nombre de cases",
    byPercentTitle: "Donner à chaque catégorie une part de la grille en pourcentage",
    cellCount: "Nombre de cases",
    cellsUnit: (n) => s(n, "case", "cases"),
    jokersTitle: "Jokers",
    jokersHelp: "Les jokers sont des cases déjà cochées. Ils remplissent les cases que vos phrases ne remplissent pas, pour pouvoir générer une grille même s'il en manque.",
    jokersOn: "Compléter avec des jokers",
    jokersAuto: (n) => `Auto${nbsp}: autant que nécessaire (${n} pour l'instant)`,
    jokersRange: "Aléatoire par joueur (remplace des phrases)",
    jokersRangeHelp: "Les phrases doivent remplir la grille. Chaque joueur voit ensuite entre min et max de ses phrases remplacées par des jokers.",
    jokersSwapped: (j) =>
      (j.min === j.max ? `${j.min}` : `${j.min} à ${j.max}`) + ` ${s(j.max, "remplacée", "remplacées")} par des jokers par joueur`,
    gridSettings: "Réglages de la grille",
    jokersMin: "Jokers min",
    jokersMax: "Jokers max",
    jokersOffHelp: `Désactivé${nbsp}: mode strict, les catégories doivent remplir exactement la grille.`,
    sentencesPlusJokers: (t, j) =>
      (t.min === t.max ? `${t.min} ${s(t.min, "phrase", "phrases")}` : `${t.min} à ${t.max} phrases`) + " + " +
      (j.min === j.max ? `${j.min} ${s(j.min, "joker", "jokers")}` : `${j.min} à ${j.max} jokers`),
    sentencesGiven: (n) => `${n} ${s(n, "case donnée", "cases données")}`,
    ready: "Prêt à générer.",
    fixFirst: "Corrigez les problèmes ci-dessus pour voir un aperçu.",
    fixThese: `Corrigez d'abord${nbsp}:`,
    preview: "Aperçu d'une grille",
    previewHeading: "Aperçu (chaque joueur a son propre tirage)",
    create: "Créer le lien de partage",
    liveLink: `Lien de salle en direct${nbsp}: chacun a sa grille et voit la progression des autres.`,
    liveLinkLabel: "Lien de salle en direct",
    offlineLink: `Lien hors ligne${nbsp}: fonctionne sans le serveur, sans salle en direct.`,
    offlineLinkLabel: "Lien hors ligne",
    shareLink: `Partagez ce lien. Chaque personne qui l'ouvre a sa propre grille${nbsp}:`,
    shareLinkLabel: "Lien de partage",
    serverRefused: (msg) => `Le serveur a refusé le bingo${nbsp}: ${msg}`,
    hostLink: `Lien d'hôte (gardez-le pour vous)${nbsp}: gérez cette salle (retirer des joueurs, la terminer) depuis n'importe quel appareil.`,
    hostLinkLabel: "Lien d'hôte",
    noServer: "Les liens courts et les salles en direct nécessitent le serveur du bingo. Cette page fonctionne sans.",
  },
  print: {
    heading: "Imprimer des cartes",
    cards: "Cartes",
    count: "Nombre de cartes",
    shuffle: "Nouveau tirage",
    print: "Imprimer",
    help: "Chaque carte est une grille aléatoire différente, une par page. Utilisez la fenêtre d'impression du navigateur pour imprimer ou enregistrer en PDF.",
    foot: (k, n, code) => `Carte ${k} sur ${n} · #${code}`,
  },
  room: {
    loading: "Chargement du bingo…",
    notFound: "Ce bingo n'existe pas (ou plus). Vérifiez le lien.",
    unreachable: "Impossible de joindre le serveur du bingo pour l'instant. Réessayez dans un moment.",
    noLonger: "Vous ne faites plus partie de cette salle. Rejoignez-la à nouveau pour jouer.",
    endedTitle: "Cette salle est terminée",
    endedText: `L'hôte a fermé ce bingo. Merci d'avoir joué${nbsp}!`,
    endRoom: "Terminer la salle",
    endRoomTitle: `Vous avez créé cette salle${nbsp}: terminez-la pour tout le monde`,
    confirmEnd: `Terminer cette salle pour tout le monde${nbsp}? Toutes les cartes sont supprimées et le lien ne marchera plus.`,
    yourName: "Votre nom",
    join: "Rejoindre",
    pickName: "Choisissez un nom pour que les autres voient votre carte",
    alreadyPlaying: (names) => `Déjà en jeu${nbsp}: ${names}`,
    first: "Vous êtes le premier ou la première ici.",
    players: "Joueurs",
    notStarted: "Pas commencé",
    fullCard: "CARTON PLEIN",
    bingo: (lines) => `BINGO${lines > 1 ? ` ×${lines}` : ""}`,
    remove: (name) => `Retirer ${name} de la salle`,
    removeLabel: (name) => `Retirer ${name}`,
    confirmRemove: (name) => `Retirer ${name} de la salle${nbsp}? Sa carte est supprimée.`,
    thatsYou: "C'est vous",
    seeCard: (name) => `Voir la carte de ${name}`,
    online: "En ligne",
    offline: "Hors ligne",
    you: " (vous)",
    status: (online, total) => `${online} en ligne · ${total} ${s(total, "joueur", "joueurs")}`,
    bar: (online, lead) => `Joueurs · ${online} en ligne${lead ? ` · ${lead}` : ""}`,
    lead: (name, what) => `${name}${nbsp}: ${what}`,
    points: (n) => `${n.toLocaleString("fr").replace(/\s/g, nbsp)}${nbsp}pts`,
    leader: "Le plus de points",
    scoreDetail: (cells, lines, full) =>
      `Cases ${cells} · Lignes ${lines}` + (full ? ` · Carton plein ${full}` : ""),
    notStartedYet: (name) => `${name} n'a pas encore commencé.`,
    cardOf: (name) => `Carte de ${name}`,
    filledCard: (name) => `${name} a rempli toute sa carte${nbsp}!`,
    gotBingo: (name) => `${name} a fait BINGO${nbsp}!`,
    wasRemoved: (name) => `${name} a été retiré·e`,
    left: (name) => `${name} est parti·e`,
    removedByHost: "L'hôte vous a retiré de cette salle.",
    youLeft: "Vous avez quitté la salle.",
    playingAs: (name) => `Vous jouez en tant que ${name}. `,
    leave: "Quitter la salle",
    confirmLeave: `Quitter cette salle${nbsp}? Votre carte est retirée de la liste. Vous pourrez revenir plus tard (avec n'importe quel nom).`,
    reconnecting: " · reconnexion…",
    deviceLink: "Copier le lien pour un autre appareil",
    deviceLinkTitle: "Ouvre votre carte sur un autre téléphone ou ordinateur. Gardez-le pour vous : quiconque l'a joue à votre place.",
    deviceCopied: `Lien copié${nbsp}: ouvrez-le sur votre autre appareil`,
    hostLink: "Copier le lien d'hôte",
    hostLinkTitle: "Permet de retirer des joueurs et de terminer la salle depuis un autre appareil. Gardez-le pour vous.",
    hostCopied: `Lien d'hôte copié${nbsp}: gardez-le pour vous`,
    nowHost: "Vous pouvez maintenant gérer cette salle depuis cet appareil.",
    nowYou: (name) => `Re-bonjour ${name}${nbsp}: votre carte est ici.`,
  },
  server: {
    "Pick a name": "Choisissez un nom",
    "This room is full": "Cette salle est pleine",
    "Only the host can end this room": "Seul l'hôte peut terminer cette salle",
    "Not allowed": "Action non autorisée",
    "No such bingo": "Ce bingo n'existe pas (ou plus)",
    "No such player": "Ce joueur n'est plus dans la salle",
    "Too many requests": "Trop de requêtes, réessayez dans un instant",
    "An invite is needed to create bingos": "Une invitation est nécessaire pour créer des bingos",
  },
};

const ALL: Record<Lang, Messages> = { en, fr };

// This file also runs on the server (validation messages), where there is no
// document / localStorage / navigator.language: reach them through globalThis.
const g = globalThis as {
  document?: { documentElement: { lang: string } };
  localStorage?: { getItem(k: string): string | null; setItem(k: string, v: string): void };
  navigator?: { language?: string };
};

function detect(): Lang {
  try {
    const saved = g.localStorage?.getItem(KEY);
    if (saved === "en" || saved === "fr") return saved;
  } catch {
    /* storage blocked (private mode) */
  }
  return g.navigator?.language?.toLowerCase().startsWith("fr") ? "fr" : "en";
}

let current: Lang = detect();
if (g.document) g.document.documentElement.lang = current;

export function lang(): Lang {
  return current;
}

/** Current messages. */
export function L(): Messages {
  return ALL[current];
}

/** Server error text in the current language (falls back to the original). */
export function serverMessage(msg: string): string {
  return L().server[msg] ?? msg;
}

export function setLang(l: Lang): void {
  current = l;
  try {
    g.localStorage?.setItem(KEY, l);
  } catch {
    /* ignore */
  }
  if (g.document) g.document.documentElement.lang = l;
}
