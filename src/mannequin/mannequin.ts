// NEW: one public entry point for the authored mannequin, measurements and collision.
export { assetsForBody, loadMannequinAssets, parseMannequinAssets } from './assets';
export type { BoundMesh, EyeData, MannequinAssets, RenderLayout, SparseWeights } from './assets';
export { createMannequinGeometry, getBodyMeasurementGuides, measureMannequin, getMannequinMetadata } from './geometry';
export type { BodyMeasurementGuide, MannequinMetadata } from './geometry';
export { buildBodyCollider } from './collider';
export {
  createSkinnedMannequin, createSkinnedMannequinGroup, fitMannequinRig, loadMannequinRig, parseMannequinRig, poseRig,
  setSkinnedMannequinGroupPose, setSkinnedMannequinPose, skinMannequin, skinningMatrices,
} from './rig';
export type { FittedRig, MannequinRig, RigBone, RigJoint, RigPose, SkinnedMannequinGroup, SkinnedPartSource } from './rig';
export { DEFAULT_BODY_SETTINGS, DEFAULT_MALE_BODY_SETTINGS, BODY_CONTROL_RANGES, sanitizeBodySettings } from '../types/mannequin';
