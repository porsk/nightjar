import { compareVersions } from './version.ts'

export type NoteIcon =
  | 'smile'
  | 'sun'
  | 'dl'
  | 'key'
  | 'users'
  | 'user'
  | 'book'
  | 'star'
  | 'filter'
  | 'move'
  | 'photo'
  | 'hl'
  | 'upload'
  | 'chart'
  | 'cal'
  | 'hist'
  | 'bulb'
  | 'pen'
  | 'spark'

/** Text is plain with at most one `**bold lead**`. It never changes after it ships. */
export interface ReleaseNoteItem {
  id: string
  icon: NoteIcon
  admins?: true
  hu: string
  en: string
}

export interface ReleaseNote {
  version: string
  /** YYYY-MM-DD */
  date: string
  items: ReleaseNoteItem[]
}

/** Entries with lastSeen < version <= appVersion, newest first; admin lines only for admins; empty entries dropped. */
export function unseenNotes(
  notes: ReleaseNote[],
  lastSeen: string,
  appVersion: string,
  isAdmin: boolean,
): ReleaseNote[] {
  return notes
    .filter(
      (note) =>
        compareVersions(note.version, lastSeen) > 0 &&
        compareVersions(note.version, appVersion) <= 0,
    )
    .sort((a, b) => compareVersions(b.version, a.version))
    .map((note) => ({ ...note, items: note.items.filter((item) => isAdmin || !item.admins) }))
    .filter((note) => note.items.length > 0)
}

/** True when appVersion is x.y.0 and has no entry. */
export function missingNotes(notes: ReleaseNote[], appVersion: string): boolean {
  return appVersion.endsWith('.0') && !notes.some((note) => note.version === appVersion)
}

