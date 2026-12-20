// NEW: maps the shipped browser import map for module-linking checks in Node.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const map = {
  'react': '.test-build/vendor/react.mjs', 'react/jsx-runtime': '.test-build/vendor/react-jsx-runtime.mjs',
  'react-dom/client': '.test-build/vendor/react-dom-client.mjs', 'lucide-react': '.test-build/vendor/lucide-react.mjs',
  'three': '.test-build/vendor/three/three.module.js', 'pdfjs-dist': '.test-build/vendor/pdfjs/pdf.mjs',
  'pdfjs-dist/build/pdf.worker.min.mjs?url': '.test-build/vendor/pdfjs/worker-url.mjs',
};
export async function resolve(specifier, context, nextResolve) {
  const mapped = map[specifier] ?? (specifier.startsWith('three/') ? `.test-build/vendor/${specifier}` : null);
  if (mapped) return { url: pathToFileURL(path.join(root, mapped)).href, shortCircuit: true };
  return nextResolve(specifier, context);
}
