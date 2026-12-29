import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';

const made: string[] = [];

/** Writes a small service to a folder of its own: file names under it, with their text. */
export function service(name: string, files: Record<string, string>, config?: object): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ddd-impact-'));
  made.push(root);
  const dir = path.join(root, name);
  fs.outputJsonSync(path.join(dir, 'package.json'), { name });
  if (config) fs.outputJsonSync(path.join(dir, '.dddrc.json'), config);
  for (const [file, text] of Object.entries(files)) fs.outputFileSync(path.join(dir, file), text);
  return dir;
}

export function removeServices(): void {
  for (const root of made.splice(0)) fs.removeSync(root);
}
