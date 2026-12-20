// NEW: Pattern edits must leave a project that can be saved and reopened with
// the same dart closures and continuous sewing chains.
import type { PatternPiece, SeamLink } from '../types/garment';
import type { DresserProject } from './project';
import { parseProject, validatePiece } from './project';

// NEW: Compare declared values in a stable order, independent of JSON property
// insertion order. Keeping the unchanged array also keeps the current drape.
function sameSeam(left: SeamLink, right: SeamLink): boolean {
  const fields = ['id', 'fromPieceId', 'toPieceId', 'color', 'fromEdge', 'toEdge', 'reverse', 'kind'] as const;
  if (fields.some((field) => left[field] !== right[field])) return false;
  for (const field of ['fromEdges', 'toEdges'] as const) {
    const a = left[field], b = right[field];
    if (a === undefined || b === undefined) { if (a !== b) return false; }
    else if (a.length !== b.length || a.some((value, index) => value !== b[index])) return false;
  }
  return true;
}

/**
 * NEW: Validate a candidate outline and its complete assembly before committing
 * any change. An edit that removes a sewn dart must first reopen that dart, so
 * its dependent joined edges can be removed in the existing undoable command.
 */
export function replaceProjectPiece(project: DresserProject, piece: PatternPiece): DresserProject {
  const index = project.pieces.findIndex((current) => current.id === piece.id);
  if (index < 0) throw new Error('That pattern piece is no longer in the current project.');
  const validated = validatePiece(piece, index);
  const next: DresserProject = { ...project, pieces: project.pieces.map((current, position) => position === index ? validated : current) };
  let checkedSeams: DresserProject['seamLinks'];
  try {
    // NEW: Reuse persistence validation instead of allowing an edit that would
    // later make the downloaded project or local autosave impossible to load.
    checkedSeams = parseProject(JSON.stringify(next)).seamLinks;
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : 'The sewing assembly could not be validated.';
    throw new Error(`This edit would invalidate the sewing assembly. Reopen the affected dart or remove its connected seam before changing this outline. ${detail}`);
  }
  // NEW: Keep any normalized dart intent now, rather than changing seam
  // direction only after reload. All other project settings remain untouched.
  const changed = checkedSeams.length !== next.seamLinks.length || checkedSeams.some((seam, position) => !sameSeam(seam, next.seamLinks[position]));
  return changed ? { ...next, seamLinks: checkedSeams } : next;
}
