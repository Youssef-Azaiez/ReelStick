import { MusicStyle } from '../types/video';

export type MusicCategory = 'all' | 'adventure' | 'quirky_tension' | 'pirate_march' | 'dramatic_pulse';

export interface FreeMusicTrack {
  id: string;
  title: string;
  artist: string;
  category: Exclude<MusicCategory, 'all'>;
  categoryLabel: string;
  mood: string;
  license: string;
  sourceFile: string;
}

export const FREE_MUSIC_TRACKS: FreeMusicTrack[] = [
  {
    id: 'wagon_wheel',
    title: 'Wagon Wheel',
    artist: 'Kevin MacLeod',
    category: 'adventure',
    categoryLabel: 'Aventure',
    mood: 'Western, canyon, épopée ferroviaire',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Wagon%20Wheel.mp3',
  },
  {
    id: 'the_builder',
    title: 'The Builder',
    artist: 'Kevin MacLeod',
    category: 'adventure',
    categoryLabel: 'Aventure',
    mood: 'Dynamique, ingénierie, récit enlevé',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'The%20Builder.mp3',
  },
  {
    id: 'run_amok',
    title: 'Run Amok',
    artist: 'Kevin MacLeod',
    category: 'adventure',
    categoryLabel: 'Aventure',
    mood: 'Rythme effréné, course-poursuite',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Run%20Amok.mp3',
  },
  {
    id: 'sneaky_snitch',
    title: 'Sneaky Snitch',
    artist: 'Kevin MacLeod',
    category: 'quirky_tension',
    categoryLabel: 'Malin / Comique',
    mood: 'Classique viral TikTok, rusé, humoristique',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Sneaky%20Snitch.mp3',
  },
  {
    id: 'investigations',
    title: 'Investigations',
    artist: 'Kevin MacLeod',
    category: 'quirky_tension',
    categoryLabel: 'Malin / Comique',
    mood: 'Enquête scientifique, intrigue légère',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Investigations.mp3',
  },
  {
    id: 'scheming_weasel',
    title: 'Scheming Weasel (Faster)',
    artist: 'Kevin MacLeod',
    category: 'quirky_tension',
    categoryLabel: 'Malin / Comique',
    mood: 'Complot espiègle, rebondissement rapide',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Scheming%20Weasel%20faster.mp3',
  },
  {
    id: 'hidden_agenda',
    title: 'Hidden Agenda',
    artist: 'Kevin MacLeod',
    category: 'quirky_tension',
    categoryLabel: 'Malin / Comique',
    mood: 'Pizzicato suspect, secret caché',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Hidden%20Agenda.mp3',
  },
  {
    id: 'monkeys_spinning',
    title: 'Monkeys Spinning Monkeys',
    artist: 'Kevin MacLeod',
    category: 'quirky_tension',
    categoryLabel: 'Malin / Comique',
    mood: 'Absurde, gag visuel, léger',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Monkeys%20Spinning%20Monkeys.mp3',
  },
  {
    id: 'minstrel_guild',
    title: 'Minstrel Guild',
    artist: 'Kevin MacLeod',
    category: 'pirate_march',
    categoryLabel: 'Pirate / Histoire',
    mood: 'Taverne, pirates, récits du XVIIIe siècle',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Minstrel%20Guild.mp3',
  },
  {
    id: 'clash_defiant',
    title: 'Clash Defiant',
    artist: 'Kevin MacLeod',
    category: 'pirate_march',
    categoryLabel: 'Pirate / Histoire',
    mood: 'Bataille navale, affrontement épique',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Clash%20Defiant.mp3',
  },
  {
    id: 'volatile_reaction',
    title: 'Volatile Reaction',
    artist: 'Kevin MacLeod',
    category: 'dramatic_pulse',
    categoryLabel: 'Dramatique',
    mood: 'Tension forte, cliffhanger, urgence',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Volatile%20Reaction.mp3',
  },
  {
    id: 'darkest_child',
    title: 'Darkest Child',
    artist: 'Kevin MacLeod',
    category: 'dramatic_pulse',
    categoryLabel: 'Dramatique',
    mood: 'Mystère sombre, suspense psychologique',
    license: 'CC BY 4.0 · Gratuit',
    sourceFile: 'Darkest%20Child.mp3',
  },
];

export const DEFAULT_TRACK_BY_STYLE: Record<MusicStyle, string> = {
  adventure: 'wagon_wheel',
  quirky_tension: 'investigations',
  pirate_march: 'minstrel_guild',
  dramatic_pulse: 'volatile_reaction',
  none: 'none',
};

export function getTrackById(id?: string | null): FreeMusicTrack | undefined {
  if (!id || id === 'none') return undefined;
  return FREE_MUSIC_TRACKS.find((t) => t.id === id);
}

export function resolveTrackIdForProject(musicTrackId: string | undefined, musicStyle: MusicStyle): string {
  if (musicTrackId === 'none' || musicStyle === 'none') return 'none';
  if (musicTrackId && (musicTrackId === 'custom' || getTrackById(musicTrackId))) {
    return musicTrackId;
  }
  return DEFAULT_TRACK_BY_STYLE[musicStyle] || 'sneaky_snitch';
}
