// Cover look-up for players with no cover of their own: parsing and choosing only (no network).
import { splitTrack, pick, coverId, currentCover, resetForTest } from '../server/desk/artlookup.js';
let fails = 0;
const ok = (c, m, x = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${m}${c ? '' : ' ' + x}`); if (!c) fails++; };

const t = splitTrack({ title: 'Arz  Kiya Hai  Coke Studio Bharat', artist: 'Anuv Jain — Arz Kiya Hai - Coke Studio Bharat - Single', album: '' });
ok(t.title === 'Arz Kiya Hai Coke Studio Bharat' && t.artists === 'Anuv Jain' && t.album.startsWith('Arz Kiya Hai'), 'Apple Music’s "Artist — Album" is split', JSON.stringify(t));

const img = (n) => `https://is1-ssl.mzstatic.com/image/thumb/${n}/100x100bb.jpg`;
const results = [
  { trackName: 'Other Song', artistName: 'Someone Else', artworkUrl100: img('a') },
  { trackName: 'Arz Kiya Hai (Coke Studio Bharat)', artistName: 'Anuv Jain', artworkUrl100: img('b') },
  { trackName: 'Arz Kiya Hai', artistName: 'Anuv Jain', artworkUrl100: 'http://evil.example/x.jpg' },
];
ok(pick(results, t)?.artworkUrl100 === img('b'), 'the matching song wins; a cover from any other host is never used');
ok(pick([{ trackName: 'Nope', artistName: 'Nobody', artworkUrl100: img('c') }], t) === null, 'no match means no cover rather than a wrong one');

process.env.TETHER_NO_ART_LOOKUP = '1';
resetForTest();
ok(coverId({ playing: true, title: 'x', artist: 'y' }) === 0 && currentCover() === null, 'TETHER_NO_ART_LOOKUP=1 switches it off (nothing leaves the PC)');
ok(coverId({ playing: false, title: 'x' }) === 0, 'nothing is looked up while paused');
console.log(fails ? `\n${fails} check(s) failed` : '\nAll cover look-up checks passed');
process.exit(fails ? 1 : 0);
