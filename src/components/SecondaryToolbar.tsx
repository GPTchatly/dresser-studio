import React from 'react';
import { Undo2, Redo2, PersonStanding, ChevronDown } from 'lucide-react';
import type { GarmentTemplate, PoseType } from '../types/garment';

interface SecondaryToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  pose: PoseType;
  onPoseChange: (pose: PoseType) => void;
  templates: GarmentTemplate[];
  selectedTemplateId: string;
  onTemplateChange: (id: string) => void;
  patternFilter: string;
  onPatternFilterChange: (filter: string) => void;
}

export const SecondaryToolbar: React.FC<SecondaryToolbarProps> = ({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  pose,
  onPoseChange,
  templates,
  selectedTemplateId,
  onTemplateChange,
  patternFilter,
  onPatternFilterChange,
}) => {
  return (
    <div className="h-11 border-b border-gray-200 bg-white px-3 flex items-center justify-between select-none shrink-0 z-20">
      {/* Left: Undo/Redo + Animation & Pose */}
      <div className="flex items-center gap-2">
        <button
          onClick={onUndo}
          disabled={!canUndo}
          className="p-1.5 rounded hover:bg-gray-100 disabled:opacity-35 text-gray-700 transition"
          title="Undo"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          onClick={onRedo}
          disabled={!canRedo}
          className="p-1.5 rounded hover:bg-gray-100 disabled:opacity-35 text-gray-700 transition"
          title="Redo"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <div className="h-5 w-px bg-gray-200 mx-1" />

        <div className="relative flex items-center gap-2 px-2.5 py-1 rounded-md hover:bg-gray-100 transition">
          <PersonStanding className="w-4 h-4 text-gray-700" />
          <div className="flex flex-col">
            <span className="text-[11px] font-medium text-gray-800 leading-tight">
              Animation & Pose
            </span>
            <select
              value={pose}
              onChange={(e) => onPoseChange(e.target.value as PoseType)}
              className="text-[10px] text-gray-500 bg-transparent outline-none cursor-pointer -ml-0.5"
            >
              <option value="A-pose">A-pose</option>
              <option value="T-pose">T-pose</option>
              <option value="Relaxed">Relaxed</option>
            </select>
          </div>
          <ChevronDown className="w-3.5 h-3.5 text-gray-400 pointer-events-none" />
        </div>
      </div>

      {/* Right: Template Selector + Pattern Filter */}
      <div className="flex items-center gap-3">
        <div className="relative flex items-center border border-gray-200 rounded-md px-2.5 py-1 bg-white hover:border-gray-300">
          <select
            value={selectedTemplateId}
            onChange={(e) => onTemplateChange(e.target.value)}
            className="text-xs font-medium text-gray-800 bg-transparent outline-none cursor-pointer pr-4 appearance-none"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-gray-400 pointer-events-none -ml-3" />
        </div>

        <div className="relative flex items-center border border-gray-200 rounded-md px-2.5 py-1 bg-white hover:border-gray-300">
          <select
            value={patternFilter}
            onChange={(e) => onPatternFilterChange(e.target.value)}
            className="text-xs font-medium text-gray-700 bg-transparent outline-none cursor-pointer pr-4 appearance-none"
          >
            <option value="ALL">ALL PATTERNS</option>
            <option value="front">FRONT ONLY</option>
            <option value="back">BACK ONLY</option>
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-gray-400 pointer-events-none -ml-3" />
        </div>
      </div>
    </div>
  );
};
