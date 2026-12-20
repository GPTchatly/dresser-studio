import React from 'react';
import { X } from 'lucide-react';
import type {
  FabricPreset,
  PatternPiece,
  SeamLink,
  SidebarTab,
} from '../types/garment';
import { FABRIC_PRESETS } from '../data/templates';

interface SidebarDrawerProps {
  activeTab: SidebarTab | null;
  onClose: () => void;
  fabric: FabricPreset;
  onFabricChange: (fabric: FabricPreset) => void;
  showMannequin: boolean;
  onToggleMannequin: () => void;
  showSeams: boolean;
  onToggleSeams: () => void;
  pieces: PatternPiece[];
  selectedPieceId: string | null;
  onSelectPiece: (id: string) => void;
  seamLinks: SeamLink[];
}

export const SidebarDrawer: React.FC<SidebarDrawerProps> = ({
  activeTab,
  onClose,
  fabric,
  onFabricChange,
  showMannequin,
  onToggleMannequin,
  showSeams,
  onToggleSeams,
  pieces,
  selectedPieceId,
  onSelectPiece,
  seamLinks,
}) => {
  if (!activeTab) return null;

  return (
    <div className="w-64 border-r border-gray-200 bg-white flex flex-col shrink-0 z-10 shadow-sm">
      <div className="h-10 px-3 border-b border-gray-200 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-gray-700">
          {activeTab}
        </span>
        <button
          onClick={onClose}
          className="p-1 rounded hover:bg-gray-100 text-gray-500"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3 overflow-y-auto flex-1 space-y-4 text-xs">
        {activeTab === 'world' && (
          <>
            <div>
              <div className="font-semibold text-gray-800 mb-2">Scene & Avatar</div>
              <label className="flex items-center justify-between py-1.5 cursor-pointer">
                <span className="text-gray-600">Show Mannequin</span>
                <input
                  type="checkbox"
                  checked={showMannequin}
                  onChange={onToggleMannequin}
                  className="accent-emerald-500"
                />
              </label>
              <label className="flex items-center justify-between py-1.5 cursor-pointer">
                <span className="text-gray-600">Show Seam Links</span>
                <input
                  type="checkbox"
                  checked={showSeams}
                  onChange={onToggleSeams}
                  className="accent-emerald-500"
                />
              </label>
            </div>

            <div>
              <div className="font-semibold text-gray-800 mb-2">Fabric Material</div>
              <div className="space-y-1.5">
                {FABRIC_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    onClick={() => onFabricChange(preset)}
                    className={`w-full text-left px-2.5 py-2 rounded-md border transition flex items-center justify-between ${
                      fabric.id === preset.id
                        ? 'border-emerald-500 bg-emerald-50/60'
                        : 'border-gray-200 hover:bg-gray-50'
                    }`}
                  >
                    <div>
                      <div className="font-medium text-gray-800">{preset.name}</div>
                      <div className="text-[10px] text-gray-500">
                        {preset.weightGsm} gsm · Roughness {preset.roughness}
                      </div>
                    </div>
                    <span
                      className="w-4 h-4 rounded-full border border-gray-300 shrink-0"
                      style={{ backgroundColor: preset.baseColor }}
                    />
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {activeTab === 'patterns' && (
          <div>
            <div className="font-semibold text-gray-800 mb-2">
              Pattern Pieces ({pieces.length})
            </div>
            <div className="space-y-1">
              {pieces.map((p) => (
                <button
                  key={p.id}
                  onClick={() => onSelectPiece(p.id)}
                  className={`w-full text-left px-2.5 py-2 rounded-md border transition flex items-center justify-between ${
                    selectedPieceId === p.id
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                      : 'border-gray-200 hover:bg-gray-50 text-gray-700'
                  }`}
                >
                  <div>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-[10px] text-gray-500 uppercase">
                      {p.side} · SA {p.seamAllowanceMm}mm
                    </div>
                  </div>
                  {p.symmetry && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 font-medium">
                      SYM
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'bindings' && (
          <div>
            <div className="font-semibold text-gray-800 mb-2">
              Seam Bindings ({seamLinks.length})
            </div>
            <div className="space-y-1.5">
              {seamLinks.map((link) => (
                <div
                  key={link.id}
                  className="px-2.5 py-2 rounded-md border border-gray-200 flex items-center gap-2"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: link.color }}
                  />
                  <span className="text-gray-700 truncate">
                    {link.fromPieceId} ↔ {link.toPieceId}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {(activeTab === 'cords' ||
          activeTab === 'fasteners' ||
          activeTab === 'pins') && (
          <div className="text-gray-500 py-4 text-center">
            No active {activeTab} placed on this template. Click on the 3D garment
            or 2D pattern to attach {activeTab}.
          </div>
        )}
      </div>
    </div>
  );
};