export const releaseNotes: ReleaseNote[] = [
  {
    version: '0.10.0',
    date: '2026-12-10',
    items: [
      {
        id: 'search-highlight',
        icon: 'hl',
        hu: '**Kiemelt találatok.** A keresésből megnyitott bejegyzés a találathoz görget, és kiemeli a keresett szavakat.',
        en: '**Highlighted matches.** An entry opened from search scrolls to the match and highlights the words you searched for.',
      },
      {
        id: 'recorder-one-screen',
        icon: 'sun',
        hu: '**Felvevő egy képernyőn:** a gombok mindig látszanak, nem kell görgetni.',
        en: '**One-screen recorder:** the controls are always in view, no scrolling.',
      },
      {
        id: 'whats-new-notice',
        icon: 'spark',
        hu: '**Rövidebb értesítő** frissítés után, egy Újdonságok gombbal, ami a Névjegyre visz.',
        en: "**A shorter notice** after an update, with a What's new button that opens About.",
      },
    ],
  },
  {
    version: '0.9.0',
    date: '2026-12-09',
    items: [
      {
        id: 'demo-mode',
        icon: 'users',
        admins: true,
        hu: '**Demó mód.** Egy nyilvános próbapéldányon bárki kipróbálhatja a Nightjart regisztráció nélkül, 24 órás vendégfiókkal.',
        en: '**Demo mode.** A public try-out instance where anyone can try Nightjar without signing up, with a 24-hour guest account.',
      },
      {
        id: 'demo-tab',
        icon: 'chart',
        admins: true,
        hu: '**Demó fül** a Beállításokban: a mai és az összes vendég, az átírt percek és a vendéglista, csak számokkal.',
        en: '**Demo tab** in Settings: guests today and in total, transcribed minutes and the guest list, numbers only.',
      },
      {
        id: 'demo-caps',
        icon: 'key',
        admins: true,
        hu: '**Napi keretek** az új vendégekre és az átírt percekre, környezeti változókkal állítható.',
        en: '**Daily limits** for new guests and transcribed minutes, set with environment variables.',
      },
    ],
  },
  {
    version: '0.8.0',
    date: '2026-12-07',
    items: [
      {
        id: 'calendar',
        icon: 'cal',
        hu: '**Naptár** az Idővonalon: a napok hangulata egy pillantásra, alatta a hónap számai.',
        en: "**Calendar** on Timeline: each day's mood at a glance, with the month's numbers below.",
      },
      {
        id: 'look-backs',
        icon: 'hist',
        hu: '**Ezen a napon:** a Ma oldal megmutatja, mit írtál egy hónapja vagy egy éve. Az Általános fülön kikapcsolható.',
        en: '**On this day:** Today shows what you wrote a month or a year ago. Turn it off on the General tab.',
      },
      {
        id: 'daily-question',
        icon: 'bulb',
        hu: '**Napi kérdés:** a Ma oldal egy kérdéssel köszönt, és válaszolhatsz hanggal vagy írásban.',
        en: '**Daily question:** Today greets you with a question you can answer by voice or in writing.',
      },
      {
        id: 'own-questions',
        icon: 'pen',
        hu: '**Saját kérdések** a Beállítások új Kérdések fülén.',
        en: '**Your own questions** on the new Questions tab in Settings.',
      },
      {
        id: 'about',
        icon: 'spark',
        hu: '**Névjegy:** a Beállításokban megnézheted a verziót és ezeket az újdonságokat.',
        en: '**About:** see the version and these notes in Settings.',
      },
    ],
  },
  {
    version: '0.7.0',
    date: '2026-12-04',
    items: [
      {
        id: 'photos',
        icon: 'photo',
        hu: '**Fotók** a bejegyzésekben, telefonról vagy gépről, és egy szűrő a fotós bejegyzésekhez.',
        en: '**Photos** in your entries, from your phone or computer, and a filter for entries with photos.',
      },
      {
        id: 'word-highlight',
        icon: 'hl',
        hu: '**Szókiemelés:** visszahallgatáskor látod, melyik szónál tart a felvétel; egy szóra koppintva onnan szól.',
        en: '**Word highlight:** see which word is playing as you listen back; tap a word to play from there.',
      },
      {
        id: 'long-uploads',
        icon: 'upload',
        hu: '**Hosszú hangfájlok:** egy másfél órás felvétel is feltölthető, és a megszakadt feltöltés folytatható.',
        en: '**Long audio files:** even a 1.5 hour recording uploads, and a dropped upload can carry on.',
      },
      {
        id: 'stats',
        icon: 'chart',
        hu: '**Statisztika:** a Beállításokban látod a számaidat, és hogy melyik könyvet érted utol.',
        en: "**Stats:** see your numbers in Settings, and which book you've caught up with.",
      },
      {
        id: 'user-stats',
        icon: 'users',
        admins: true,
        hu: '**Felhasználók:** látod, ki mikor lépett be utoljára, és az összesített számaikat. A bejegyzéseiket nem.',
        en: '**Users:** see when each person last signed in and their totals. Never their entries.',
      },
    ],
  },
  {
    version: '0.6.0',
    date: '2026-11-29',
    items: [
      {
        id: 'journals',
        icon: 'book',
        hu: '**Több napló:** külön az álmoknak, a munkának, bárminek. Közöttük a Ma oldal tetején váltasz.',
        en: '**More journals:** one for dreams, one for work, anything. Switch at the top of Today.',
      },
      {
        id: 'move',
        icon: 'move',
        hu: '**Áthelyezés:** egy bejegyzést átrakhatsz egy másik naplóba.',
        en: '**Move** an entry to another journal.',
      },
      {
        id: 'favourites',
        icon: 'star',
        hu: '**Kedvencek:** csillagozd meg, amit gyorsan meg akarsz találni.',
        en: '**Favourites:** star what you want to find again fast.',
      },
      {
        id: 'filters',
        icon: 'filter',
        hu: '**Szűrők** az Idővonalon és a Keresésben: napló, időszak, hangulat, kedvencek.',
        en: '**Filters** on Timeline and Search: journal, dates, mood, favourites.',
      },
      {
        id: 'new-user-language',
        icon: 'user',
        admins: true,
        hu: '**Új felhasználónál** a nyelvét is megadhatod.',
        en: '**New users** get the language you pick for them.',
      },
    ],
  },
  {
    version: '0.5.0',
    date: '2026-11-28',
    items: [
      {
        id: 'mood',
        icon: 'smile',
        hu: '**Hangulat:** egy arccal jelölheted, milyen napod volt.',
        en: '**Mood:** pick a face for how your day was.',
      },
      {
        id: 'appearance',
        icon: 'sun',
        hu: '**Világos vagy sötét** megjelenés az Általános fülön.',
        en: '**Light or dark** look, on the General tab.',
      },
      {
        id: 'download',
        icon: 'dl',
        hu: '**Letöltés:** egy felvételt a menüjéből elmenthetsz.',
        en: '**Download** a recording from its menu.',
      },
      {
        id: 'password',
        icon: 'key',
        hu: '**Jelszócsere** a Fiók fülön.',
        en: '**Change your password** on the Account tab.',
      },
      {
        id: 'users',
        icon: 'users',
        admins: true,
        hu: '**Több felhasználó:** fiókot nyithatsz a családnak. Egymás bejegyzéseit senki sem látja.',
        en: "**More users:** make accounts for your family. Nobody sees anyone else's entries.",
      },
    ],
  },
]
