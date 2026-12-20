// ONLINE: the app's files as the Vite build publishes them. Imported by main.tsx only, so that the Node
// tests, which import the app's modules directly, never meet a build-only import.
import { PACKED, PDFJS_ASSET_BASE } from 'virtual:dresser-packed';
import rigUrl from '../../assets/models/makehuman-female-rig.json?url';
import masksUrl from '../../assets/models/makehuman-female-masks.png?url';
import autoBodyUrl from '../../examples/sample-auto-body.dresser.json?url';
import backPlacementUrl from '../../examples/sample-back-placement.dresser.json?url';
import dressUrl from '../../examples/sample-dress.dresser.json?url';
import { registerAssetUrls } from './registry';

registerAssetUrls({
  modelParts: PACKED.model,
  rig: rigUrl,
  masks: { 'makehuman-female-masks.png': masksUrl },
  examples: {
    'sample-auto-body.dresser.json': autoBodyUrl,
    'sample-back-placement.dresser.json': backPlacementUrl,
    'sample-dress.dresser.json': dressUrl,
  },
  pdfWorkerParts: PACKED.pdfWorker,
  pdfAssetBase: PDFJS_ASSET_BASE,
});
