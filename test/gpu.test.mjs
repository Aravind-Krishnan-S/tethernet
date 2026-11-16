// GPU usage: Windows' GPU counters have no compute engine for CUDA work, so the NVIDIA driver's figures must fill in.
// No GPU is needed: nvidia-smi's answers are faked and the counters are made up.
import { computeGpu, resetGpu, parseSmiQuery, parsePmon, setSmiForTest } from '../server/gpu.js';

let fails = 0;
const ok = (cond, msg, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}${cond ? '' : ' ' + extra}`); if (!cond) fails++; };

// --- nvidia-smi output, exactly as this laptop prints it (a CUDA training run on an RTX 4050) ---
const q = parseSmiQuery('99, 66, 77.15, 2640, 3105, P0, [N/A]\n');
ok(q.length === 1 && q[0].util === 99 && q[0].temp === 66 && q[0].power === 77.15 && q[0].clock === 2640 && q[0].pstate === 'P0' && q[0].fan === null, 'the query line is parsed, [N/A] becomes null', JSON.stringify(q));
ok(parseSmiQuery('0, 40, 5.1, 210, 3105, P8, 0\n1, 70, 90, 2000, 3105, P0, 55').length === 2, 'one entry per GPU');
const pm = parsePmon(`# gpu         pid   type     sm    mem    enc    dec    jpg    ofa    command
# Idx           #    C/G      %      %      %      %      %      %    name
    0       9388   C+G      -      -      -      -      -      -    ChatGPT.exe
    0      36768     C     97     72      -      -      -      -    python.exe
    1       4000     G      0      0      -      -      -      -    idle.exe`);
ok(pm.size === 1 && pm.get(36768)?.sm === 97 && pm.get(36768).gpu === 0, 'pmon: only programs actually using the GPU, with their share', JSON.stringify([...pm]));
ok(parsePmon('').size === 0 && parsePmon('# gpu pid\n').size === 0, 'pmon: nothing in, nothing out');

// --- the adapters and counters as the sampler delivers them ---
const NVIDIA_LUID = '0x00000000_0x0000a1b2', INTEL_LUID = '0x00000000_0x0000c3d4';
const adapters = [
  { name: 'Intel(R) UHD Graphics', luid: INTEL_LUID, vendor: 32902, dedicated: 0, shared: 8e9 },
  { name: 'NVIDIA GeForce RTX 4050 Laptop GPU', luid: NVIDIA_LUID, vendor: 4318, dedicated: 6e9, shared: 8e9 },
];
const eng = (pid, luid, type) => `pid_${pid}_luid_${luid}_phys_0_eng_0_engtype_${type}`;
const frame = (t, ticks3dNvidia) => ({
  t,
  eng: [[eng(1, NVIDIA_LUID, '3D'), ticks3dNvidia], [eng(2, INTEL_LUID, '3D'), t * 0.05]], // Intel 5 %
  mem: [[`luid_${NVIDIA_LUID}_phys_0`, 4.9e9, 0], [`luid_${INTEL_LUID}_phys_0`, 0, 7e8]],     // 4.9 GB of VRAM in use by the training
  pmem: [],
});
const util = (r, name) => r.gpus.find((g) => g.name.includes(name));

// CUDA training: Windows sees ~1 % on 3D, the driver says 99 %.
resetGpu();
setSmiForTest([{ util: 99, temp: 66, power: 77.15, clock: 2640, clockMax: 3105, pstate: 'P0', fan: null }], new Map([[36768, { gpu: 0, sm: 97 }]]));
computeGpu(frame(0, 0), adapters);
let r = computeGpu(frame(1e7, 1e5), adapters); // one second later: 1 % of the 3D engine
let nv = util(r, 'NVIDIA'), intel = util(r, 'Intel');
ok(nv.util === 99, 'CUDA load shows: the GPU reads 99 % although Windows sees 1 %', String(nv.util));
ok(nv.engines.Compute === 99 && nv.engines['3D'] > 0 && nv.engines['3D'] < 5, 'it is labelled Compute next to the 3D figure', JSON.stringify(nv.engines));
ok(nv.sensors.state === 'active' && nv.sensors.util === 99 && nv.sensors.temp === 66, 'sensors carry the driver figures');
ok(r.procs.get(36768)?.gpu === 97 && r.procs.get(36768).engine === 'Compute' && r.procs.get(36768).gpuIdx === nv.index, 'the training program is credited with its share');
ok(intel.util > 4 && intel.util < 6 && !('Compute' in intel.engines), 'the Intel GPU is left alone');

// A game: Windows sees 80 % on 3D, the driver 70 %: Windows' figure stays and nothing is called Compute.
resetGpu();
setSmiForTest([{ util: 70, temp: 70, power: 60, clock: 2000, clockMax: 3105, pstate: 'P0', fan: null }]);
computeGpu(frame(0, 0), adapters);
r = computeGpu(frame(1e7, 8e6), adapters);
nv = util(r, 'NVIDIA');
ok(Math.round(nv.util) === 80 && !('Compute' in nv.engines), 'when Windows sees more, its figure stays and no Compute is invented', JSON.stringify([nv.util, nv.engines]));

// Nothing from the driver (sleeping GPU, no nvidia-smi): Windows' figure is all there is.
resetGpu();
setSmiForTest([], new Map());
computeGpu(frame(0, 0), adapters);
r = computeGpu(frame(1e7, 1e5), adapters);
ok(util(r, 'NVIDIA').util < 5, 'without driver data the Windows figure stands');

console.log(fails ? `\n${fails} GPU check(s) failed` : '\nAll GPU checks passed');
process.exit(fails ? 1 : 0);
