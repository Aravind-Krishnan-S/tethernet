// The map of the app: seven places on the rail (plus Settings), each with the views that live inside it as tabs.
// Every old /#/route still opens: a route names a view (and, for Work, an optional sub-page), and the view knows its place.

export const PLACES = [
  { id: 'overview', title: 'Overview', icon: 'radar', key: 'o', blurb: 'Every device at a glance',
    tabs: [{ view: 'overview', label: 'Overview' }] },
  { id: 'machines', title: 'Machines', icon: 'laptop', key: 'm', blurb: 'Live use, devices, apps, processes and the terminal',
    tabs: [
      { view: 'live', label: 'Live', blurb: 'CPU, GPU, memory, network, disk and fans' },
      { view: 'processes', label: 'Processes', blurb: 'Every process on this computer' },
      { view: 'devices', label: 'Devices', blurb: 'Everything on your tailnet, and where it is' },
      { view: 'apps', label: 'Apps', blurb: 'Open anything from the Start menu' },
      { view: 'terminal', label: 'Terminal', blurb: 'A shell on this computer' },
    ] },
  { id: 'work', title: 'Work', icon: 'workflow', key: 'w', blurb: 'Jobs, split tasks, training runs and device health',
    tabs: [
      { view: 'hub', sub: '', label: 'Jobs', blurb: 'Run a command on any device' },
      { view: 'hub', sub: 'split', label: 'Split tasks', blurb: 'Share one big task across devices' },
      { view: 'hub', sub: 'training', label: 'Training', blurb: 'Train a model across devices' },
      { view: 'hub', sub: 'health', label: 'Health', blurb: 'Battery, heat and when each device may work' },
    ] },
  { id: 'files', title: 'Files', icon: 'folder', key: 'f', blurb: 'Send, fetch and back up files',
    tabs: [{ view: 'files', label: 'Files' }] },
  { id: 'ai', title: 'AI', icon: 'bot', key: 'a', blurb: 'Chat, sharing, big models and engines',
    tabs: [{ view: 'ai', label: 'AI' }] },
  { id: 'remote', title: 'Remote', icon: 'monitor', key: 'r', blurb: 'See and control this computer',
    tabs: [{ view: 'remote', label: 'Remote desktop' }] },
  { id: 'activity', title: 'Activity', icon: 'activity', key: 'y', blurb: 'History, security log, sessions and friends',
    tabs: [
      { view: 'history', label: 'History', blurb: 'Past CPU, memory, GPU and network use' },
      { view: 'security', label: 'Security', blurb: 'Signed-in devices, activity log and privacy' },
      { view: 'friends', label: 'Friends', blurb: 'Friends’ hubs and their requests' },
    ] },
];

export const SETTINGS = { id: 'settings', title: 'Settings', icon: 'settings', key: 's', blurb: 'Theme, this computer, phone and setup help',
  tabs: [
    { view: 'settings', label: 'Preferences' },
    { view: 'setup', label: 'Setup guide', blurb: 'HTTPS for phone location, and blocked AI engines' },
  ] };

export const ALL_PLACES = [...PLACES, SETTINGS];

// Routes from older versions (or from the sidebar of other builds) that now mean a place.
export const ALIASES = { machines: 'live', work: 'hub', activity: 'history' };
export const HUB_SUBS = ['split', 'training', 'health'];

export const tabHash = (t) => `#/${t.view}${t.sub ? `/${t.sub}` : ''}`;

export function parseHash(hash = location.hash) {
  const m = /^#\/(\w+)(?:\/([\w-]+))?/.exec(hash) || [];
  return { name: m[1] || '', sub: m[2] || '' };
}

export function placeOf(view, sub = '') {
  for (const p of ALL_PLACES) if (p.tabs.some((t) => t.view === view && (t.sub ?? '') === (view === 'hub' ? sub : ''))) return p;
  return null;
}

export const tabOf = (place, view, sub = '') => place?.tabs.find((t) => t.view === view && (t.sub ?? '') === (view === 'hub' ? sub : ''));
