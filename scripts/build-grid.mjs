// Refresh the cached OpenStreetMap network: npm run grid
import { Store } from '../src/store.mjs';
const store = new Store({ gridFile: process.env.GRID_FILE ?? new URL('../cache/grid.json', import.meta.url).pathname });
store.stopped = true; // no background retry from a one-off script
await store.loadGrid(true);
process.exit(store.gridError ? 1 : 0);
