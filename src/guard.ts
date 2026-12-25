import embindUrl from './image/embind.ts?worker&url';

// The heavy work is done by workers, away from the page. The page forbids every
// connection to other websites (see index.html), but a worker that is loaded
// from its own address does not get that rule. A worker started from a line of
// text made by the page does: the browser hands the rule on. So all workers
// start that way, and nothing can be sent anywhere from there either.
const line = (url: string) => URL.createObjectURL(new Blob([`import ${JSON.stringify(url)};\npostMessage('ready');`], { type: 'text/javascript' }));

let works = true;

export async function startWorker(address: string): Promise<Worker> {
  const url = new URL(address, self.location.href).href;
  if (works) {
    const start = line(url);
    const worker = new Worker(start, { type: 'module' });
    const ready = await new Promise<boolean>((resolve) => {
      worker.onmessage = () => resolve(true);
      worker.onerror = () => resolve(false);
      setTimeout(resolve, 30_000, false);
    });
    URL.revokeObjectURL(start);
    worker.onmessage = null;
    worker.onerror = null;
    if (ready) return worker;
    // A browser that cannot do this still has to be able to convert.
    worker.terminate();
    works = false;
  }
  return new Worker(url, { type: 'module' });
}

// Some packages start workers of their own. Called inside a worker, this makes
// sure that those get the rule as well, and can live with it.
export function passOn() {
  if (self.location.protocol !== 'blob:') return;
  const Plain = self.Worker;
  if (!Plain) return;
  self.Worker = class extends Plain {
    constructor(url: string | URL, options?: WorkerOptions) {
      const own = String(url).startsWith('blob:') || String(url).startsWith('data:');
      if (own || options?.type !== 'module') super(url, options);
      else {
        const files = [new URL(embindUrl, import.meta.url).href, String(url)];
        super(URL.createObjectURL(new Blob(files.map((f) => `import ${JSON.stringify(f)};\n`), { type: 'text/javascript' })), options);
      }
    }
  };
}
