// Whether the Mac app is there for the person of this cut0, so that what they are given to open opens in it
// (links.mjs APP) and not in a browser that knows nobody. The app shows the cut0 on the usual port, or the
// one it started itself: a trial, and one beside that, is not what a link would open.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ownScreen } from './ingest/choose.mjs';
import { appOf } from './usual-data.mjs';

const USUAL_PORT = 4756;
export const appHere = ({ usual = true, dataDir = null, port = null, app = appOf(), folders = ['/Applications', path.join(os.homedir(), 'Applications')], ...at } = {}) => ownScreen({ usual, dataDir, ...at })
  && (!!app || (port === USUAL_PORT && folders.some((d) => fs.existsSync(path.join(d, 'cut0.app')))));
