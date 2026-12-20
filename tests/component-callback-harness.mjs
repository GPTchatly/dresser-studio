// NEW: exercise shipped component callbacks with the pinned React runtime.
// This deliberately does not emulate DOM rendering, event bubbling or a browser.
// Effects run only when explicitly flushed, so geometry/pointer wiring can be checked in Node.
import { React } from '../.test-build/vendor/react-runtime.mjs';

export function componentCallbacks(Component, initialProps = {}) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  if (!internals || !('H' in internals)) throw new Error('The bundled React test dispatcher changed; update this callback harness.');
  const slots = [], pendingEffects = [], cleanups = [];
  let cursor = 0, props = initialProps;
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((value, index) => !Object.is(value, b[index]));
  const dispatcher = {
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, value => { slots[index].value = typeof value === 'function' ? value(slots[index].value) : value; }];
    },
    useRef(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { current: initial };
      return slots[index];
    },
    useMemo(factory, dependencies) {
      const index = cursor++;
      if (!slots[index] || changed(slots[index].dependencies, dependencies)) slots[index] = { value: factory(), dependencies };
      return slots[index].value;
    },
    useCallback(callback, dependencies) { return dispatcher.useMemo(() => callback, dependencies); },
    useEffect(effect, dependencies) {
      const index = cursor++;
      if (!slots[index] || changed(slots[index].dependencies, dependencies)) {
        slots[index] = { dependencies };
        pendingEffects.push(effect);
      }
    },
  };
  return {
    render(nextProps = props) {
      props = nextProps; cursor = 0;
      const previous = internals.H; internals.H = dispatcher;
      try { return Component(props); } finally { internals.H = previous; }
    },
    flushEffects() { for (const effect of pendingEffects.splice(0)) { const cleanup = effect(); if (typeof cleanup === 'function') cleanups.push(cleanup); } },
    dispose() { for (const cleanup of cleanups.splice(0)) cleanup(); },
  };
}

export function findElements(tree, predicate) {
  const found = [];
  const visit = value => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!value || typeof value !== 'object' || !('props' in value)) return;
    if (predicate(value)) found.push(value);
    visit(value.props.children);
  };
  visit(tree); return found;
}
