import { readFile } from 'node:fs/promises';
import { serveReference } from './server.mjs';

const id=process.argv[2];
const index=JSON.parse(await readFile(new URL('../releases/opencode-campaigns-v1/index.json',import.meta.url),'utf8'));
if(process.argv.length!==3||!index.games.some(game=>game.id===id)){
  console.error('Usage: npm run play:campaign:release -- G01 (choose G01–G20)');
  process.exit(1);
}
const {url}=await serveReference(0,`releases/opencode-campaigns-v1/${id}/game`);
console.log(`${id}: ${url}?game=${id}`);
