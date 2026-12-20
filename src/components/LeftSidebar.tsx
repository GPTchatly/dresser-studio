import React from 'react';
import {
  Globe,
  Scissors,
  Cable,
  Paperclip,
  Link2,
  Pin,
  HelpCircle,
} from 'lucide-react';
import type { SidebarTab } from '../types/garment';

interface LeftSidebarProps {
  activeTab: SidebarTab | null;
  onSelectTab: (tab: SidebarTab) => void;
}

const ITEMS: { id: SidebarTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'world', label: 'World', icon: Globe },
  { id: 'patterns', label: 'Patterns', icon: Scissors },
  { id: 'cords', label: 'Cords', icon: Cable },
  { id: 'fasteners', label: 'Fasteners', icon: Paperclip },
  { id: 'bindings', label: 'Bindings', icon: Link2 },
  { id: 'pins', label: 'Pins', icon: Pin },
];

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  activeTab,
  onSelectTab,
}) => {
  return (
    <aside className="w-16 border-r border-gray-200 bg-white flex flex-col items-center justify-between py-2 select-none shrink-0 z-20">
      <div className="flex flex-col items-center gap-1 w-full px-1">
        {ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`w-full py-2.5 rounded-lg flex flex-col items-center justify-center gap-1 transition ${
                isActive
                  ? 'bg-emerald-50 text-emerald-600 font-medium'
                  : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[10px] leading-none">{item.label}</span>
            </button>
          );
        })}
      </div>

      <button
        className="w-10 h-10 rounded-full flex items-center justify-center text-emerald-600 hover:bg-emerald-50 transition"
        title="Help & Shortcuts"
      >
        <HelpCircle className="w-5 h-5" />
      </button>
    </aside>
  );
};
