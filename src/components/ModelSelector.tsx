import React, { useEffect, useRef, useState } from 'react';
import {
  AVAILABLE_MODELS,
  getSelectedModel,
  ModelOption,
  RAG_EMBEDDING_MODEL,
  saveSelectedModel,
} from '../services/geminiKeyManager';
import { Bot, Check, ChevronDown, Cpu, Sparkles } from 'lucide-react';

interface ModelSelectorProps {
  onModelChanged?: (modelId: string) => void;
  className?: string;
}

export function ModelSelector({ onModelChanged, className = '' }: ModelSelectorProps) {
  const [currentModel, setCurrentModel] = useState<string>(getSelectedModel());
  const [isOpen, setIsOpen] = useState(false);
  const [customInput, setCustomInput] = useState('');
  const [isCustomMode, setIsCustomMode] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  const activeModelOption = AVAILABLE_MODELS.find((m) => m.id === currentModel);
  const displayName = activeModelOption ? activeModelOption.name : currentModel;

  const handleSelectModel = (modelId: string) => {
    setCurrentModel(modelId);
    saveSelectedModel(modelId);
    onModelChanged?.(modelId);
    setIsOpen(false);
    setIsCustomMode(false);
  };

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customInput.trim();
    if (trimmed) {
      handleSelectModel(trimmed);
      setCustomInput('');
    }
  };

  return (
    <div className={`relative ${className}`} ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        title={`Current Model: ${displayName}\n(RAG uses ${RAG_EMBEDDING_MODEL})`}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 border border-slate-200/90 text-slate-800 transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
      >
        <Sparkles className="w-3.5 h-3.5 text-[#1A73E8] shrink-0" />
        <span className="font-semibold truncate max-w-[140px] sm:max-w-[180px]">{displayName}</span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {isOpen && (
        <div
          role="listbox"
          aria-label="Select Gemini Model"
          className="absolute right-0 top-full mt-1.5 w-80 bg-white border border-slate-200 rounded-xl shadow-xl py-2 z-50 text-xs"
        >
          {/* Header */}
          <div className="px-3 pb-2 border-b border-slate-100 flex items-center justify-between">
            <span className="font-semibold text-slate-800 flex items-center gap-1.5">
              <Bot className="w-4 h-4 text-[#1A73E8]" />
              Select Gemini Model
            </span>
            <span className="text-[10px] text-slate-400 font-mono">
              RAG: {RAG_EMBEDDING_MODEL}
            </span>
          </div>

          {/* Model options list */}
          <div className="max-h-72 overflow-y-auto notebook-scroll py-1">
            {AVAILABLE_MODELS.map((model: ModelOption) => {
              const isSelected = model.id === currentModel;
              return (
                <button
                  key={model.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => handleSelectModel(model.id)}
                  className={`w-full text-left px-3 py-2 flex items-start gap-2.5 hover:bg-slate-50 transition-colors ${
                    isSelected ? 'bg-blue-50/70 text-blue-900 font-medium' : 'text-slate-700'
                  }`}
                >
                  <span className="w-4 mt-0.5 shrink-0 flex items-center justify-center text-[#1A73E8]">
                    {isSelected ? <Check className="w-3.5 h-3.5" /> : null}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-slate-900 truncate">{model.name}</span>
                      {model.badge && (
                        <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                          {model.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                      {model.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Custom Model Input */}
          <div className="border-t border-slate-100 p-2 bg-slate-50/50">
            {isCustomMode ? (
              <form onSubmit={handleApplyCustom} className="flex gap-1.5">
                <input
                  type="text"
                  value={customInput}
                  onChange={(e) => setCustomInput(e.target.value)}
                  placeholder="Enter custom model ID..."
                  autoFocus
                  className="flex-1 px-2 py-1 text-xs border border-slate-300 rounded bg-white focus:outline-none focus:ring-1 focus:ring-[#1A73E8]"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 text-xs font-medium text-white bg-[#1A73E8] rounded hover:bg-[#1557B0]"
                >
                  Use
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setIsCustomMode(true)}
                className="w-full text-left px-2 py-1 text-[11px] text-slate-600 hover:text-[#1A73E8] hover:bg-slate-100 rounded transition-colors flex items-center gap-1.5"
              >
                <Cpu className="w-3.5 h-3.5 text-slate-400" />
                <span>Specify custom model name...</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
