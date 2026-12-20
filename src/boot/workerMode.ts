// ONLINE: whether this release registers the service worker. The build that publishes the
// unregistering worker (DRESSER_UNREGISTER_WORKER=1 npm run build; vite.config.ts) turns this off, so the pages it
// serves register nothing while the old worker removes itself.
export const REGISTER_WORKER = true;
