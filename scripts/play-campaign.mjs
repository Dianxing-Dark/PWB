import { serveReference } from './server.mjs';

const { url } = await serveReference(0, 'campaign');
console.log(`Field Campaigns · ${url}`);
