// Turns the list of pages into commands for qpdf, the program that writes the PDF.

// [0, 1, 2, 6] becomes "1-3,7". Numbers in PDFs count from 1.
export function ranges(indexes) {
  const out = [];
  for (let i = 0; i < indexes.length; i++) {
    const from = indexes[i];
    while (indexes[i + 1] === indexes[i] + 1) i++;
    out.push(from === indexes[i] ? `${from + 1}` : `${from + 1}-${indexes[i] + 1}`);
  }
  return out.join(',');
}

// What someone typed into "Pages to keep", such as "1-3, 8". Null: not understood.
export function parsePages(text, count) {
  const out = [];
  for (const part of text.replace(/\s*[-–—]\s*/g, '-').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!m || (!m[1] && !m[3])) return null;
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[2] ? (m[3] ? Number(m[3]) : count) : from;
    if (from < 1 || to < 1 || from > count || to > count) return null;
    for (let i = from; from <= to ? i <= to : i >= to; i += from <= to ? 1 : -1) out.push(i - 1);
  }
  return out.length ? [...new Set(out)] : null;
}

// sources: [{ password }], stored as /in/0.pdf and so on.
// pages: [{ source, index, turn }] in the new order.
// main: the source whose bookmarks, title and protection are kept, or -1.
function commands({ sources, pages, main }) {
  const path = (i) => `/in/${i}.pdf`;
  const secret = (i) => (sources[i].password ? [`--password=${sources[i].password}`] : []);
  const args = main < 0 ? ['--empty'] : [...secret(main), path(main)];
  args.push('--pages');
  for (let i = 0; i < pages.length; ) {
    const { source } = pages[i];
    const run = [];
    for (; i < pages.length && pages[i].source === source; i++) run.push(pages[i].index);
    args.push(...(source === main ? ['.'] : [path(source), ...secret(source)]), ranges(run));
  }
  args.push('--');
  for (const turn of [90, 180, 270]) {
    const turned = pages.flatMap((p, i) => (p.turn === turn ? [i] : []));
    if (turned.length) args.push(`--rotate=+${turn}:${ranges(turned)}`);
  }
  return args;
}

// Bookmarks to pages that are gone would stay behind, with their titles. This
// finds the ones to keep and gives the changes for the file, or null.
// read(...args): asks qpdf about the file and gives its answer.
function prune(read) {
  const { outlines } = read('--json-key=outlines');
  const alive = (o) => {
    const kids = o.kids.map(alive).filter(Boolean);
    const known = o.dest !== null && o.dest !== undefined;
    return kids.length || !known || o.destpageposfrom1 ? { ...o, kids } : null;
  };
  const count = (list) => list.reduce((n, o) => n + 1 + count(o.kids), 0);
  const kept = outlines.map(alive).filter(Boolean);
  if (count(kept) === count(outlines)) return null;

  const objects = {};
  const load = (refs) => {
    const list = refs.map((r) => `--json-object=${r === 'trailer' ? r : r.replace(' ', ',').replace(' R', '')}`);
    const [head, values] = read('--json-key=qpdf', ...list).qpdf;
    for (const [k, v] of Object.entries(values)) objects[k.replace('obj:', '')] = v.value;
    return head;
  };
  const head = load(['trailer']);
  const root = objects.trailer['/Root'];
  load([root]);
  const changes = {};
  const top = objects[root]['/Outlines'];
  if (!kept.length || typeof top !== 'string') {
    const { '/Outlines': gone, ...rest } = objects[root];
    if (rest['/PageMode'] === '/UseOutlines') delete rest['/PageMode'];
    changes[`obj:${root}`] = { value: rest };
  } else {
    const every = (list) => list.flatMap((o) => [o.object, ...every(o.kids)]);
    load([top, ...every(kept)]);
    // How many entries one sees when this list is open.
    const shown = (list) => list.reduce((n, o) => n + 1 + (o.open ? shown(o.kids) : 0), 0);
    const plain = (id) => Object.fromEntries(Object.entries(objects[id]).filter(([k]) => !['/First', '/Last', '/Count', '/Prev', '/Next', '/Parent'].includes(k)));
    const put = (id, kids, open, place) => {
      const below = kids.length && { '/First': kids[0].object, '/Last': kids.at(-1).object, '/Count': open ? shown(kids) : -shown(kids) };
      changes[`obj:${id}`] = { value: { ...plain(id), ...place, ...below } };
      kids.forEach((o, i) => put(o.object, o.kids, o.open, {
        '/Parent': id,
        ...(i > 0 && { '/Prev': kids[i - 1].object }),
        ...(kids[i + 1] && { '/Next': kids[i + 1].object }),
      }));
    };
    put(top, kept, true, {});
  }
  return { qpdf: [head, changes] };
}

export function write(qpdf, job) {
  // The commands go through a file, because there can be thousands of pages. It
  // ends with 3 when everything worked but something in a file was odd.
  const run = (...args) => {
    qpdf.FS.writeFile('/commands.txt', ['--no-warn', ...args].join('\n'));
    const code = qpdf.callMain(['@/commands.txt']);
    if (code !== 0 && code !== 3) throw new Error(`qpdf ended with ${code}`);
  };
  const { password } = job.sources[job.main] ?? {};
  const secret = password ? [`--password=${password}`] : [];
  run(...commands(job), '--object-streams=generate', '/out.pdf');
  try {
    const changes = prune((...args) => {
      run(...secret, '/out.pdf', '--json=2', ...args, '/answer.json');
      return JSON.parse(new TextDecoder().decode(qpdf.FS.readFile('/answer.json')));
    });
    if (changes) {
      qpdf.FS.writeFile('/changes.json', JSON.stringify(changes));
      run(...secret, '/out.pdf', '--update-from-json=/changes.json', '--object-streams=generate', '/new.pdf');
      return qpdf.FS.readFile('/new.pdf');
    }
  } catch (e) {
    console.warn('The bookmarks could not be tidied up.', e);
  }
  return qpdf.FS.readFile('/out.pdf');
}
