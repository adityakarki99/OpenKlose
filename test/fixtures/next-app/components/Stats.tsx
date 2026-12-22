import 'server-only';
import { readFile } from 'node:fs/promises';

// A server component: async, and it reads a file.
export default async function Stats({ label }: { label?: string }) {
  const pkg = JSON.parse(await readFile('package.json', 'utf-8'));
  return <p data-real-stats>{label}: {pkg.name}</p>;
}
