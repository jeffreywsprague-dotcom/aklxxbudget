// One-off cleanup tool.  Visit /api/fix?key=YOUR_KEY after deploying.
// Edit the REMOVALS list, redeploy, then visit the link once.
//
//   { owner, name }                      -> removes that player (exact name match) from that owner only
//   { owner, name, match: 'contains' }   -> removes any entry on that owner containing the text
//   { owner, name, match: 'dedupe' }     -> keeps the best copy, removes the extras

const { getLeagueStore } = require('./lib/blobStore');

const REMOVALS = [
  { owner: 'Marc', name: 'Dohnte Meyers' },
  { owner: 'Marc', name: 'Xavier Worthy' },
];

const HEADERS = { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' };

function normalize(s) {
  return String(s || '')
    .replace(/\([^)]*\)/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

exports.handler = async (event) => {
  try {
    const key = (event.queryStringParameters || {}).key;
    if (!process.env.BOOKMARKLET_KEY || key !== process.env.BOOKMARKLET_KEY) {
      return { statusCode: 401, headers: HEADERS, body: JSON.stringify({ error: 'bad key' }) };
    }

    const store = getLeagueStore();
    const data = await store.get('current', { type: 'json' });
    if (!data || !data.rosters) {
      return { statusCode: 500, headers: HEADERS, body: JSON.stringify({ error: 'no league data found' }) };
    }

    const results = [];
    for (const r of REMOVALS) {
      const roster = data.rosters[r.owner];
      if (!roster) {
        results.push({ owner: r.owner, name: r.name, status: 'owner not found' });
        continue;
      }
      const target = normalize(r.name);
      const removedNames = [];

      if (r.match === 'dedupe') {
        const copies = roster.filter((p) => normalize(p.name) === target);
        if (copies.length <= 1) {
          results.push({ owner: r.owner, name: r.name, status: 'no duplicates', removedNames });
          continue;
        }
        const score = (p) => (p.yid ? 2 : 0) + (/\(.+-.+\)/.test(p.name) ? 1 : 0);
        copies.sort((a, b) => score(b) - score(a));
        const keep = copies[0];
        data.rosters[r.owner] = roster.filter((p) => normalize(p.name) !== target || p === keep);
        copies.slice(1).forEach((p) => removedNames.push(p.name));
      } else {
        const matches = (p) =>
          r.match === 'contains'
            ? normalize(p.name).includes(target)
            : normalize(p.name) === target;
        data.rosters[r.owner] = roster.filter((p) => {
          if (matches(p)) { removedNames.push(p.name + ' ($' + p.cost + ')'); return false; }
          return true;
        });
      }
      results.push({
        owner: r.owner,
        name: r.name,
        status: removedNames.length ? 'removed' : 'not found (already gone)',
        removedNames,
      });
    }

    await store.setJSON('current', data);

    const totals = {};
    for (const o of Object.keys(data.rosters)) {
      totals[o] = {
        count: data.rosters[o].length,
        spent: data.rosters[o].reduce((s, p) => s + (Number(p.cost) || 0), 0),
      };
    }
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true, results, totals }, null, 2) };
  } catch (e) {
    return { statusCode: 500, headers: HEADERS, body: JSON.stringify({ crashed: true, message: e.message, stack: e.stack }) };
  }
};
