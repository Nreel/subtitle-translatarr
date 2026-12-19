'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const MAX_BYTES = 5_000_000;
const TTL = 90 * 86400000;
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const entry = /^[a-f0-9]{64}-[a-f0-9]{64}\.json$/;

class AudioCache {
  constructor(dir, revision = 'community-1', budget = 256 * 1024 * 1024) {
    this.dir = dir;
    this.revision = revision;
    this.budget = budget;
  }

  async key(video, index, url, revision = this.revision) {
    const stat = await fs.stat(video, { bigint: true });
    if (!stat.isFile() || !stat.size || !stat.mtimeNs) return null;
    // Bump the schema when changing FLAC extraction or the timeline contract.
    const version = digest([1, 'mono-16k-async-first-pts-0', index, url, revision,
      ...[stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String)]);
    return digest(video) + '-' + version + '.json';
  }

  async read(key, field = 'turns') {
    const file = path.join(this.dir, key);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_BYTES || Date.now() - stat.mtimeMs > TTL) return null;
    const { [field]: rows, checksum } = JSON.parse(await fs.readFile(file, 'utf8'));
    return checksum === digest([key, rows]) ? rows : null;
  }

  async write(key, turns, signal) {
    // Only persist anonymous intervals, even if the service supplies extra fields.
    const rows = turns.map(({ start, end, speaker }) => ({ start, end, speaker }));
    return this.store(key, rows, signal);
  }

  async store(key, rows, signal, field = 'turns') {
    const data = JSON.stringify({ [field]: rows, checksum: digest([key, rows]) });
    if (Buffer.byteLength(data) > MAX_BYTES) return;
    await fs.mkdir(this.dir, { recursive: true });
    const temp = path.join(this.dir, randomUUID() + '.tmp');
    try {
      await fs.writeFile(temp, data, { flag: 'wx', mode: 0o600, signal });
      signal.throwIfAborted();
      await fs.rename(temp, path.join(this.dir, key));
    } finally {
      await fs.rm(temp, { force: true });
    }
    await this.prune();
  }

  async clear(video) {
    const prefix = digest(video) + '-';
    const names = await fs.readdir(this.dir).catch((err) => {
      if (err.code === 'ENOENT') return [];
      throw err;
    });
    let removed = 0;
    for (const name of names) {
      if (!entry.test(name) || !name.startsWith(prefix)) continue;
      await fs.rm(path.join(this.dir, name), { force: true });
      removed++;
    }
    return removed;
  }

  async prune() {
    const files = [];
    for (const name of await fs.readdir(this.dir)) {
      if (!entry.test(name) && !/^[a-f0-9-]{36}\.tmp$/.test(name)) continue;
      const file = path.join(this.dir, name);
      const stat = await fs.lstat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      if (name.endsWith('.tmp')) {
        if (Date.now() - stat.mtimeMs > 86400000) await fs.rm(file, { force: true });
      } else files.push({ file, time: stat.mtimeMs, size: stat.size });
    }
    let bytes = 0;
    for (const item of files.sort((a, b) => b.time - a.time)) {
      if (Date.now() - item.time > TTL || bytes + item.size > this.budget) {
        await fs.rm(item.file, { force: true });
      } else bytes += item.size;
    }
  }
}

module.exports = { AudioCache };
