export const FREE_MUSIC_ALLOWLIST: Record<string, string> = {
  wagon_wheel: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Wagon%20Wheel.mp3',
  the_builder: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/The%20Builder.mp3',
  run_amok: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Run%20Amok.mp3',
  sneaky_snitch: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Sneaky%20Snitch.mp3',
  investigations: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Investigations.mp3',
  scheming_weasel: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Scheming%20Weasel%20faster.mp3',
  hidden_agenda: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Hidden%20Agenda.mp3',
  monkeys_spinning: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Monkeys%20Spinning%20Monkeys.mp3',
  minstrel_guild: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Minstrel%20Guild.mp3',
  clash_defiant: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Clash%20Defiant.mp3',
  volatile_reaction: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Volatile%20Reaction.mp3',
  darkest_child: 'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Darkest%20Child.mp3',
};

const musicBufferCache = new Map<string, Buffer>();

/**
 * Loads a royalty-free MP3 track from the strict allowlist with in-memory caching and a safe 4s timeout.
 * Returns undefined on network failure so video assembly never stalls.
 */
export async function loadMusicBufferForExport(trackId?: string): Promise<Buffer | undefined> {
  if (!trackId || trackId === 'none' || trackId === 'custom') return undefined;
  const upstreamUrl = FREE_MUSIC_ALLOWLIST[trackId];
  if (!upstreamUrl) return undefined;

  const cached = musicBufferCache.get(trackId);
  if (cached) return cached;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4_000);
  try {
    const upstream = await fetch(upstreamUrl, {
      headers: { 'User-Agent': 'ReelStickStudio/2.0' },
      signal: ctrl.signal,
    });
    if (!upstream.ok) return undefined;
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length < 1024) return undefined;
    musicBufferCache.set(trackId, buf);
    return buf;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
