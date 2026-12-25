// Whole folders, dropped on the page or chosen with a button. Everything ends up
// as a list of { file, folder }, where folder is the place inside, "Trip/Day 1".

export interface Found {
  file: File;
  folder: string;
}

// Things that computers put into folders by themselves
const JUNK = /(^|\/)(\.[^/]*|__MACOSX|thumbs\.db|desktop\.ini)(\/|$)/i;

const split = (path: string) => path.replace(/^\//, '').split('/').slice(0, -1).join('/');
const tidy = (found: Found[]) => found.filter(({ file, folder }) => !JUNK.test(folder ? `${folder}/${file.name}` : ''));

async function walk(entry: FileSystemEntry, found: Found[]) {
  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(null)));
    if (file) found.push({ file, folder: split(entry.fullPath) });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const next = () => new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
  // The browser hands a folder over in portions of 100.
  for (let part = await next(); part.length; part = await next()) for (const e of part) await walk(e, found);
}

// Call this during the drop itself, because the browser forgets it afterwards.
export async function fromDrop(data: DataTransfer): Promise<Found[]> {
  const things = [...data.items].filter((i) => i.kind === 'file').map((i) => {
    const entry = i.webkitGetAsEntry?.();
    return entry?.isDirectory ? entry : i.getAsFile();
  });
  const found: Found[] = [];
  for (const thing of things) {
    if (thing instanceof File) found.push({ file: thing, folder: '' });
    else if (thing) await walk(thing, found);
  }
  return tidy(found);
}

export const fromPicker = (files: Iterable<File> | null) => tidy([...(files ?? [])].map((file) => ({ file, folder: split(file.webkitRelativePath) })));

// IMG_2 comes before IMG_10.
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const inOrder = (found: Found[]) => [...found].sort((a, b) => natural.compare(a.folder, b.folder) || natural.compare(a.file.name, b.file.name));
