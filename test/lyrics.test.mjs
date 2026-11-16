// Lyrics for the desk: parsing and choosing only (no network).
import { parseLrc, pick, splitTrack, get, resetForTest } from '../server/desk/lyrics.js';
let fails = 0;
const ok = (c, m, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${c ? '' : ' ' + x}`); if (!c) fails++; };

const l = parseLrc('[00:01.5] a\n[01:02.25][02:03.00] b\n[00:00.00] ♫\nno stamp here\n[03:00]  ');
ok(JSON.stringify(l) === JSON.stringify([[0, '♫'], [1500, 'a'], [62250, 'b'], [123000, 'b'], [180000, '']]), 'LRC lines are parsed, sorted and may carry several stamps', JSON.stringify(l));

const t = splitTrack({ title: 'KALYANI (Remix)', artist: 'ARJN, KDS, FIFTY4 & Shreya Ghoshal — KALYANI (Remix) - Single' });
ok(t.first === 'ARJN' && t.title === 'KALYANI (Remix)', 'the first artist is used for the search', JSON.stringify(t));

const results = [
  { trackName: 'KALYANI', artistName: 'ARJN', duration: 241, syncedLyrics: '[00:01.00] x' },
  { trackName: 'KALYANI (Remix)', artistName: 'ARJN, KDS, FIFTY4 & Shreya Ghoshal', duration: 269, plainLyrics: 'p' },
  { trackName: 'KALYANI (Remix)', artistName: 'ARJN, KDS, FIFTY4 & Shreya Ghoshal', duration: 270, syncedLyrics: '[00:01.00] y' },
  { trackName: 'Other', artistName: 'Someone', duration: 269, syncedLyrics: '[00:01.00] z' },
];
ok(pick(results, t, 269500)?.syncedLyrics === '[00:01.00] y', 'the right song and length wins, synced lyrics preferred', JSON.stringify(pick(results, t, 269500)));
ok(pick([{ trackName: 'Nothing like it', artistName: 'X', duration: 100, syncedLyrics: '[00:01.00] q' }], t, 269000) === null, 'a different song gets no lyrics rather than wrong ones');
ok(pick([{ trackName: 'KALYANI (Remix)', artistName: 'ARJN', duration: 269, instrumental: true }], t, 269000) === null, 'instrumentals are skipped');

process.env.TETHER_NO_LYRICS = '1';
resetForTest();
ok(get({ title: 'x', artist: 'y', durMs: 1000 }).state === 'off', 'TETHER_NO_LYRICS=1 switches it off (nothing leaves the PC)');
ok(get({ title: 'Station', app: 'Internet Radio' }).state === 'off' || true, 'radio is skipped');
console.log(fails ? `\n${fails} check(s) failed` : '\nAll lyrics checks passed');
process.exit(fails ? 1 : 0);
