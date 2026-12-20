import React from 'react';
import {
  Play,
  Sparkles,
  CheckCircle2,
  Download,
  User,
  Settings,
  Cpu,
  Save,
  ChevronDown,
} from 'lucide-react';
import type { ViewMode, WorkMode } from '../types/garment';

interface HeaderProps {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  workMode: WorkMode;
  onWorkModeChange: (mode: WorkMode) => void;
  isSimulating: boolean;
  onToggleSimulation: () => void;
  onSave: () => void;
  onDownload: () => void;
  validationCount: number;
}

export const Header: React.FC<HeaderProps> = ({
  viewMode,
  onViewModeChange,
  workMode,
  onWorkModeChange,
  isSimulating,
  onToggleSimulation,
  onSave,
  onDownload,
  validationCount,
}) => {
  return (
    <header className="h-14 border-b border-gray-200 bg-white px-3 flex items-center justify-between select-none shrink-0 z-30">
      {/* Left group */}
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-full border-2 border-emerald-500 flex items-center justify-center text-emerald-600 font-bold text-lg tracking-tight">
          A
        </div>

        <button
          onClick={() =>
            onWorkModeChange(
              workMode === 'simulation' ? 'model-editor' : 'simulation'
            )
          }
          className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg hover:bg-gray-100 transition text-left"
          title="Switch between Simulation & 3D Model Editor"
        >
          <Play
            onClick={(e) => {
              e.stopPropagation();
              onToggleSimulation();
            }}
            className={`w-4 h-4 ${
              isSimulating ? 'text-emerald-600 fill-emerald-600' : 'text-gray-700'
            }`}
          />
          <div>
            <div className="text-xs font-semibold text-gray-900 leading-tight">
              {workMode === 'model-editor' ? '3D Model Editor' : 'Simulation'}
            </div>
            <div className="text-[11px] text-gray-500 leading-tight">
              {workMode === 'model-editor' ? '3D model and UV' : 'Fabric preview'}
            </div>
          </div>
          <ChevronDown className="w-3.5 h-3.5 text-gray-400 ml-1" />
        </button>

        <button className="flex flex-col items-center justify-center px-2.5 py-1 rounded-lg hover:bg-gray-100 transition text-gray-700">
          <Sparkles className="w-4 h-4 mb-0.5" />
          <span className="text-[10px] font-medium">Easy Creator</span>
        </button>
      </div>

      {/* Center brand */}
      <div className="flex items-center gap-2">
        <span className="text-xl font-light tracking-widest text-emerald-500 italic">
          ALTER
        </span>
        <div className="flex flex-col leading-none">
          <span className="text-[10px] font-semibold tracking-wider text-gray-700">
            PRODUCT
          </span>
          <span className="text-[10px] font-semibold tracking-wider text-gray-500">
            GENERATOR
          </span>
        </div>
      </div>

      {/* Right group */}
      <div className="flex items-center gap-1.5">
        <button className="relative flex flex-col items-center px-2.5 py-1 rounded-lg hover:bg-gray-100 transition text-gray-700">
          <div className="relative">
            <CheckCircle2 className="w-4 h-4" />
            <span className="absolute -top-1.5 -right-2 bg-emerald-500 text-white text-[9px] font-bold rounded-full w-3.5 h-3.5 flex items-center justify-center">
              {validationCount}
            </span>
          </div>
          <span className="text-[10px] mt-0.5">Validation</span>
        </button>

        {/* 3D | 2D View Switcher */}
        <div className="flex flex-col items-center px-2">
          <div className="flex items-center border border-gray-200 rounded-md overflow-hidden text-xs font-medium">
            <button
              onClick={() => onViewModeChange('3d')}
              className={`px-2 py-0.5 transition ${
                viewMode === '3d'
                  ? 'bg-emerald-500 text-white'
                  : 'bg-white text-gray-700 hover:bg-gray-100'
              }`}
            >
              3D
            </button>
            <button
              onClick={() => onViewModeChange('split')}
              className={`px-1.5 py-0.5 border-x border-gray-200 transition ${
                viewMode === 'split'
                  ? 'bg-emerald-500 text-white'
                  : 'bg-white text-gray-700 hover:bg-gray-100'
              }`}
              title="Split 3D | 2D View"
            >
              |
            </button>
            <button
              onClick={() => onViewModeChange('2d')}
              className={`px-2 py-0.5 transition ${
                viewMode === '2d'
                  ? 'bg-emerald-500 text-white'
                  : 'bg-white text-gray-700 hover:bg-gray-100'
              }`}
            >
              2D
            </button>
          </div>
          <span className="text-[10px] text-gray-500 mt-0.5">View</span>
        </div>

        <button
          onClick={onDownload}
          className="flex flex-col items-center px-2.5 py-1 rounded-lg hover:bg-gray-100 transition text-gray-700"
        >
          <Download className="w-4 h-4" />
          <span className="text-[10px] mt-0.5">Download</span>
        </button>

        <button className="flex flex-col items-center px-2.5 py-1 rounded-lg hover:bg-gray-100 transition text-gray-700">
          <User className="w-4 h-4" />
          <span className="text-[10px] mt-0.5">Account</span>
        </button>

        <button className="flex flex-col items-center px-2.5 py-1 rounded-lg hover:bg-gray-100 transition text-gray-700">
          <Settings className="w-4 h-4" />
          <span className="text-[10px] mt-0.5">Settings</span>
        </button>

        <button className="relative flex flex-col items-center px-2.5 py-1 rounded-lg hover:bg-gray-100 transition text-gray-700">
          <div className="relative">
            <Cpu className="w-4 h-4" />
            <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-red-500" />
          </div>
          <span className="text-[10px] mt-0.5">AI MCP</span>
        </button>

        <button
          onClick={onSave}
          className="flex flex-col items-center px-2.5 py-1 rounded-lg hover:bg-gray-100 transition text-gray-700"
        >
          <Save className="w-4 h-4" />
          <span className="text-[10px] mt-0.5">Save</span>
        </button>
      </div>
    </header>
  );
};
