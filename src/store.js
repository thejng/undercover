// Keeps every room in one small JSON file so a restart does not lose a match.
import fs from 'node:fs';
import path from 'node:path';

export function openStore(file) {
  let timer = null;
  let rooms = null;

  function load() {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      return new Map(saved.rooms.map((r) => [r.code, r]));
    } catch (e) {
      if (e.code !== 'ENOENT') {
        console.error(`Could not read ${file} (${e.message}). Starting empty; the bad file is kept as .bad`);
        try { fs.renameSync(file, `${file}.bad`); } catch { /* nothing more to do */ }
      }
      return new Map();
    }
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!rooms) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Write beside the real file and swap it in, so a crash cannot leave half a file.
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, rooms: [...rooms.values()] }));
      fs.renameSync(`${file}.tmp`, file);
      rooms = null;
    } catch (e) {
      console.error(`Could not save rooms: ${e.message}`);
    }
  }

  function save(map) {
    rooms = map;
    timer ??= setTimeout(flush, 300);
  }

  return { load, save, flush };
}
